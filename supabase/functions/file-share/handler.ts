import { sha256Hex } from "../_shared/crypto.ts";
import { errorResponse, HttpError, json } from "../_shared/http.ts";
import {
  type AdminClient,
  createServiceClient,
  requireUser,
} from "../_shared/supabase.ts";
import { timingSafeEqual } from "node:crypto";

const bucket = "file-shares";
const table = "file_shares";
const encoder = new TextEncoder();
export async function passwordHash(password: string, id: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const hash = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: encoder.encode(id),
      hash: "SHA-256",
      iterations: 600000,
    },
    key,
    256,
  );
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}
function check(error: unknown) {
  if (error) {
    throw new HttpError(
      500,
      "File sharing storage or database operation failed.",
    );
  }
}
async function remove(admin: AdminClient, owner: string, id: string) {
  const result = await admin.storage.from(bucket).remove([owner + "/" + id]);
  check(result.error);
  check(
    (await admin.from(table).delete().eq("id", id).eq("owner_id", owner)).error,
  );
}
export async function cleanup(admin: AdminClient) {
  const { data, error } = await admin.from(table).select("id,owner_id")
    .lte("expires_at", new Date().toISOString()).order("expires_at").limit(32);
  check(error);
  for (const row of data ?? []) await remove(admin, row.owner_id, row.id);
  return json({ removed: data?.length });
}
export async function uploadedSize(
  admin: AdminClient,
  path: string,
): Promise<number> {
  const { data, error } = await admin.storage.from(bucket).info(path);
  if (error) {
    const status = "statusCode" in error ? Number(error.statusCode) : undefined;
    if (status === 404) {
      throw new HttpError(
        409,
        "Storage 中未找到上传的文件，请重新上传。",
        "upload_missing",
      );
    }
    throw new HttpError(
      502,
      "Storage 文件信息读取失败：" + error.message,
      "upload_info_failed",
    );
  }
  // Storage returns the verified byte count on the object itself. The optional
  // metadata field is supplied by the uploader and must not authorize publishing.
  const size = data?.size;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) {
    throw new HttpError(
      502,
      "Storage 未返回有效的文件大小，无法校验上传结果。",
      "upload_size_invalid",
    );
  }
  return size;
}

async function manage(req: Request, admin: AdminClient) {
  const user = await requireUser(req);
  const body = await req.json();
  const { action, id } = body;
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
  ) throw new HttpError(400, "Invalid id");
  if (action === "prepare") {
    const { digest, name, size } = body;
    if (
      typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest) ||
      typeof name !== "string" || !name ||
      name.length > 255 || /[\\/\x00-\x1f]/.test(name) ||
      !Number.isSafeInteger(size) || size < 0
    ) throw new HttpError(400, "Invalid file");
    check(
      (await admin.from(table).insert({
        id,
        owner_id: user.id,
        digest,
        name,
        size,
      })).error,
    );
    return json({ id });
  }
  if (action === "revoke") {
    const now = new Date().toISOString();
    const { data, error } = await admin.from(table).update({
      revoked_at: now,
      expires_at: now,
    }).eq("id", id).eq("owner_id", user.id).select("id");
    check(error);
    if (data?.length) await remove(admin, user.id, id);
    return json({ id });
  }
  if (action !== "publish") throw new HttpError(400, "Unknown action");
  const { password, seconds } = body;
  if (
    typeof password !== "string" || password.length > 128 ||
    ![600, 3600, 86400, 604800].includes(seconds)
  ) throw new HttpError(400, "Invalid options");
  const size = await uploadedSize(admin, user.id + "/" + id);
  const schedule = await admin.rpc("schedule_file_share_cleanup", {
    api_base: Deno.env.get("SUPABASE_URL"),
  });
  check(schedule.error);
  const password_hash = password ? await passwordHash(password, id) : null;
  const now = new Date().toISOString();
  const expires = Date.now() + seconds * 1000;
  const { data, error } = await admin.from(table).update({
    published_at: now,
    expires_at: new Date(expires).toISOString(),
    password_hash,
  })
    .eq("id", id).eq("owner_id", user.id).eq("size", size)
    .is("revoked_at", null).is("published_at", null).gt("expires_at", now)
    .select("id");
  check(error);
  if (!data?.length) {
    throw new HttpError(
      409,
      "待发布记录已失效，或 Storage 文件大小与原文件不一致。",
      "upload_conflict",
    );
  }
  return json({ expires, scheduled: schedule.data === true });
}
export function readBasic(req: Request) {
  const value = req.headers.get("authorization");
  if (!value?.startsWith("Basic ")) return;
  try {
    const decoded = new TextDecoder().decode(
      Uint8Array.from(atob(value.slice(6)), (c) => c.charCodeAt(0)),
    );
    const index = decoded.indexOf(":");
    if (index >= 0) return decoded.slice(index + 1);
  } catch {
    return;
  }
}
function promptForPassword(realm: string) {
  return new Response("Enter Mori as username and the share password.", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Mori file ' + realm +
        '", charset="UTF-8"',
    },
  });
}

function landing(body: string) {
  return new Response(
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Mori · 文件分享</title>
<style>body{margin:15vh auto;padding:18px;max-width:390px;background:#f5f6f8;color:#23262d;font:16px system-ui}
main{background:white;padding:30px;border-radius:20px;overflow-wrap:anywhere}small{color:#526477}
input,button{display:block;width:100%;padding:14px;margin-top:16px;box-sizing:border-box;font:inherit;border:1px solid #ddd;border-radius:10px}
button{background:#184d46;color:white;border:0}</style><main><small>Mori / 文件分享</small>${body}</main></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
      },
    },
  );
}

export async function download(
  req: Request,
  admin: AdminClient,
  token: string,
) {
  const { data: row, error } = await admin.from(table).select("*").eq(
    "digest",
    await sha256Hex(token),
  )
    .is("revoked_at", null).not("published_at", "is", null).gt(
      "expires_at",
      new Date().toISOString(),
    ).maybeSingle();
  check(error);
  if (!row) throw new HttpError(404, "Share unavailable");
  const form = new URL(req.url).searchParams.has("page");
  if (form && req.method === "GET") {
    const name = String(row.name).replaceAll("&", "&amp;").replaceAll(
      "<",
      "&lt;",
    ).replaceAll(">", "&gt;");
    const prompt = row.password_hash
      ? '<input type="password" name="password" required maxlength="128" placeholder="访问密码">'
      : `<h2>${name}</h2><small>${row.size} bytes</small>`;
    return landing(
      `<form method="post">${prompt}<button>下载文件</button></form>`,
    );
  }
  if (row.password_hash) {
    let password: string | null | undefined;
    if (form && req.method === "POST") {
      if (
        !req.headers.get("content-type")?.startsWith(
          "application/x-www-form-urlencoded",
        ) ||
        !req.headers.has("content-length") ||
        Number(req.headers.get("content-length")) > 2048
      ) throw new HttpError(400, "Invalid form");
      password = new URLSearchParams(await req.text()).get("password");
    } else password = readBasic(req);
    let ok = false;
    if (password && password.length <= 128) {
      const attempt = await admin.rpc("file_share_attempt", {
        share_id: row.id,
      });
      check(attempt.error);
      if (!attempt.data) {
        throw new HttpError(429, "Too many attempts, retry in a minute");
      }
      ok = timingSafeEqual(
        encoder.encode(await passwordHash(password, row.id)),
        encoder.encode(row.password_hash),
      );
    }
    if (!ok) {
      if (form) return landing("<p>密码错误，请返回重试。</p>");
      return promptForPassword(row.id);
    }
  }
  const ttl = Math.min(
    60,
    Math.floor((Date.parse(row.expires_at) - Date.now()) / 1000),
  );
  if (ttl < 1) throw new HttpError(410, "Share expired");
  const signed = await admin.storage.from(bucket).createSignedUrl(
    row.owner_id + "/" + row.id,
    ttl,
    { download: row.name },
  );
  if (signed.error || !signed.data) {
    throw new HttpError(404, "File unavailable");
  }
  const url = new URL(signed.data.signedUrl);
  const i = url.pathname.indexOf("/storage/v1/");
  if (i < 0) throw new HttpError(500, "Invalid storage URL");
  // Relative to /functions/v1/file-share/s/<token>, retaining any reverse proxy prefix.
  return new Response(null, {
    status: req.method === "POST" ? 303 : 307,
    headers: {
      Location: "../../../../" + url.pathname.slice(i + 1) + url.search,
    },
  });
}
export async function handleShare(req: Request) {
  try {
    const path = new URL(req.url).pathname;
    const token = path.match(/\/file-share\/s\/([\w-]{32})$/)?.[1];
    if (req.method === "GET" && path.endsWith("/file-share/probe")) {
      return landing("mori-share-probe:object-size");
    }
    if (req.method === "GET" && path.endsWith("/file-share/challenge")) {
      return readBasic(req) === "probe"
        ? new Response("mori-share-ok")
        : promptForPassword("probe");
    }
    const admin = createServiceClient();
    if (req.method === "POST" && path.endsWith("/file-share/cleanup")) {
      return await cleanup(admin);
    }
    if (req.method === "POST" && path.endsWith("/file-share")) {
      return await manage(req, admin);
    }
    if (
      token &&
      (["GET", "HEAD"].includes(req.method) ||
        (req.method === "POST" && new URL(req.url).searchParams.has("page")))
    ) {
      return await download(req, admin, token);
    }
    return new Response(null, { status: 404 });
  } catch (e) {
    return errorResponse(e);
  }
}
