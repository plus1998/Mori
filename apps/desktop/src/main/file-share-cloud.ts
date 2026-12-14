import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import type { ShareInput } from "../shared/file-share";
import type { SupabaseCenterDesktopClient } from "./supabase-center-client";
import { openSource, identity } from "./file-share-source";

type Session = Awaited<ReturnType<SupabaseCenterDesktopClient["fileShareSession"]>>;
const endpoint = (session: Session) => session.project + "/functions/v1/file-share";
const headers = (session: Session) => ({ apikey: session.anon, Authorization: "Bearer " + session.access });
async function command(session: Session, body: object, signal?: AbortSignal) {
  const res = await fetch(endpoint(session), {
    method: "POST",
    headers: { ...headers(session), "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: signal ?? AbortSignal.timeout(30000),
  });
  if (!res.ok)
    throw Error(
      res.status === 404
        ? "未部署 file-share，请更新 Supabase 后端"
        : ((await res.json().catch(() => null))?.error ?? "Supabase " + res.status),
    );
  return await res.json();
}
const chunkSize = 6 * 1024 * 1024;
export async function uploadFile(
  session: Session,
  file: FileHandle,
  size: number,
  key: string,
  signal: AbortSignal,
  progress: (bytes: number) => void,
) {
  const base = session.project + "/storage/v1";
  const auth = headers(session);
  const type = "application/octet-stream";
  if (size <= chunkSize) {
    const data = new Uint8Array(size);
    const { bytesRead } = await file.read(data, 0, size, 0);
    if (bytesRead !== size) throw Error("文件大小已改变");
    const res = await fetch(base + "/object/file-shares/" + key, {
      method: "POST",
      headers: { ...auth, "Content-Type": type },
      body: data,
      signal,
      redirect: "error",
    });
    if (!res.ok) throw Error("Storage 上传失败 " + res.status + " " + (await res.text()).slice(0, 240));
    progress(size);
    return;
  }
  const tus = { ...auth, "Tus-Resumable": "1.0.0" };
  const metadata = Object.entries({ bucketName: "file-shares", objectName: key, contentType: type })
    .map(([k, v]) => k + " " + Buffer.from(v).toString("base64"))
    .join(",");
  const url = base + "/upload/resumable";
  const init = await fetch(url, {
    method: "POST",
    headers: { ...tus, "Upload-Length": String(size), "Upload-Metadata": metadata },
    redirect: "error",
    signal,
  });
  const location = init.headers.get("location");
  if (!init.ok || !location)
    throw Error("TUS 初始化失败 " + init.status + " " + (await init.text()).slice(0, 240));
  const target = new URL(location, url);
  if (target.origin !== new URL(url).origin)
    throw Error("TUS 上传地址与 Supabase 来源不一致，请检查反向代理");
  let offset = 0;
  let retries = 0;
  while (offset < size) {
    signal.throwIfAborted();
    const buffer = new Uint8Array(Math.min(size - offset, chunkSize));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
    if (bytesRead !== buffer.length) throw Error("文件读取不完整");
    try {
      const res = await fetch(target, {
        method: "PATCH",
        body: buffer,
        headers: {
          ...tus,
          "Content-Type": "application/offset+octet-stream",
          "Upload-Offset": String(offset),
        },
        signal,
        redirect: "error",
      });
      if (!res.ok || Number(res.headers.get("upload-offset")) !== offset + bytesRead)
        throw Error("TUS 分片写入失败 " + res.status);
      offset += bytesRead;
      retries = 0;
    } catch (error) {
      if (++retries > 3 || signal.aborted) throw error;
      await new Promise((resolve) => setTimeout(resolve, retries * 1000));
      const head = await fetch(target, { method: "HEAD", headers: tus, signal, redirect: "error" });
      const received = Number(head.headers.get("upload-offset"));
      if (
        !head.ok ||
        !head.headers.has("upload-offset") ||
        !Number.isSafeInteger(received) ||
        received < offset ||
        received > offset + bytesRead
      )
        throw error;
      offset = received;
    }
    progress(offset);
  }
}
export async function revokeFile(
  center: SupabaseCenterDesktopClient,
  project: string,
  id: string,
  owner?: string,
) {
  const session = await center.fileShareSession();
  if (session.project !== project || session.user !== owner)
    throw Error("请先登录创建此分享的 Supabase 项目和账号");
  await command(session, { action: "revoke", id });
}
// Verify the public gateway itself before uploading. Some gateways rewrite HTML
// to text/plain or consume Authorization before it reaches the function.
export async function probeDownload(base: string, protectedFile: boolean, signal: AbortSignal) {
  const options = { signal, redirect: "error" as const };
  const probe = await fetch(base + "/probe", options);
  const marker = await probe.text();
  if (!probe.ok || !marker.includes("mori-share-probe"))
    throw Error("未部署可用的 file-share 下载服务，请更新 Supabase 后端");
  if (!marker.includes("mori-share-probe:object-size"))
    throw Error("当前文件分享服务无法正确校验上传大小。请将 Supabase 后端更新到 1.3.1 或更高版本后再上传。");
  if (probe.headers.get("content-type")?.toLowerCase().startsWith("text/html")) return "?page=1";
  if (protectedFile) {
    const challenge = await fetch(base + "/challenge", options);
    if (challenge.status !== 401 || !challenge.headers.get("www-authenticate")?.startsWith("Basic "))
      throw Error("当前域名不支持密码表单或浏览器认证，请配置可返回 HTML 的域名");
    const verify = await fetch(base + "/challenge", {
      ...options,
      headers: { Authorization: "Basic " + Buffer.from("Mori:probe").toString("base64") },
    });
    if (!verify.ok || (await verify.text()) !== "mori-share-ok")
      throw Error("Supabase 网关未转发文件访问认证，请配置可返回 HTML 的域名");
  }
  return "";
}

export async function publishFile(
  center: SupabaseCenterDesktopClient,
  input: ShareInput,
  id: string,
  token: string,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  const session = await center.fileShareSession();
  const suffix = await probeDownload(endpoint(session), !!input.password, signal);
  const { source, file } = await openSource(input.source);
  const digest = createHash("sha256").update(token).digest("hex");
  const key = session.user + "/" + id;
  let prepared = false;
  try {
    await command(session, { action: "prepare", id, name: source.name, size: source.size, digest }, signal);
    prepared = true;
    await uploadFile(session, file, source.size, key, signal, progress);
    if ((await identity(file)).identity !== source.identity) throw Error("上传期间文件已改变");
    const fresh = await center.fileShareSession();
    if (fresh.project !== session.project || fresh.user !== session.user) throw Error("Supabase 账号已切换");
    const result = await command(
      fresh,
      { action: "publish", id, password: input.password, seconds: input.seconds },
      signal,
    );
    signal.throwIfAborted();
    if (!Number.isFinite(result.expires)) throw Error("分享有效期无效");
    return {
      project: session.project,
      owner: session.user,
      scheduled: result.scheduled === true,
      url: endpoint(session) + "/s/" + token + suffix,
      expires: Number(result.expires),
    };
  } catch (e) {
    if (!prepared) throw e;
    try {
      await command(session, { action: "revoke", id });
    } catch (cleanup) {
      throw Error(String(e) + "；云端清理未确认：" + String(cleanup));
    }
    throw e;
  } finally {
    await file.close();
  }
}
