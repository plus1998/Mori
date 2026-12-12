import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID, X509Certificate } from "node:crypto";
import type { SafeStorage } from "electron";

export interface DirectSettings {
  enabled: boolean;
  manualAddress?: string;
  port: number;
  cert: string;
  key: string;
  devices: { id: string; name: string; pairedAt: number; hash: string; phone?: string }[];
}

export interface DirectStore {
  load(): DirectSettings | undefined;
  save(settings: DirectSettings): void;
}

export function createDirectStore(file: string, storage: Pick<SafeStorage,
  "isEncryptionAvailable" | "encryptString" | "decryptString" | "getSelectedStorageBackend">): DirectStore {
  function checkStorage() {
    if (!storage.isEncryptionAvailable() ||
        (process.platform === "linux" && storage.getSelectedStorageBackend() === "basic_text")) {
      throw new Error("Tailscale pairing requires an unlocked system keyring.");
    }
  }
  return {
    load() {
      if (!existsSync(file)) return;
      checkStorage();
      const value: DirectSettings = JSON.parse(storage.decryptString(readFileSync(file)));
      if (!Number.isInteger(value.port) || value.port < 1 || value.port > 65535 ||
          typeof value.enabled !== "boolean" || !Array.isArray(value.devices) || !value.key ||
          (value.manualAddress !== undefined && typeof value.manualAddress !== "string") ||
          value.devices.some(d => !d.id || !d.name || (d.phone !== undefined && !/^[a-f0-9]{64}$/.test(d.phone)) || !/^[a-f0-9]{64}$/.test(d.hash))) {
        throw new Error("Invalid Tailscale pairing data.");
      }
      new X509Certificate(value.cert);
      return value;
    },
    save(settings) {
      checkStorage();
      const temp = file + "." + randomUUID();
      writeFileSync(temp, storage.encryptString(JSON.stringify(settings)), { mode: 0o600, flag: "wx" });
      renameSync(temp, file);
    },
  };
}
