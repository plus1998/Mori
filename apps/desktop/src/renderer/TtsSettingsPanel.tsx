import { AudioLines, BookOpenText } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TtsProfileSnapshot, TtsSettingsSnapshot } from "../shared/tts";
import { SettingsButton } from "./components/SettingsControls";
import { SettingsPage } from "./components/SettingsPage";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";
import { MediaBindingUnlink } from "./MediaBindingUnlink";
import { MediaCandidateSelect } from "./MediaCandidateSelect";
import { OnlineReadAloudConfiguration } from "./ReadAloud";
import "./capability-settings.css";
import "./tts-settings.css";

export type TtsSettingsTab = "generation" | "readAloud";

interface Props {
  settings: TtsSettingsSnapshot;
  tab: TtsSettingsTab;
  onTabChange: (tab: TtsSettingsTab) => void;
  onChange: (settings: TtsSettingsSnapshot) => void;
}

const TABS = [
  { id: "generation", label: "settings.tts.title", icon: AudioLines },
  { id: "readAloud", label: "readAloud.online", icon: BookOpenText },
] as const;

export function TtsSettingsPanel({ settings, tab, onTabChange, onChange }: Props) {
  const { t } = useTranslation();
  const id = useId();
  const buttons = useRef<Partial<Record<TtsSettingsTab, HTMLButtonElement | null>>>({});

  function selectTab(next: TtsSettingsTab) {
    if (next === tab) return;
    onTabChange(next);
    // Both tabs share the settings scroller, so a long reader form must not open generation mid-page.
    buttons.current[next]?.closest(".settings-main")?.scrollTo({ top: 0, behavior: "instant" });
  }

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let target: number;
    switch (event.key) {
      case "ArrowLeft":
        target = (index - 1 + TABS.length) % TABS.length;
        break;
      case "ArrowRight":
        target = (index + 1) % TABS.length;
        break;
      case "Home":
        target = 0;
        break;
      case "End":
        target = TABS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = TABS[target]?.id;
    if (!next) return;
    selectTab(next);
    buttons.current[next]?.focus({ preventScroll: true });
  }

  return (
    <SettingsPage
      className="tts-settings-page capability-settings-page"
      title={t("settings.tts.settingsTitle")}
    >
      <div className="tts-settings-navigation">
        <div
          className="models-settings-tabs tts-settings-tabs"
          role="tablist"
          aria-label={t("settings.tts.settingsTitle")}
        >
          {TABS.map(({ id: key, label, icon: Icon }, index) => (
            <button
              key={key}
              ref={(node) => {
                buttons.current[key] = node;
              }}
              id={`${id}-tab-${key}`}
              type="button"
              role="tab"
              className={`models-settings-tab${tab === key ? " active" : ""}`}
              tabIndex={tab === key ? 0 : -1}
              aria-selected={tab === key}
              aria-controls={`${id}-panel-${key}`}
              onClick={() => selectTab(key)}
              onKeyDown={(event) => handleTabKey(event, index)}
            >
              <Icon size={15} aria-hidden />
              <span>{t(label)}</span>
            </button>
          ))}
        </div>
      </div>

      <div
        id={`${id}-panel-generation`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-generation`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: The tab panel begins with help text before any focusable controls.
        tabIndex={0}
        hidden={tab !== "generation"}
      >
        <SpeechGenerationSettings settings={settings} onChange={onChange} active={tab === "generation"} />
      </div>
      <div
        id={`${id}-panel-readAloud`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-readAloud`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: The tab panel begins with help text before any focusable controls.
        tabIndex={0}
        hidden={tab !== "readAloud"}
      >
        <OnlineReadAloudSettings active={tab === "readAloud"} />
      </div>
    </SettingsPage>
  );
}

export interface SpeechGenerationSettingsProps extends Pick<Props, "settings" | "onChange"> {
  active?: boolean;
}

export function OnlineReadAloudSettings({ active }: { active: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="tts-settings-intro">{t("readAloud.onlineHint")}</p>
      <OnlineReadAloudConfiguration inSettings active={active} />
    </>
  );
}

export function SpeechGenerationSettings({
  settings,
  onChange,
  active: panelActive = true,
}: SpeechGenerationSettingsProps) {
  const { t } = useTranslation();
  const active = settings.profiles.find((profile) => profile.id === settings.activeProfileId);
  const [draft, setDraft] = useState<{ profileId: string; candidateModelId: string }>();
  const choice = draft?.profileId === active?.id ? draft?.candidateModelId : undefined;
  const modelDraft = Boolean(choice && choice !== active?.candidateModelId);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");

  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setIssue("");
    try {
      await action();
      window.dispatchEvent(new Event("mori:tts-profiles-changed"));
    } catch (error) {
      setIssue(error instanceof Error ? error.message : String(error));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function saveModel(profile: TtsProfileSnapshot, candidateModelId: string | undefined, disconnect = false) {
    if (!candidateModelId) return;
    void run(async () => {
      if (!window.eco) throw new Error(t("settings.tts.desktopOnly"));
      await window.eco.saveTtsProfile({
        id: profile.id,
        name: profile.name,
        candidateModelId,
        ...(disconnect ? { disconnect: true } : {}),
      });
      onChange(await window.eco.getTtsSettings());
      if (profile.id === active?.id) setDraft(undefined);
    });
  }

  return (
    <>
      <p className="tts-settings-intro">{t("settings.tts.generationIntro")}</p>
      <SettingsGroup>
        <SettingsRow
          label={t("settings.tts.masterTitle")}
          description={t("settings.tts.masterHint")}
          control={(controlProps) => (
            <Switch
              {...controlProps}
              checked={settings.enabled}
              disabled={busy || (!settings.enabled && (modelDraft || !active?.hasApiKey))}
              onCheckedChange={(checked) =>
                void run(async () => {
                  if (!window.eco) throw new Error(t("settings.tts.desktopOnly"));
                  onChange(await window.eco.saveTtsEnabled(checked));
                })
              }
            />
          )}
        />
        {active ? (
          <SettingsRow
            className="tts-settings-model-row"
            label={t("settings.tts.generationModel")}
            description={active.migrationPending ? t("settings.tts.migrationPending") : undefined}
            stackControlOnNarrow
            control={(controlProps) => (
              <>
                <MediaCandidateSelect
                  {...controlProps}
                  capability="tts"
                  active={panelActive}
                  value={choice ?? active.candidateModelId ?? ""}
                  disabled={busy}
                  inlineStatus={{
                    valueIsDraft: modelDraft,
                    savedModelName: !modelDraft ? active.model : undefined,
                    savedUnavailable:
                      !modelDraft && Boolean(active.unavailableReason && active.candidateModelId),
                  }}
                  onChange={({ candidateModelId }) => {
                    setIssue("");
                    setDraft(
                      candidateModelId === active.candidateModelId
                        ? undefined
                        : { profileId: active.id, candidateModelId },
                    );
                  }}
                />
                {modelDraft ? (
                  <div className="tts-settings-model-actions">
                    <SettingsButton
                      disabled={busy}
                      onClick={() => {
                        setDraft(undefined);
                        setIssue("");
                      }}
                    >
                      {t("common.cancel")}
                    </SettingsButton>
                    <SettingsButton
                      variant="primary"
                      disabled={busy}
                      onClick={() => saveModel(active, choice)}
                    >
                      {t(busy ? "settings.tts.saving" : "common.save")}
                    </SettingsButton>
                  </div>
                ) : active.candidateModelId && !settings.enabled ? (
                  <div className="tts-settings-model-actions">
                    <MediaBindingUnlink
                      key={active.candidateModelId}
                      description={t("settings.tts.disconnectConfirm")}
                      busy={busy}
                      onConfirm={() => saveModel(active, active.candidateModelId, true)}
                    />
                  </div>
                ) : null}
              </>
            )}
          />
        ) : (
          <SettingsRow
            label={t("settings.tts.generationModel")}
            description={<span role="status">{t("settings.tts.loadingSettings")}</span>}
            control={() => null}
          />
        )}
      </SettingsGroup>
      {active && !settings.apiKeyEncryptionAvailable ? (
        <p className="browser-settings-error">{t("settings.tts.encryptionUnavailable")}</p>
      ) : null}
      {issue ? (
        <p className="browser-settings-error" role="alert">
          {issue}
        </p>
      ) : null}
    </>
  );
}
