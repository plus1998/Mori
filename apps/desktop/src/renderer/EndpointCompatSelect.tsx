import { useTranslation } from "react-i18next";
import { API_COMPAT_THEME, type UpstreamApiCompat } from "../shared/api-compat";
import { candidateEndpoints, endpointGroup } from "../shared/provider-endpoints";
import { endpointGroups } from "./candidate-model-controls";
import { CustomSelect } from "./components/CustomSelect";

export function protocolIcon(value: UpstreamApiCompat): string {
  if (value.startsWith("doubao_")) return "./provider-icons/doubao.png";
  if (value.startsWith("gemini_")) return "./agent-icons/gemini.png";
  if (value === "system_one") return "./provider-icons/system-one.png";
  if (value === "anthropic") return "./provider-icons/claude.ico";
  return "./provider-icons/openai.svg";
}

// The shared registry owns the protocol list and its grouping.
export const allProtocolOptions = candidateEndpoints({ baseUrl: "" }, "")
  .filter((item) => item.id.startsWith("protocol:"));

export interface EndpointCompatOption {
  apiCompat: UpstreamApiCompat;
  requestPath: string;
  version?: string;
}

interface EndpointCompatSelectProps {
  options: readonly EndpointCompatOption[];
  activeApiCompat: UpstreamApiCompat;
  onChange: (apiCompat: UpstreamApiCompat) => void;
  disabled?: boolean;
}

export function EndpointCompatSelect({
  options,
  activeApiCompat,
  onChange,
  disabled,
}: EndpointCompatSelectProps) {
  const { t } = useTranslation();
  if (options.length > 4) {
    return (
      <CustomSelect
        className="mcp-field-input provider-protocol-select"
        aria-label={t("candidateModels.protocol")}
        value={activeApiCompat}
        disabled={disabled}
        placement="auto"
        menuMinWidth={260}
        onValueChange={(id) => {
          const option = options.find((item) => item.apiCompat === id);
          if (option) onChange(option.apiCompat);
        }}
      >
        {endpointGroups.map((group) => (
          <optgroup key={group} label={t("candidateModels.group." + group)}>
            {options.filter((item) => endpointGroup(item.apiCompat) === group).map(({ apiCompat }) => (
              <option key={apiCompat} value={apiCompat}>{API_COMPAT_THEME[apiCompat].label}</option>
            ))}
          </optgroup>
        ))}
      </CustomSelect>
    );
  }
  return (
    <div
      className="endpoint-compat-select"
      role="tablist"
      aria-label={t("candidateModels.protocol")}
    >
      {options.map((option) => {
        const isActive = option.apiCompat === activeApiCompat;
        const label = API_COMPAT_THEME[option.apiCompat]?.label ?? option.apiCompat;
        return (
          <button
            key={option.apiCompat}
            type="button"
            role="tab"
            className={`endpoint-compat-tab${isActive ? " is-active" : ""}`}
            aria-selected={isActive}
            disabled={disabled}
            onClick={() => onChange(option.apiCompat)}
          >
            <img
              className="endpoint-compat-tab-icon"
              src={protocolIcon(option.apiCompat)}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
            />
            <span className="endpoint-compat-tab-label">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
