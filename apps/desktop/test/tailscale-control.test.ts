import { expect, spyOn, test } from "bun:test";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { connect } from "node:tls";
import { DesktopEventCenter } from "../src/main/event-center";
import { isTailnetIPv4, manualEndpoint, TailscaleControl } from "../src/main/tailscale-control";
import type { DirectSettings, DirectStore } from "../src/main/tailscale-store";
import { IPC_CHANNELS } from "../src/shared/ipc";

test("only Tailscale IPv4 addresses are accepted", () => {
  for (const host of ["100.64.0.1", "100.127.255.254"]) expect(isTailnetIPv4(host)).toBe(true);
  for (const host of ["0.0.0.0", "127.0.0.1", "100.63.255.255", "100.128.0.0", "100.65.0.999"]) {
    expect(isTailnetIPv4(host)).toBe(false);
  }
});

test("direct sessions require authorization, persist across restarts and support per-phone revocation", async () => {
  const center = new DesktopEventCenter();
  let calls = 0;
  center.registerCommand(IPC_CHANNELS.threadList, () => {
    calls++;
    return [{ id: "thread1" }];
  });
  let settings: DirectSettings | undefined;
  const store: DirectStore = { load: () => settings, save: state => { settings = structuredClone(state); } };
  let online = true;
  const make = () => new TailscaleControl(center, store, async () => {
    if (!online) throw new Error("Offline");
    return { host: "127.0.0.1", dns: "host.test.ts.net" };
  }, () => "desktop1");
  let control = make();
  try {
    await control.start();
    const { qr } = control.pair().invitation!;
    const args = new URL(qr).searchParams;
    const open = () => connect({ host: "127.0.0.1", port: Number(args.get("port")), rejectUnauthorized: false });
    const unauthorized = open();
    const denied = once(unauthorized, "close");
    unauthorized.write("invalid\n");
    await denied;
    expect(control.snapshot().connected).toBe(0);

    const socket = open();
    const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
    const read = async () => JSON.parse((await lines.next()).value);
    const hello = JSON.stringify({token: args.get("token"), name:"First", phone:"a".repeat(64)}) + "\n";
    socket.write(hello);
    const desktopDeviceId = "tailscale-" + args.get("pin");
    const offer = await read();
    expect(control.snapshot().connected).toBe(0);
    expect(control.snapshot().devices).toHaveLength(0);
    expect(control.snapshot().claimed).toBeUndefined();
    socket.write(JSON.stringify({ confirm: offer.offer }) + "\n");
    const welcome = { ...await read(), credential: offer.offer };
    expect(welcome.link).toBe(control.linkId("desktop1"));
    expect(welcome.link).not.toBe(control.linkId("desktop2"));
    expect(welcome.dns).toBe("host.test.ts.net");
    expect(welcome.ready).toBe(desktopDeviceId);
    expect(welcome.credential).toHaveLength(64);
    expect(JSON.stringify(settings)).not.toContain(welcome.credential);
    expect(control.snapshot().pending).toBeUndefined();
    expect(control.snapshot().connected).toBe(1);
    const invoke = (target: string, channel: string) => socket.write(JSON.stringify({
      jsonrpc: "2.0", method: "eco.invoke", id: 1, params: { channel, desktopDeviceId: target, args: [] },
    }) + "\n");
    invoke("other", IPC_CHANNELS.threadList);
    expect((await read()).error).toBeDefined();
    invoke(desktopDeviceId, IPC_CHANNELS.tailscaleControl);
    expect((await read()).error).toBeDefined();
    expect(calls).toBe(0);
    invoke(desktopDeviceId, IPC_CHANNELS.threadList);
    expect((await read()).result.result[0].id).toBe("thread1");
    expect(calls).toBe(1);
    center.publish({ kind: "workspace.project_names_changed", payload: {} });
    expect((await read()).method).toBe("eco.event");
    const login = async (value: object) => {
      const peer = open();
      const stream = createInterface({input: peer})[Symbol.asyncIterator]();
      peer.write(JSON.stringify(value) + "\n");
      const next = async () => JSON.parse((await stream.next()).value);
      return { peer, response: await next(), next };
    };
    expect((await login(JSON.parse(hello))).response.revoked).toBe(true);
    const expired = control.pair().invitation!;
    const clock = spyOn(Date, "now").mockReturnValue(Date.now() + 300001);
    try {
      const attempt = await login({ token: new URL(expired.qr).searchParams.get("token"), name: "Expired", phone:"b".repeat(64) });
      expect(attempt.response.revoked).toBe(true);
      expect(control.snapshot().pending).toBeUndefined();
    } finally {
      clock.mockRestore();
    }
    const cancelled = control.pair().invitation!;
    control.cancel(cancelled.id);
    expect((await login({token: new URL(cancelled.qr).searchParams.get("token"), name:"Cancelled",phone:"b".repeat(64)})).response.revoked).toBe(true);
    const scan = (phone: string, name: string) => login({
      token: new URL(control.pair().invitation!.qr).searchParams.get("token"), name, phone: phone.repeat(64),
    });
    const commit = async (candidate: Awaited<ReturnType<typeof scan>>) => {
      candidate.peer.write(JSON.stringify({confirm: candidate.response.offer}) + "\n");
      return candidate.next();
    };
    const aborted = await scan("b", "Aborted");
    const abortClosed = once(aborted.peer, "close");
    aborted.peer.end();
    await abortClosed;
    expect(control.snapshot().devices).toHaveLength(1);
    expect((await login({credential: aborted.response.offer})).response.revoked).toBe(true);
    const candidate = await scan("b", "Second");
    expect((await commit(candidate)).ready).toBe(desktopDeviceId);
    const initialId = control.snapshot().devices[1]!.id;
    const interrupted = await scan("b", "Renamed");
    control.cancel(control.snapshot().pending!);
    expect((await commit(interrupted)).revoked).toBe(true);
    const recovered = await login({credential: interrupted.response.offer, previous: candidate.response.offer, phone:"b".repeat(64)});
    expect(recovered.response.restored).toBe(true);
    const replacement = await scan("b", "Renamed");
    const phone = { response: { credential: replacement.response.offer } };
    expect((await commit(replacement)).ready).toBe(desktopDeviceId);
    expect((await candidate.next()).revoked).toBe(true);
    expect((await recovered.next()).revoked).toBe(true);
    expect(control.snapshot().devices).toHaveLength(2);
    expect(control.snapshot().devices[1]!.id).toBe(initialId);
    expect((await login({credential: candidate.response.offer})).response.revoked).toBe(true);
    expect(control.snapshot().connected).toBe(2);
    const closed = once(socket, "close");
    control.shutdown();
    await closed;
    control = make();
    await control.restore();
    expect(control.snapshot()).toMatchObject({listening:true,connected:0});
    const resumed = await login({ credential: welcome.credential });
    expect(resumed.response.ready).toBe(desktopDeviceId);
    expect(resumed.response.credential).toBeUndefined();
    const other = await login({ credential: phone.response.credential });
    expect(other.response.ready).toBe(desktopDeviceId);
    const id = control.snapshot().devices.find(d=>d.name==="First")!.id;
    const stale = await scan("a", "First");
    control.revoke(id);
    expect((await commit(stale)).revoked).toBe(true);
    expect((await resumed.next()).revoked).toBe(true);
    expect(control.snapshot().connected).toBe(1);
    expect((await login({credential: welcome.credential})).response.revoked).toBe(true);
    other.peer.write(JSON.stringify({jsonrpc:"2.0", method:"eco.ping",id:2})+"\n");
    expect((await other.next()).result.ok).toBe(true);
    online = false;
    await control.checkNetwork();
    expect(control.snapshot()).toMatchObject({ enabled: true, listening: false });
    online = true;
    await control.checkNetwork();
    expect(control.snapshot().listening).toBe(true);
    expect((await login({credential: phone.response.credential})).response.ready).toBe(desktopDeviceId);
    control.stop();
    control = make();
    await control.restore();
    expect(control.snapshot().listening).toBe(false);
    expect(control.snapshot().devices).toHaveLength(1);
    await control.start();
    expect((await login({credential: phone.response.credential})).response.ready).toBe(desktopDeviceId);
    expect((await login({credential: welcome.credential})).response.revoked).toBe(true);
  } finally {
    control.stop();
  }
});

test("startup retries a locked keyring and a busy saved port without changing identity", async () => {
  let settings: DirectSettings | undefined;
  let locked = false;
  const store: DirectStore = {
    load() {
      if (locked) throw new Error("locked");
      return settings;
    },
    save(value) { settings = value; },
  };
  const make = () => new TailscaleControl(new DesktopEventCenter(), store, async () => ({ host: "127.0.0.1" }));
  const first = make();
  const occupied = createServer();
  const restarted = make();
  try {
    await first.start();
    const original = new URL(first.pair().invitation!.qr).searchParams;
    const port = Number(original.get("port"));
    first.shutdown();
    occupied.listen(port, "127.0.0.1");
    await once(occupied, "listening");
    locked = true;
    await restarted.restore();
    expect(restarted.snapshot().error).toContain("locked");
    locked = false;
    await restarted.checkNetwork();
    expect(restarted.snapshot().error).toContain("EADDRINUSE");
    expect(restarted.snapshot().listening).toBe(false);
    occupied.close();
    await once(occupied, "close");
    await restarted.checkNetwork();
    const restored = new URL(restarted.pair().invitation!.qr).searchParams;
    expect(restored.get("port")).toBe(String(port));
    expect(restored.get("pin")).toBe(original.get("pin"));
    restarted.stop();
    await restarted.checkNetwork();
    expect(restarted.snapshot().listening).toBe(false);
  } finally {
    if (occupied.listening) occupied.close();
    first.shutdown();
    restarted.shutdown();
  }
});

test("manual addresses bind only a local tailnet IPv4, including after DNS resolution", async () => {
  const local = () => ["192.168.1.11", "100.86.12.34"];
  expect(await manualEndpoint(" 100.86.12.34 ", local)).toEqual({ host: "100.86.12.34" });
  expect(await manualEndpoint("MAC.Example.ts.net.", local, async () => ["100.64.1.22", "100.86.12.34"]))
    .toEqual({ host: "100.86.12.34", dns: "mac.example.ts.net" });
  for (const bad of ["localhost", "0.0.0.0", "100.128.1.1", "192.168.1.11", "100.86.12.34:5432",
    "mac.example.com", "x..example.ts.net", "http://abc.tail.ts.net"]) {
    await expect(manualEndpoint(bad, local)).rejects.toThrow("TS_INVALID_ADDRESS");
  }
  await expect(manualEndpoint("100.86.12.35", local)).rejects.toThrow("TS_NOT_LOCAL");
  await expect(manualEndpoint("a.b.ts.net", local, async () => ["192.168.1.11"])).rejects.toThrow("TS_NOT_LOCAL");
  await expect(manualEndpoint("a.b.ts.net", local, async () => { throw new Error("dns"); })).rejects.toThrow("TS_DNS_FAILED");
});

test("manual mode survives restarts, bypasses unavailable CLI and can return to automatic", async () => {
  let settings: DirectSettings | undefined;
  const store: DirectStore = { load: () => settings, save: value => { settings = value; } };
  let autoCalls = 0;
  let unavailable = true;
  const auto = async () => {
    autoCalls++;
    if (unavailable) throw new Error("no CLI");
    return { host: "127.0.0.1", dns: "auto.tail.ts.net" };
  };
  const make = () => new TailscaleControl(new DesktopEventCenter(), store, auto, undefined,
    async name => {
      if (name !== "pc.tail.ts.net") throw new Error("not local");
      return { host: "127.0.0.1", dns: name };
    });
  let control = make();
  try {
    await expect(control.start()).rejects.toThrow("no CLI");
    const state = await control.configure("pc.tail.ts.net");
    expect(state.manualAddress).toBe("pc.tail.ts.net");
    const qr = new URL(control.pair().invitation!.qr);
    expect(qr.searchParams.get("dns")).toBe("pc.tail.ts.net");
    control.shutdown();
    control = make();
    await control.restore();
    await control.checkNetwork();
    expect(autoCalls).toBe(1);
    expect(control.snapshot().endpoint).toEqual(state.endpoint);
    await expect(control.configure("wrong")).rejects.toThrow("not local");
    await expect(control.configure("")).rejects.toThrow("no CLI");
    expect(control.snapshot().listening).toBe(true);
    expect(control.snapshot().manualAddress).toBe("pc.tail.ts.net");
    unavailable = false;
    const switched = await control.configure("");
    expect(switched.manualAddress).toBeUndefined();
    expect(switched.endpoint?.dns).toBe("auto.tail.ts.net");
    expect(switched.endpoint?.port).toBe(state.endpoint?.port);
    expect(new URL(control.pair().invitation!.qr).searchParams.get("pin")).toBe(qr.searchParams.get("pin"));
  } finally {
    control.shutdown();
  }
});
