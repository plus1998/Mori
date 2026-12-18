import { DatabaseSync } from "node:sqlite";
import { ProviderStore } from "../../src/main/provider-store";
import { AgentOrchestrationStore } from "../../src/main/agent-orchestration-store";
import { AGENT_ROLES } from "../../src/shared/ipc";
import { testProviderCodec } from "../../test/helpers/provider-secret-codec";
const [dbPath, providerId, blocked, removable, presetId] = process.argv.slice(2);
if (!dbPath || !providerId || !blocked || !removable || !presetId) throw new Error("Missing fixture arguments");
const db = new DatabaseSync(dbPath);
try {
  const store = new ProviderStore(db, testProviderCodec);
  store.initialize();
  store.saveProvider({ id: providerId, name: "Fixture", baseUrl: "https://provider.invalid", apiCompat: "anthropic",
    defaultModel: "", enabled: true });
  store.saveCandidateModel({ id: blocked, providerId, modelId: "formal-model" });
  store.saveCandidateModel({ id: removable, providerId, modelId: "formal-but-only-old-binding" });
  store.saveRouteProfile({ id: presetId, name: "Old model preset", routes: AGENT_ROLES.map((role) => ({
    role, providerId, modelId: role === "main" ? "formal-but-only-old-binding" : "only-legacy-alias",
    ...(role === "main" ? { candidateModelId: removable } : {}),
  })) });
  const legacy = new AgentOrchestrationStore(db);
  legacy.initialize();
  legacy.saveSubagentOrchestration({ id: presetId, name: "Old role preset", source: "user", updatedAt: "",
    strategy: { kind: "autonomous", guidancePrompt: "OLD-ONLY-DISPATCH" }, agents: [] });
} finally {
  db.close();
}
