import { useTranslation } from "react-i18next";
import {
  capabilitiesForProtocol,
  normalizeModelCapabilities,
  type ModelCapability,
  type UpstreamApiCompat,
} from "../shared/api-compat";

export function CandidateCapabilities({
  protocol,
  capabilities,
  onChange,
  disabled,
}: {
  protocol: UpstreamApiCompat;
  capabilities?: readonly ModelCapability[] | undefined;
  onChange?: (next: ModelCapability[]) => void;
  disabled?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const choices = capabilitiesForProtocol(protocol);
  const enabled = capabilities ?? normalizeModelCapabilities(protocol);
  const selected = choices.filter((item) => enabled.includes(item));
  const label = (capability: ModelCapability) => {
    if (capability === "asr") {
      return protocol === "doubao_asr_realtime"
        ? t("candidateModels.realtime")
        : t("candidateModels.audioFile");
    }
    if (capability === "tts") {
      if (protocol === "doubao_tts_sse") return t("candidateModels.voiceDoubaoSSE");
      if (protocol === "doubao_tts_v3") return t("candidateModels.voiceDoubao3");
      if (protocol === "gemini_interactions") return t("candidateModels.voiceGemini");
      return t("candidateModels.voiceOpenAI");
    }
    return t("candidateModels.capability." + capability);
  };
  return (
    <fieldset className="candidate-capabilities" aria-label={t("candidateModels.capabilities")}>
      {selected.length === 0 && <span role="alert">{t("candidateModels.repair")}</span>}
      {onChange
        ? choices.map((choice) => {
            const checked = selected.includes(choice);
            return (
              <label key={choice} className="provider-endpoint-check">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled || (checked && selected.length === 1)}
                  onChange={() =>
                    onChange(checked ? selected.filter((item) => item !== choice) : [...selected, choice])
                  }
                />
                <span>{label(choice)}</span>
              </label>
            );
          })
        : selected.map((item) => <span key={item}>{label(item)}</span>)}
    </fieldset>
  );
}
