import {
  download,
  passwordHash,
  readBasic,
} from "../functions/file-share/handler.ts";
import type { AdminClient } from "../functions/_shared/supabase.ts";
function assert(value: unknown, msg: string) {
  if (!value) throw Error(msg);
}
Deno.test("anonymous share access checks password before signing and preserves reverse proxy path", async () => {
  const base = "https://example.test/prefix/functions/v1/file-share/s/abc";
  const row = {
    id: "test",
    owner_id: "owner",
    name: "test.bin",
    expires_at: new Date(Date.now() + 50000).toISOString(),
    password_hash: await passwordHash("a:b", "test"),
  };
  let signed = 0;
  const query = {
    select: () => query,
    eq: () => query,
    is: () => query,
    not: () => query,
    gt: () => query,
    maybeSingle: () => Promise.resolve({ data: row }),
  };
  const admin = {
    from: () => query,
    rpc: () => Promise.resolve({ data: true }),
    storage: {
      from: () => ({
        createSignedUrl: (path: string, ttl: number) => {
          assert(path === "owner/test", "wrong object");
          assert(ttl > 0 && ttl <= 50, "expiry exceeded");
          signed++;
          return Promise.resolve({
            data: {
              signedUrl:
                "http://internal:8000/storage/v1/object/sign/file-shares/owner/test?token=test&download=test.bin",
            },
          });
        },
      }),
    },
  } as unknown as AdminClient;
  const request = (pw: string) =>
    new Request(base, {
      headers: { Authorization: "Basic " + btoa("Mori:" + pw) },
    });
  assert(!readBasic(new Request(base)), "missing credentials");
  assert(
    (await download(new Request(base), admin, "abc")).status === 401,
    "no prompt",
  );
  assert(
    (await download(request("wrong"), admin, "abc")).status === 401,
    "wrong password allowed",
  );
  const page = base + "?page=1";
  const form = await download(new Request(page), admin, "abc");
  const html = await form.text();
  assert(
    form.status === 200 && html.includes('type="password"') &&
      !html.includes(row.name),
    "unsafe landing",
  );
  assert(signed === 0, "signature created before validation");
  const response = await download(request("a:b"), admin, "abc");
  assert(response.status === 307 && signed === 1, "signature missing");
  assert(
    new URL(response.headers.get("Location")!, base).href ===
      "https://example.test/prefix/storage/v1/object/sign/file-shares/owner/test?token=test&download=test.bin",
    "bad redirect",
  );
  const body = "password=a%3Ab";
  const posted = await download(
    new Request(page, {
      method: "POST",
      body,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Content-Length": String(body.length),
      },
    }),
    admin,
    "abc",
  );
  assert(
    posted.status === 303 && signed === 2,
    "form must redirect to signed GET",
  );
});
