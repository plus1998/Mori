import { expect, test } from "bun:test";
import { generateVaultKey, wrapVaultKeyWithPassword } from "@eco/shared";
import { SupabaseCenterDesktopClient } from "../src/main/supabase-center-client";

async function verificationFixture(existing: "same" | "different" | "none", wrongOwner = false) {
  const password = "synthetic-only-example";
  const key = await generateVaultKey();
  const wrapped = await wrapVaultKeyWithPassword(key, password);
  let vaultKey = existing === "same" ? key : existing === "different" ? await generateVaultKey() : "";
  let cloudReads = 0;
  let localWrites = 0;
  const context = {
    store: {
      getSettingsWithSecrets: () => ({ vaultKey }),
      saveVaultKey: (replacement: string) => { vaultKey = replacement; localWrites++; },
    },
    requireClient() {
      return {
        from(table: string) {
          if (table !== "user_vault_wraps") throw new Error("Unexpected request");
          return { select: () => ({ eq: () => ({ maybeSingle: async () => {
            cloudReads++;
            return { data: { ...wrapped, user_id: wrongOwner ? "different-owner" : "fixture-owner" }, error: null };
          } }) }) };
        },
      };
    },
    ensureAccessToken() {},
    async requireUserId() { return "fixture-owner"; },
    getVaultStatus() { return { hasVaultKey: Boolean(vaultKey), state: "error" as const }; },
    buildVaultStatusAfterSync() { return { hasVaultKey: Boolean(vaultKey), state: "ready" as const }; },
    setVaultStatus() {},
  };
  return { password, invoke: (value: string) => SupabaseCenterDesktopClient.prototype.unlockVaultWithPassword.call(
    context as unknown as SupabaseCenterDesktopClient, value),
    counts: () => ({ cloudReads, localWrites }) };
}

test("an existing key is checked against this account's real wrapped key without any writes", async () => {
  const same = await verificationFixture("same");
  expect(await same.invoke(same.password)).toMatchObject({
    hasVaultKey: true, verifiedExistingKey: true, vaultStatus: { state: "error" },
  });
  expect(same.counts()).toEqual({ cloudReads: 1, localWrites: 0 });
  await expect(same.invoke("an-incorrect-example")).rejects.toMatchObject({ code: "vault_password_unlock_failed" });
  expect(same.counts()).toEqual({ cloudReads: 2, localWrites: 0 });
  const different = await verificationFixture("different");
  await expect(different.invoke(different.password)).rejects.toMatchObject({ code: "vault_local_account_key_mismatch" });
  expect(different.counts()).toEqual({ cloudReads: 1, localWrites: 0 });
});

test("first-time compatible unlock remains available and a different owner is rejected before saving", async () => {
  const fresh = await verificationFixture("none");
  expect(await fresh.invoke(fresh.password)).toMatchObject({ hasVaultKey: true });
  expect(fresh.counts()).toEqual({ cloudReads: 1, localWrites: 1 });
  const wrong = await verificationFixture("none", true);
  await expect(wrong.invoke(wrong.password)).rejects.toMatchObject({ code: "vault_wrap_owner_mismatch" });
  expect(wrong.counts()).toEqual({ cloudReads: 1, localWrites: 0 });
});
