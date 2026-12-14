export function formatShareSize(bytes: number) {
  const unit = Math.min(4, Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)));
  const suffix = ["B", "KiB", "MiB", "GiB", "TiB"][unit];
  return `${(bytes / 1024 ** unit).toFixed(unit ? 1 : 0)} ${suffix}`;
}

export function generateSharePassword(): string {
  // Accept six complete sets of 0000–9999 so every code is equally likely.
  const buffer = new Uint16Array(1);
  let value: number;
  do {
    value = crypto.getRandomValues(buffer)[0]!;
  } while (value >= 60_000);
  return String(value % 10_000).padStart(4, "0");
}

export type ShareChannel = "lan" | "tailscale" | "supabase";
export type ShareSource = { path: string; root?: string; name: string; size: number; identity: string };
export type ShareNetwork = { channel: Exclude<ShareChannel, "supabase">; host: string; label: string };
export type ShareInput = {
  source: ShareSource;
  channel: ShareChannel;
  host: string;
  seconds: number;
  password: string;
  restore?: boolean;
};
export type ShareItem = {
  id: string;
  name: string;
  size: number;
  channel: ShareChannel;
  expires: number;
  protected: boolean;
  url: string;
  state: "active" | "paused" | "expired" | "stopped" | "uploading" | "failed";
  detail?: string;
  bytes?: number;
  threadId?: string;
};
export type ShareSnapshot = { items: ShareItem[]; error?: string };
export type FileShareRequest =
  | { action: "secret"; id: string }
  | { action: "pick" }
  | { action: "inspect"; path: string; root?: string }
  | { action: "networks" }
  | { action: "list" }
  | { action: "stop"; id: string }
  | { action: "create"; input: ShareInput };
export type ShareNetworks = { addresses: ShareNetwork[]; tailError?: string };
export type FileShareResponse<T extends FileShareRequest> = T["action"] extends "secret"
  ? string
  : T["action"] extends "list"
    ? ShareSnapshot
    : T["action"] extends "networks"
      ? ShareNetworks
      : T["action"] extends "pick"
        ? ShareSource | undefined
        : T["action"] extends "inspect"
          ? ShareSource
          : T["action"] extends "create"
            ? ShareItem
            : void;
