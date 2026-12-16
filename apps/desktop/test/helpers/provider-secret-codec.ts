import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createProviderSecretCodec } from "../../src/main/provider-store";

/** Ephemeral per-test-process key, independent of the user's keychain and data directory. */
export function createTestProviderSecretCodec() {
  const key = randomBytes(32);
  return createProviderSecretCodec({
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString(value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]);
    },
    decryptString(value) {
      const decipher = createDecipheriv("aes-256-gcm", key, value.subarray(0, 12));
      decipher.setAuthTag(value.subarray(12, 28));
      return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString("utf8");
    },
  });
}

export const testProviderCodec = createTestProviderSecretCodec();
