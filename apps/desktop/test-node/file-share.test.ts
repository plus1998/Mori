import test from "node:test";
import { generateSharePassword } from "../src/shared/file-share";
import assert from "node:assert/strict";
import { mkdtemp, open, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  FileShareServer,
  hashPassword,
  selectRange,
  type LocalShare,
  type ShareEvent,
} from "../src/main/file-share-server";
import { inspectSource } from "../src/main/file-share-source";
import { uploadFile, probeDownload, publishFile, revokeFile } from "../src/main/file-share-cloud";
import { createServer } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";

test("share passwords use four digits, preserving leading zeroes and rejecting biased samples", (t) => {
  assert.match(generateSharePassword(), /^[0-9]{4}$/);
  const values = [60_000, 7, 59_999, 0];
  t.mock.method(crypto, "getRandomValues", (buffer: Uint16Array) => {
    buffer[0] = values.shift()!;
    return buffer;
  });
  assert.equal(generateSharePassword(), "0007");
  assert.equal(generateSharePassword(), "9999");
  assert.equal(generateSharePassword(), "0000");
});

test("Range includes last byte and handles sparse files beyond 4 GiB", () => {
  const size = 2 ** 32 + 27;
  assert.deepEqual(selectRange("bytes=-12", size), { start: size - 12, end: size - 1 });
  assert.deepEqual(selectRange("bytes=4294967296-", size), { start: 2 ** 32, end: size - 1 });
  assert.equal(selectRange("bytes=8-7", size), null);
  assert.equal(selectRange("bytes=0-", 0), null);
  assert.equal(selectRange("bytes=0-4,6-7", size), undefined);
});
test("file identity, access gate, independent revocation and expiration", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "mori-file-"));
  const file = path.join(root, "文件 1 <a>.txt");
  const events: ShareEvent[] = [];
  const server = new FileShareServer((e) => events.push(e));
  t.after(async () => {
    server.remove("a");
    server.remove("b");
    server.remove("c");
    await rm(root, { recursive: true });
  });
  await writeFile(file, "abcdefghij");
  await symlink(file, path.join(root, "link"));
  await assert.rejects(inspectSource({ path: path.join(root, "link"), root }));
  await assert.rejects(inspectSource({ path: file, root: path.dirname(process.execPath) }));
  await assert.rejects(inspectSource({ path: root }));
  const source = await inspectSource({ path: file, root });
  const share: LocalShare = {
    id: "a",
    token: "A",
    source,
    host: "127.0.0.1",
    port: 0,
    expires: Date.now() + 60000,
    tail: false,
    hash: await hashPassword("0007", "A"),
  };
  const port = await server.add(share);
  assert.equal(await server.add({ ...share, id: "b", token: "B", hash: "" }), port);
  const base = "http://127.0.0.1:" + port + "/s/";
  const gated = base + "A";
  const direct = base + "B/download";
  const unlock = (password: string) =>
    fetch(gated, { method: "POST", body: new URLSearchParams({ password }), redirect: "manual" });
  assert.doesNotMatch(await (await fetch(gated)).text(), /文件 1/);
  assert.equal((await fetch(gated + "/download")).status, 403);
  assert.equal((await unlock("wrong")).status, 403);
  assert.equal((await unlock("7")).status, 403);
  const auth = await unlock("0007");
  assert.equal(auth.status, 303);
  const cookie = auth.headers.get("set-cookie")!.split(";")[0]!;
  assert.match(await (await fetch(gated, { headers: { cookie } })).text(), /&lt;a&gt;/);
  const ranged = await fetch(gated + "/download", { headers: { cookie, range: "bytes=3-6" } });
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get("content-range"), "bytes 3-6/10");
  assert.equal(await ranged.text(), "defg");
  assert.equal((await fetch(direct, { method: "HEAD" })).headers.get("content-length"), "10");
  assert.equal((await fetch(direct, { headers: { range: "bytes=11-" } })).status, 416);
  assert.equal(
    await (await fetch(direct, { headers: { range: "bytes=3-6", "if-range": '"other"' } })).text(),
    "abcdefghij",
  );
  server.remove("a");
  assert.equal((await fetch(gated + "/download", { headers: { cookie } })).status, 404);
  assert.equal(await (await fetch(direct)).text(), "abcdefghij");
  await writeFile(file, "a completely different file");
  await assert.rejects(inspectSource(source));
  await server.add({ ...share, id: "c", token: "C", hash: "" });
  assert.equal((await fetch(direct)).status, 410);
  assert(events.some((e) => e.id === "b" && e.kind === "changed"));
  server.sweep(share.expires + 1);
  assert(events.some((e) => e.id === "c" && e.kind === "expired"));
  await assert.rejects(fetch(direct));
});
test("Supabase checks the advertised file limit before prepare and explains a TUS 413 without guessing the limit", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "mori-limit-"));
  const filePath = path.join(root, "setup.exe");
  const file = await open(filePath, "w");
  const size = Math.round(57.3 * 1024 ** 2);
  await file.truncate(size);
  await file.close();
  const source = await inspectSource({ path: filePath });
  const calls: string[] = [];
  let limit = String(50 * 1024 ** 2);
  let allowInit = false;
  const server = createServer(async (req, res) => {
    if (req.url === "/functions/v1/file-share/probe")
      return res.writeHead(200, { "Content-Type": "text/html" }).end("mori-share-probe:object-size");
    if (req.url === "/functions/v1/file-share") {
      let body = "";
      for await (const chunk of req) body += chunk;
      calls.push(JSON.parse(body).action);
      return res.end("{}");
    }
    assert(req.method);
    calls.push(req.method);
    if (req.method === "OPTIONS") return res.writeHead(204, limit ? { "Tus-Max-Size": limit } : {}).end();
    if (req.method === "POST" && allowInit)
      return res.writeHead(201, { location: "/storage/v1/upload/resumable/test" }).end();
    req.resume();
    res.writeHead(413).end("Maximum size exceeded");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await rm(root, { recursive: true });
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const session = { project: `http://127.0.0.1:${address.port}`, user: "u", anon: "a", access: "b" };
  const center = { fileShareSession: async () => session } as Parameters<typeof publishFile>[0];
  const publish = (selected = source) =>
    publishFile(
      center,
      { source: selected, channel: "supabase", host: "", password: "1234", seconds: 3600 },
      "id",
      "token",
      new AbortController().signal,
      () => {},
    );
  await assert.rejects(publish(), /57\.3 MiB.*上限.*50\.0 MiB/);
  assert.deepEqual(calls.splice(0), ["OPTIONS"]);

  limit = String(size - 1);
  await assert.rejects(publish(), new RegExp(`${size} B.*上限 ${size - 1} B`));
  assert.deepEqual(calls.splice(0), ["OPTIONS"]);

  limit = "";
  await assert.rejects(publish(), /57\.3 MiB.*上限。.*局域网.*Tailscale.*file-shares/);
  assert.deepEqual(calls.splice(0), ["OPTIONS", "prepare", "POST", "revoke"]);

  const small = path.join(root, "small.txt");
  await writeFile(small, "abc");
  await assert.rejects(publish(await inspectSource({ path: small })), /3 B.*单文件上限/);
  assert.deepEqual(calls.splice(0), ["prepare", "POST", "revoke"]);

  limit = String(size);
  allowInit = true;
  await assert.rejects(publish(), /6\.0 MiB.*分片.*413/);
  assert.deepEqual(calls, ["OPTIONS", "prepare", "POST", "PATCH", "revoke"]);
});

test("TUS recovers accepted chunk after lost acknowledgement", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "mori-tus-"));
  const file = await open(path.join(root, "data"), "w+");
  const size = 6 * 1024 * 1024 + 42;
  await file.truncate(size);
  const offsets: number[] = [];
  let received = 0;
  const server = createServer(async (req, res) => {
    if (req.method === "POST")
      return res.writeHead(201, { location: "/storage/v1/upload/resumable/test" }).end();
    if (req.method === "HEAD") return res.writeHead(200, { "upload-offset": received }).end();
    offsets.push(Number(req.headers["upload-offset"]));
    for await (const chunk of req) received += chunk.length;
    res.writeHead(offsets.length === 1 ? 500 : 204, { "upload-offset": received }).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await file.close();
    await rm(root, { recursive: true });
  });
  const address = server.address();
  assert(address && typeof address === "object");
  await uploadFile(
    { project: "http://127.0.0.1:" + address.port, anon: "a", access: "b", user: "u" },
    file,
    size,
    "u/test",
    new AbortController().signal,
    () => {},
  );
  assert.deepEqual(offsets, [0, size - 42]);
  assert.equal(received, size);
});

test("Supabase probes the public response and refuses a missing password challenge", async (t) => {
  let mode = "html";
  const server = createServer((req, res) => {
    if (req.url === "/probe")
      return res
        .writeHead(200, { "Content-Type": mode === "html" ? "text/html" : "text/plain" })
        .end(mode === "legacy" ? "mori-share-probe" : "mori-share-probe:object-size");
    if (mode === "blocked") return res.writeHead(403).end();
    if (req.headers.authorization === "Basic " + Buffer.from("Mori:probe").toString("base64"))
      return res.end("mori-share-ok");
    res.writeHead(401, { "WWW-Authenticate": 'Basic realm="test"' }).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port;
  const probe = () => probeDownload(base, true, new AbortController().signal);
  assert.equal(await probe(), "?page=1");
  mode = "legacy";
  await assert.rejects(probe(), /1\.3\.1/);
  mode = "basic";
  assert.equal(await probe(), "");
  mode = "blocked";
  await assert.rejects(probe());
  const center = { fileShareSession: async () => ({ project: base, user: "different" }) } as Parameters<
    typeof revokeFile
  >[0];
  await assert.rejects(revokeFile(center, base, "test", "owner"), /账号/);
});

test("HTTP serves the tail of a real sparse file larger than 4 GiB without reading it all", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "mori-large-"));
  const pathName = path.join(root, "large.bin");
  const file = await open(pathName, "w");
  await file.write(Buffer.from("tail"), 0, 4, 2 ** 32 + 1);
  await file.close();
  const source = await inspectSource({ path: pathName, root });
  const server = new FileShareServer(() => {});
  t.after(async () => {
    server.remove("large");
    await rm(root, { recursive: true });
  });
  const port = await server.add({
    source,
    id: "large",
    token: "large",
    port: 0,
    host: "127.0.0.1",
    expires: Date.now() + 10000,
    hash: "",
    tail: false,
  });
  const response = await fetch("http://127.0.0.1:" + port + "/s/large/download", {
    headers: { range: "bytes=-4" },
  });
  assert.equal(response.headers.get("content-range"), "bytes 4294967297-4294967300/4294967301");
  assert.equal(await response.text(), "tail");
});
