import { HttpError } from "../_shared/http.ts";

const encoder = new TextEncoder();
const client = Deno.createHttpClient({ http1: false, http2: true });

export type ApnsTarget = {
  bundle_id: string;
  environment: "development" | "production";
};

let jwt: { value: string; issuedAt: number } | undefined;

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function encodeJson(value: object): string {
  return base64Url(encoder.encode(JSON.stringify(value)));
}

export function requireApnsConfiguration(): {
  keyId: string;
  teamId: string;
  privateKey: string;
} {
  const keyId = Deno.env.get("MORI_APNS_KEY_ID");
  const teamId = Deno.env.get("MORI_APNS_TEAM_ID");
  const privateKey = Deno.env.get("MORI_APNS_PRIVATE_KEY");
  if (!keyId || !teamId || !privateKey) {
    throw new HttpError(
      503,
      "APNs is not configured on this Center.",
      "apns_unconfigured",
    );
  }
  return { keyId, teamId, privateKey };
}

async function authorization(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (jwt && now - jwt.issuedAt < 45 * 60) return jwt.value;
  const { keyId, teamId, privateKey } = requireApnsConfiguration();
  const der = privateKey.replace(/-----[^-]+-----|\s/g, "");
  const key = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(atob(der), (byte) => byte.charCodeAt(0)),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const input = encodeJson({ alg: "ES256", kid: keyId }) + "." +
    encodeJson({ iss: teamId, iat: now });
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    encoder.encode(input),
  );
  jwt = {
    value: input + "." + base64Url(new Uint8Array(signature)),
    issuedAt: now,
  };
  return jwt.value;
}

export async function sendApns(
  target: ApnsTarget,
  token: string,
  type: "liveactivity" | "alert",
  payload: object,
  collapseId?: string,
  priority = type === "liveactivity" ? "5" : "10",
): Promise<"sent" | "unregistered"> {
  const host = target.environment === "development"
    ? "api.sandbox.push.apple.com"
    : "api.push.apple.com";
  const headers = new Headers({
    authorization: "bearer " + await authorization(),
    "content-type": "application/json",
    "apns-topic": type === "liveactivity"
      ? target.bundle_id + ".push-type.liveactivity"
      : target.bundle_id,
    "apns-push-type": type,
    "apns-priority": priority,
    "apns-expiration": String(Math.floor(Date.now() / 1000) + 90),
  });
  if (collapseId) headers.set("apns-collapse-id", collapseId);

  const response = await fetch("https://" + host + "/3/device/" + token, {
    client,
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.ok) {
    await response.body?.cancel();
    return "sent";
  }
  const failure = await response.json().catch(() => ({}));
  if (response.status === 410) return "unregistered";
  const reason = typeof failure.reason === "string"
    ? failure.reason
    : "unknown";
  throw new HttpError(
    502,
    "APNs rejected the request (" + reason + ").",
    "apns_rejected",
  );
}
