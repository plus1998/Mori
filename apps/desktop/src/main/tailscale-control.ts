import type { DirectSettings, DirectStore } from "./tailscale-store";
import type { TailscaleSnapshot } from "../shared/tailscale-control";
import { execFile } from "node:child_process";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual, X509Certificate } from "node:crypto";
import { existsSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { isIPv4, type Socket } from "node:net";
import { hostname, networkInterfaces } from "node:os";
import { createServer, type Server, type TLSSocket } from "node:tls";
import { promisify } from "node:util";
import { isEcoJsonRpcRequest } from "@eco/shared";
import type { DesktopEventCenter } from "./event-center";
import { MobileRemoteEventPublisher } from "./mobile-remote-event-publisher";
import { bindingHasEventsRead, dispatchRemoteRequest } from "./remote-control";

const capabilities = ["rpc:invoke", "events:read"];
const maxBytes = 8 * 1024 * 1024;

export function isTailnetIPv4(host: string): boolean {
  const octets = host.split(".");
  return isIPv4(host) && octets[0] === "100" && Number(octets[1]) >= 64 && Number(octets[1]) <= 127;
}

type Endpoint = { host: string; dns?: string };
type Device = DirectSettings["devices"][number];
type Invitation = { id: string; token: string; expires: number; reserved?: boolean };
type Pending = { invite: Invitation; device: Device; previous: Device | undefined };

function localAddresses() {
  return Object.values(networkInterfaces()).flatMap(entries => entries?.map(entry => entry.address) ?? []);
}

async function resolveIPv4(name: string) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const results = await Promise.race([
      lookup(name, { family: 4, all: true }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("DNS timeout")), 5000);
      }),
    ]);
    return results.map(entry => entry.address);
  } finally {
    clearTimeout(timeout);
  }
}

export async function manualEndpoint(
  input: string, local = localAddresses, resolve = resolveIPv4,
): Promise<Endpoint> {
  const name = input.trim().toLowerCase().replace(/\.$/, "");
  const ipv4 = isTailnetIPv4(name);
  if (!ipv4 && (name.length > 253 ||
      !/^[a-z0-9-]+\.[a-z0-9.-]+\.ts\.net$/.test(name) ||
      name.split(".").some(label => !label || label.length > 63 || label.startsWith("-") || label.endsWith("-")))) {
    throw new Error("TS_INVALID_ADDRESS");
  }
  let candidates: string[];
  try {
    candidates = ipv4 ? [name] : await resolve(name);
  } catch {
    throw new Error("TS_DNS_FAILED");
  }
  const addresses = local();
  const host = candidates.find(ip => isTailnetIPv4(ip) && addresses.includes(ip));
  if (!host) throw new Error("TS_NOT_LOCAL");
  return ipv4 ? { host } : { host, dns: name };
}

async function tailscaleAddress(): Promise<Endpoint> {
  const cli = [
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/usr/bin/tailscale", "/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale",
    "C:\\Program Files\\Tailscale\\tailscale.exe",
  ].find(existsSync);
  if (!cli) throw new Error("Tailscale CLI not found. Install Tailscale and connect first.");
  const { stdout } = await promisify(execFile)(cli, ["status", "--json"], {
    timeout: 5000, maxBuffer: 8388608,
  });
  const status = JSON.parse(stdout);
  const host = status.Self?.TailscaleIPs?.find(isTailnetIPv4);
  if (status.BackendState !== "Running" || !host ||
      !localAddresses().includes(host)) {
    throw new Error("Tailscale is not connected.");
  }
  const name = status.CurrentTailnet?.MagicDNSEnabled && status.Self?.DNSName?.replace(/\.$/, "");
  return { host, dns: name && /^[a-z0-9.-]+\.ts\.net$/i.test(name) ? name : undefined };
}

function secret(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function pinOf(cert: string) {
  return new X509Certificate(cert).fingerprint256.replaceAll(":", "").toLowerCase();
}

function digest(secret: string) {
  return createHash("sha256").update(secret).digest("hex");
}

export class TailscaleControl {
  private server?: Server;
  private sockets = new Set<Socket>();
  private peers = new Map<TLSSocket, string>();
  private generation = 0;
  private settings: DirectSettings | undefined;
  private failure = "";
  private retry?: ReturnType<typeof setTimeout>;
  private invitation?: Invitation;
  private endpoint?: Endpoint;
  private checking = false;
  private restoring = false;
  private claimed?: string;

  constructor(private readonly center: DesktopEventCenter, private readonly store: DirectStore,
    private readonly address: () => Promise<Endpoint> = tailscaleAddress,
    private readonly cloudDevice: () => string | undefined = () => undefined,
    private readonly manual: (address: string) => Promise<Endpoint> = manualEndpoint) {}

  private resolveAddress() {
    const selected = this.settings?.manualAddress;
    return selected ? this.manual(selected) : this.address();
  }

  // Both authenticated routes receive the same opaque label. No cloud credentials
  // or direct connection coordinates are sent to the other route.
  linkId(cloudDeviceId = this.cloudDevice()) {
    if (!cloudDeviceId || !this.settings) return;
    return createHmac("sha256", this.settings.key).update("mori-link-v1/" + cloudDeviceId).digest("hex");
  }

  snapshot(): TailscaleSnapshot {
    if (this.invitation && Date.now() >= this.invitation.expires) delete this.invitation;
    const online = new Set(this.peers.values());
    return {
      enabled: Boolean(this.settings?.enabled), listening: Boolean(this.server?.listening),
      connected: online.size,
      ...(this.settings?.manualAddress && { manualAddress: this.settings.manualAddress }),
      ...(this.server?.listening && this.endpoint && this.settings &&
        { endpoint: { ...this.endpoint, port: this.settings.port } }),
      devices: (this.settings?.devices ?? []).map(({ id, name, pairedAt }) =>
        ({ id, name, pairedAt, online: online.has(id) })),
      ...(this.failure && { error: this.failure }),
      ...(this.invitation && { pending: this.invitation.id }),
      ...(this.claimed && { claimed: this.claimed }),
    };
  }

  pair(): TailscaleSnapshot {
    const address = this.server?.address();
    if (!this.settings?.enabled || !address || typeof address === "string") throw new Error("Tailscale is offline.");
    const token = randomBytes(32).toString("hex");
    const id = randomUUID();
    this.invitation = { id, token, expires: Date.now() + 300000 };
    const query = new URLSearchParams({ host: address.address, port: String(address.port), pin: pinOf(this.settings.cert), token });
    query.set("v", "2");
    if (this.endpoint?.dns) query.set("dns", this.endpoint.dns);
    return { ...this.snapshot(), invitation: { id, qr: `mori://tailscale?${query}` } };
  }

  cancel(id: string) {
    if (this.invitation?.id === id) delete this.invitation;
    return this.snapshot();
  }

  private save(settings: DirectSettings) {
    this.store.save(settings);
    this.settings = settings;
  }

  revoke(id: string) {
    if (!this.settings?.devices.some(d => d.id === id)) throw new Error("Unknown paired device.");
    this.save({ ...this.settings, devices: this.settings.devices.filter(d => d.id !== id) });
    this.disconnectDevice(id);
    return this.snapshot();
  }

  private disconnectDevice(id: string) {
    for (const [socket, peer] of this.peers) {
      if (id !== peer) continue;
      this.peers.delete(socket);
      socket.end('{"revoked":true}\n');
    }
  }

  shutdown() {
    this.generation++;
    clearTimeout(this.retry);
    delete this.retry;
    delete this.invitation;
    this.server?.close();
    delete this.server;
    delete this.endpoint;
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    this.peers.clear();
  }

  stop() {
    if (this.settings) this.save({ ...this.settings, enabled: false });
    this.shutdown();
    this.failure = "";
    return this.snapshot();
  }

  async restore() {
    if (this.restoring || this.server) return;
    this.restoring = true;
    try {
      this.settings = this.store.load();
      this.failure = "";
      if (this.settings?.enabled) await this.start();
    } catch (error) {
      if (this.settings?.enabled !== false && !this.server) {
        this.failure = String(error);
        this.scheduleCheck();
      }
    } finally {
      this.restoring = false;
    }
  }

  private scheduleCheck() {
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.checkNetwork(), 15000);
    this.retry.unref();
  }

  async checkNetwork() {
    if (this.checking || this.restoring) return;
    if (!this.server) {
      if (this.retry && this.settings?.enabled !== false) await this.restore();
      return;
    }
    if (!this.server.listening || !this.settings?.enabled) return;
    this.checking = true;
    const generation = this.generation;
    try {
      const current = await this.resolveAddress();
      if (generation !== this.generation) return;
      if (current.host !== this.endpoint?.host) {
        this.shutdown();
        await this.restore();
      } else {
        this.endpoint = current;
        this.scheduleCheck();
      }
    } catch (error) {
      if (generation !== this.generation) return;
      this.shutdown();
      this.failure = String(error);
      this.scheduleCheck();
    } finally {
      this.checking = false;
    }
  }

  // Empty means explicitly return to automatic detection. Validate before
  // disturbing the active listener, and keep existing phone authorizations.
  async configure(input: string): Promise<TailscaleSnapshot> {
    const generation = this.generation;
    const value = input.trim();
    const endpoint = value ? await this.manual(value) : await this.address();
    if (generation !== this.generation) throw new Error("Tailscale start cancelled");
    const selected = value ? (endpoint.dns ?? endpoint.host) : "";
    if (this.server?.listening && this.settings && this.endpoint?.host === endpoint.host) {
      this.save({ ...this.settings, manualAddress: selected });
      this.endpoint = endpoint;
      this.failure = "";
      return this.snapshot();
    }
    return this.listen({ endpoint, selected });
  }

  async start(): Promise<TailscaleSnapshot> {
    if (this.server?.listening) return this.snapshot();
    return this.listen();
  }

  private async listen(change?: { endpoint: Endpoint; selected: string }): Promise<TailscaleSnapshot> {
    this.shutdown();
    const generation = this.generation;
    this.settings ??= this.store.load();
    const endpoint = change?.endpoint ?? await this.resolveAddress();
    const { host } = endpoint;
    let identity = this.settings;
    if (!identity) {
      const { generate } = await import("selfsigned");
      const { cert, private: key } = await generate([{ name: "commonName", value: "Mori" }], {
        keyType: "ec", algorithm: "sha256", notAfterDate: new Date(Date.now() + 3650 * 86400000),
      });
      identity = { cert, key, enabled: true, port: 0, devices: [] };
    }
    if (generation !== this.generation) throw new Error("Tailscale start cancelled");
    const pin = pinOf(identity.cert);
    const server = createServer({ key: identity.key, cert: identity.cert, minVersion: "TLSv1.2", handshakeTimeout: 8000 }, socket => {
      if (this.server !== server || !this.settings?.enabled ||
          (socket.remoteAddress !== host && !isTailnetIPv4(socket.remoteAddress ?? ""))) return socket.destroy();
      this.accept(socket, `tailscale-${pin}`);
    });
    server.maxConnections = 16;
    server.on("connection", socket => {
      this.sockets.add(socket);
      socket.once("close", () => this.sockets.delete(socket));
    });
    this.server = server;
    this.endpoint = endpoint;
    const { port } = identity;
    await new Promise<void>((resolve, reject) => {
      server.on("error", error => {
        if (this.server === server) {
          this.shutdown();
          this.failure = error.message;
          if (this.settings?.enabled) this.scheduleCheck();
        }
        reject(error);
      });
      server.once("close", () => reject(new Error("Tailscale listener closed")));
      server.listen(port, host, resolve);
    });
    const bound = server.address();
    if (!bound || typeof bound === "string" || this.server !== server) throw new Error("Tailscale listener unavailable");
    try {
      if (!this.settings?.enabled || change) {
        this.save({ ...(this.settings ?? identity), port: bound.port, enabled: true,
          ...(change && { manualAddress: change.selected }) });
      }
    } catch (error) {
      this.shutdown();
      throw error;
    }
    this.failure = "";
    this.scheduleCheck();
    return this.snapshot();
  }

  private lookup(value: unknown) {
    if (!secret(value)) return;
    const hash = Buffer.from(digest(value), "hex");
    return this.settings?.devices.find(d => timingSafeEqual(hash, Buffer.from(d.hash, "hex")));
  }

  private beginPair(input: Record<string, unknown>, socket: TLSSocket): Pending | undefined {
    const invite = this.invitation;
    if (!invite || invite.reserved || Date.now() >= invite.expires || !secret(input.token) ||
        !timingSafeEqual(Buffer.from(input.token), Buffer.from(invite.token)) ||
        !secret(input.phone) || typeof input.name !== "string" || !input.name.trim()) return;
    const phone = digest(input.phone);
    const old = this.lookup(input.previous);
    const previous = this.settings?.devices.find(d => d.phone === phone) ?? (old?.phone ? undefined : old);
    const credential = randomBytes(32).toString("hex");
    const device = {
      id: previous?.id ?? randomUUID(), name: input.name.trim().slice(0, 96),
      pairedAt: Date.now(), hash: digest(credential), phone,
    };
    invite.reserved = true;
    socket.write(JSON.stringify({ offer: credential, name: hostname() }) + "\n");
    return { invite, device, previous };
  }

  private confirm(pending: Pending, confirmation: unknown) {
    const { invite, previous, device } = pending;
    if (!this.settings?.enabled || this.invitation !== invite || Date.now() >= invite.expires ||
        !secret(confirmation) || digest(confirmation) !== device.hash ||
        (previous && !this.settings.devices.includes(previous))) return;
    const devices = this.settings.devices.filter(d => d.id !== device.id);
    this.save({ ...this.settings, devices: [...devices, device] });
    delete this.invitation;
    this.claimed = invite.id;
    this.failure = "";
    if (previous) this.disconnectDevice(previous.id);
    return device;
  }

  private accept(socket: TLSSocket, deviceId: string) {
    let pending: Pending | undefined;
    let buffer = "";
    let inFlight = 0;
    let unsubscribe: (() => void) | undefined;
    const send = (message: unknown) => {
      if (socket.destroyed || !this.peers.has(socket)) return;
      try {
        const data = JSON.stringify(message) + "\n";
        if (socket.writableLength + Buffer.byteLength(data) > maxBytes * 2) return socket.destroy();
        socket.write(data);
      } catch {
        socket.destroy();
      }
    };
    const publisher = new MobileRemoteEventPublisher({ deliver: send });
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      if (pending && this.invitation === pending.invite) delete this.invitation;
      this.peers.delete(socket);
      unsubscribe?.();
      publisher.reset();
    });
    const authTimeout = setTimeout(() => socket.destroy(), 15000);
    socket.once("close", () => clearTimeout(authTimeout));
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      while (!socket.destroyed) {
        const end = buffer.indexOf("\n");
        if ((end < 0 ? buffer.length : end) > (unsubscribe ? maxBytes : 1024)) return socket.destroy();
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (!unsubscribe) {
          let auth: Device | undefined;
          let restored = false;
          try {
            if (!this.settings?.enabled || this.server === undefined) return socket.destroy();
            const input = JSON.parse(line);
            if (pending) {
              auth = this.confirm(pending, input?.confirm);
            } else if (input?.token) {
              pending = this.beginPair(input, socket);
              if (pending) continue;
            } else {
              auth = this.lookup(input?.credential);
              // A lost final acknowledgement may leave a staged credential on
              // the phone. Only its own still-authorized former key can restore it.
              if (!auth && input?.previous) {
                auth = this.lookup(input.previous);
                if (auth?.phone && (!secret(input.phone) || digest(input.phone) !== auth.phone)) auth = undefined;
                restored = !!auth;
              }
              if (auth && !auth.phone && secret(input?.phone)) {
                const phone = digest(input.phone);
                if (!this.settings.devices.some(d => d.phone === phone)) {
                  const devices = this.settings.devices.map(d => d === auth ? { ...d, phone } : d);
                  this.save({ ...this.settings, devices });
                }
              }
            }
          } catch (error) {
            if (!(error instanceof SyntaxError)) this.failure = String(error);
            return socket.destroy();
          }
          if (!auth) {
            socket.end('{"revoked":true}\n');
            socket.pause();
            return;
          }
          clearTimeout(authTimeout);
          socket.setTimeout(90000, () => socket.destroy());
          this.peers.set(socket, auth.id);
          unsubscribe = this.center.subscribe({
            publish: (event, notification) => {
              if (bindingHasEventsRead(capabilities)) publisher.publish(event, notification);
            },
          });
          send({ ready: deviceId, name: hostname(), restored, dns: this.endpoint?.dns, link: this.linkId() });
          continue;
        }
        if (!this.peers.has(socket) || inFlight >= 128) return socket.destroy();
        let request: unknown;
        try { request = JSON.parse(line); } catch { return socket.destroy(); }
        if (!isEcoJsonRpcRequest(request)) return socket.destroy();
        inFlight++;
        void dispatchRemoteRequest(this.center, deviceId, capabilities, request)
          .then(response => { if (response) send(response); })
          .finally(() => { inFlight--; });
      }
    });
  }
}
