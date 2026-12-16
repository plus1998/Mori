import { useTranslation } from "react-i18next";
import { isMediaApiCompat } from "../shared/api-compat";
import type { CandidateModelView, ProviderEndpoint } from "../shared/ipc";
import { endpointAddress, patchEndpoint, protocolDefaults, safeOrigin } from "./candidate-model-controls";
import { allProtocolOptions, EndpointCompatSelect } from "./EndpointCompatSelect";

export function ProviderEndpointEditor({
  endpoints,
  candidates,
  baseUrl,
  disabled,
  onChange,
}: {
  endpoints: readonly ProviderEndpoint[];
  candidates: readonly CandidateModelView[];
  baseUrl: string;
  disabled: boolean;
  onChange: (endpoints: ProviderEndpoint[]) => void;
}) {
  const { t } = useTranslation();
  const update = (id: string, patch: Partial<ProviderEndpoint>) =>
    onChange(endpoints.map((endpoint) => (endpoint.id === id ? patchEndpoint(endpoint, patch) : endpoint)));
  const sourceOrigin = safeOrigin(baseUrl);
  return (
    <div className="provider-form-section">
      <p className="mcp-field-hint">{t("candidateModels.additionalEndpointsHint")}</p>
      {endpoints.map((endpoint) => {
        const target = endpoint.baseUrl?.trim() || baseUrl;
        const targetOrigin = safeOrigin(target);
        const address = endpointAddress({ ...endpoint, baseUrl: target });
        const requiresApproval = sourceOrigin && targetOrigin && targetOrigin !== sourceOrigin;
        const models = candidates.filter((item) => item.endpointId === endpoint.id)
          .map((item) => item.displayName || item.modelId);
        const noVersion = endpoint.apiCompat.startsWith("doubao_");
        const canSkipVersion = isMediaApiCompat(endpoint.apiCompat) || endpoint.apiCompat === "openai_embeddings";
        return (
          <section className="provider-form-section provider-endpoint-card" key={endpoint.id}>
            <label className="mcp-field">
              <span className="mcp-field-label">{t("settings.models.provider.name")}</span>
              <input
                className="mcp-field-input"
                value={endpoint.name}
                disabled={disabled}
                onChange={(event) => update(endpoint.id, { name: event.target.value })}
              />
            </label>
            <div className="mcp-field">
              <span className="mcp-field-label">{t("candidateModels.protocol")}</span>
              <EndpointCompatSelect
                options={allProtocolOptions}
                activeApiCompat={endpoint.apiCompat}
                disabled={disabled}
                onChange={(apiCompat) => update(endpoint.id, protocolDefaults(apiCompat, endpoint.version))}
              />
            </div>
            <label className="mcp-field">
              <span className="mcp-field-label">{t("candidateModels.requestPath")}</span>
              <input
                className="mcp-field-input"
                value={endpoint.requestPath}
                disabled={disabled}
                placeholder="/"
                onChange={(event) => update(endpoint.id, { requestPath: event.target.value })}
              />
            </label>
            {canSkipVersion && <label className="provider-endpoint-check">
              <input
                type="checkbox"
                checked={!noVersion && endpoint.versionPolicy !== "none"}
                disabled={disabled || noVersion}
                onChange={(event) => update(endpoint.id, { versionPolicy: event.target.checked ? "append" : "none" })}
              />
              <span>{t("candidateModels.appendVersion")}</span>
            </label>}
            {!noVersion && (!canSkipVersion || endpoint.versionPolicy !== "none") && <label className="mcp-field">
              <span className="mcp-field-label">{t("candidateModels.apiVersion")}</span>
              <input
                className="mcp-field-input"
                value={endpoint.version}
                disabled={disabled}
                placeholder="v1"
                onChange={(event) => update(endpoint.id, { version: event.target.value })}
              />
            </label>}
            <label className="mcp-field">
              <span className="mcp-field-label">{t("candidateModels.endpointAddressOverride")}</span>
              <input
                className="mcp-field-input"
                value={endpoint.baseUrl ?? ""}
                disabled={disabled}
                placeholder={baseUrl}
                onChange={(event) => update(endpoint.id, { baseUrl: event.target.value })}
              />
            </label>
            {address ? (
              <span className="mcp-field-hint provider-endpoint-address">{address}</span>
            ) : (
              <span className="provider-form-error" role="alert">{t("candidateModels.invalidAddress")}</span>
            )}
            {requiresApproval && address && (
              <label className="provider-endpoint-check provider-endpoint-consent">
                <input
                  type="checkbox"
                  checked={endpoint.credentialOrigin === targetOrigin}
                  disabled={disabled}
                  onChange={(event) => {
                    const { checked } = event.currentTarget;
                    onChange(endpoints.map((item) => {
                      if (item.id !== endpoint.id) return item;
                      const next = { ...item };
                      if (checked) next.credentialOrigin = targetOrigin;
                      else delete next.credentialOrigin;
                      return next;
                    }));
                  }}
                />
                <span>{t("candidateModels.authorizeOrigin", { origin: targetOrigin })}</span>
              </label>
            )}
            {models.length > 0 && (
              <span className="mcp-field-hint">
                {t("candidateModels.endpointInUse", { models: models.join(t("settings.models.providerDeleteReferenceSeparator")) })}
              </span>
            )}
            <button
              type="button"
              className="mcp-uninstall-button"
              disabled={disabled || models.length > 0}
              onClick={() => onChange(endpoints.filter((entry) => entry.id !== endpoint.id))}
            >
              {t("common.delete")}
            </button>
          </section>
        );
      })}
      <button
        type="button"
        className="mcp-save-button"
        disabled={disabled}
        onClick={() =>
          onChange([
            ...endpoints,
            {
              id: `endpoint-${crypto.randomUUID()}`,
              name: t("candidateModels.newEndpoint"),
              apiCompat: "openai_responses",
              requestPath: "",
              version: "v1",
              versionPolicy: "append",
            },
          ])
        }
      >
        {t("candidateModels.addEndpoint")}
      </button>
    </div>
  );
}
