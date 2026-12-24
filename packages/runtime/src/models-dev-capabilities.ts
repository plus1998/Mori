import {
  lookupModelCostInCatalog,
  lookupModelInCatalog,
  type ModelsDevCatalog,
  type ModelsDevModelEntry,
  type ModelsDevProviderEntry,
} from "./models-dev-pricing";

export interface ModelCapabilities {
  supportsImageInput: boolean;
  supportsReasoning: boolean;
  capabilitiesResolved: boolean;
  displayName?: string;
}

export interface ModelCapabilitiesLookup {
  providerKey: string;
  modelId: string;
  capabilities: ModelCapabilities;
}

export function extractCapabilitiesFromModelEntry(entry: ModelsDevModelEntry): ModelCapabilities {
  const inputModalities = entry.modalities?.input ?? [];
  return {
    supportsImageInput: inputModalities.includes("image"),
    supportsReasoning: entry.reasoning === true,
    capabilitiesResolved: true,
    ...(entry.name && { displayName: entry.name }),
  };
}

export function lookupModelCapabilitiesInCatalog(
  catalog: ModelsDevCatalog,
  providerHint: string | null,
  modelId: string,
): ModelCapabilitiesLookup | null {
  const pricing = lookupModelCostInCatalog(catalog, providerHint, modelId);
  if (pricing) {
    const provider = catalog[pricing.providerKey];
    const entry = provider ? findModelEntry(provider, pricing.modelId) : undefined;
    if (entry) {
      return {
        providerKey: pricing.providerKey,
        modelId: pricing.modelId,
        capabilities: extractCapabilitiesFromModelEntry(entry),
      };
    }
  }

  const fallback = lookupModelInCatalog(catalog, providerHint, modelId, capabilitiesFromEntry);
  return fallback ? { providerKey: fallback.providerKey, ...fallback.value } : null;
}

function capabilitiesFromEntry(entry: ModelsDevModelEntry): Omit<ModelCapabilitiesLookup, "providerKey"> {
  return {
    modelId: entry.id,
    capabilities: extractCapabilitiesFromModelEntry(entry),
  };
}

function findModelEntry(provider: ModelsDevProviderEntry, modelId: string): ModelsDevModelEntry | undefined {
  const exact = provider.models[modelId];
  if (exact) {
    return exact;
  }
  const lower = modelId.toLowerCase();
  for (const entry of Object.values(provider.models)) {
    if (entry.id.toLowerCase() === lower) {
      return entry;
    }
  }
  return undefined;
}

/** Unresolved capabilities for models not found in catalog. */
export function unresolvedModelCapabilities(): ModelCapabilities {
  return {
    supportsImageInput: false,
    supportsReasoning: false,
    capabilitiesResolved: false,
  };
}
