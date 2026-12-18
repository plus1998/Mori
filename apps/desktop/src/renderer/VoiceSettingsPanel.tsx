import { AudioLines, BookOpenText, Mic } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AsrSettingsPanel, type AsrSettingsPanelProps } from "./AsrSettingsPanel";
import { SettingsPage } from "./components/SettingsPage";
import {
  OnlineReadAloudSettings,
  SpeechGenerationSettings,
  type SpeechGenerationSettingsProps,
} from "./TtsSettingsPanel";
import { VOICE_SETTINGS_TABS, type VoiceSettingsTab } from "./voice-settings-navigation";
import "./tts-settings.css";

interface Props {
  tab: VoiceSettingsTab;
  onTabChange: (tab: VoiceSettingsTab) => void;
  inputSettings: AsrSettingsPanelProps;
  generationSettings: SpeechGenerationSettingsProps;
}

const icons = { input: Mic, generation: AudioLines, readAloud: BookOpenText };

export function VoiceSettingsPanel({ tab, onTabChange, inputSettings, generationSettings }: Props) {
  const { t } = useTranslation();
  const id = useId();
  const buttons = useRef<Partial<Record<VoiceSettingsTab, HTMLButtonElement | null>>>({});
  const [visited, setVisited] = useState<ReadonlySet<VoiceSettingsTab>>(() => new Set([tab]));

  // Keep a visited tab's unsaved edits in memory; do not load untouched tabs or submit anything.
  useEffect(() => {
    setVisited((current) => (current.has(tab) ? current : new Set([...current, tab])));
  }, [tab]);

  function selectTab(next: VoiceSettingsTab) {
    if (next === tab) return;
    onTabChange(next);
    // All three tabs share the settings scroller; their content should begin at the top.
    buttons.current[next]?.closest(".settings-main")?.scrollTo({ top: 0, behavior: "instant" });
  }

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const length = VOICE_SETTINGS_TABS.length;
    let target: number;
    switch (event.key) {
      case "ArrowLeft":
        target = (index - 1 + length) % length;
        break;
      case "ArrowRight":
        target = (index + 1) % length;
        break;
      case "Home":
        target = 0;
        break;
      case "End":
        target = length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = VOICE_SETTINGS_TABS[target]?.id;
    if (!next) return;
    selectTab(next);
    buttons.current[next]?.focus({ preventScroll: true });
  }

  return (
    <SettingsPage
      className="tts-settings-page voice-settings-page capability-settings-page"
      title={t("settings.tts.settingsTitle")}
    >
      <div className="tts-settings-navigation">
        <div
          className="models-settings-tabs tts-settings-tabs"
          role="tablist"
          aria-label={t("settings.tts.settingsTitle")}
        >
          {VOICE_SETTINGS_TABS.map(({ id: key, label }, index) => {
            const Icon = icons[key];
            return (
              <button
                key={key}
                ref={(node) => {
                  buttons.current[key] = node;
                }}
                id={id + "-tab-" + key}
                type="button"
                role="tab"
                className={"models-settings-tab" + (tab === key ? " active" : "")}
                tabIndex={tab === key ? 0 : -1}
                aria-selected={tab === key}
                aria-controls={id + "-panel-" + key}
                onClick={() => selectTab(key)}
                onKeyDown={(event) => handleTabKey(event, index)}
              >
                <Icon size={15} aria-hidden />
                <span>{t(label)}</span>
              </button>
            );
          })}
        </div>
      </div>
      {VOICE_SETTINGS_TABS.map(({ id: key }) => {
        const active = tab === key;
        return (
          <div
            key={key}
            id={id + "-panel-" + key}
            role="tabpanel"
            aria-labelledby={id + "-tab-" + key}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: Each panel starts with help text.
            tabIndex={0}
            hidden={!active}
          >
            {active || visited.has(key) ? (
              key === "input" ? (
                <AsrSettingsPanel {...inputSettings} embedded active={active} />
              ) : key === "generation" ? (
                <SpeechGenerationSettings {...generationSettings} active={active} />
              ) : (
                <OnlineReadAloudSettings active={active} />
              )
            ) : null}
          </div>
        );
      })}
    </SettingsPage>
  );
}
