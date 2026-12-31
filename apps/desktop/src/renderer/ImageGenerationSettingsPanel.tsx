import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import "./capability-settings.css";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  IMAGE_GENERATION_APPROVAL_MODES,
  type ImageGenerationApprovalMode,
  type ImageGenerationCapability,
  type ImageGenerationLoginRoute,
  type ImageGenerationProfileSaveInput,
  type ImageGenerationProfileSnapshot,
  type ImageGenerationSettingsSnapshot,
  type ImageGenerationSource,
  imageProviderForProtocol,
  isImageGenerationLoginProvider,
} from "../shared/image-generation";
import type { MediaCandidateOption } from "../shared/media-candidates";
import { SettingsSelect } from "./components/SettingsControls";
import { SettingsPage } from "./components/SettingsPage";
import { Switch } from "./components/Switch";
import { ImageGenerationApiModels } from "./ImageGenerationApiModels";
import { ImageGenerationLoginSettings } from "./ImageGenerationLoginSettings";

interface Props {
  settings: ImageGenerationSettingsSnapshot;
  onChange: (settings: ImageGenerationSettingsSnapshot) => void;
  onError: (message: string) => void;
  onManageAccounts?: () => void;
}

function loginProfileInput(profile: ImageGenerationProfileSnapshot): ImageGenerationProfileSaveInput {
  return {
    id: profile.id,
    name: profile.name,
    provider: profile.provider,
    endpoint: profile.endpoint,
    model: profile.model,
    chatModel: profile.chatModel,
    supportsImageToImage: profile.supportsImageToImage,
  };
}

export function ImageGenerationSettingsPanel({ settings, onChange, onError, onManageAccounts }: Props) {
  const { t } = useTranslation();
  const activeProfile = settings.profiles.find((profile) => profile.id === settings.activeProfileId);
  const login = activeProfile && isImageGenerationLoginProvider(activeProfile.provider);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function saveModel(
    profile: ImageGenerationProfileSnapshot,
    capability: ImageGenerationCapability,
    option?: MediaCandidateOption,
  ) {
    if (
      isImageGenerationLoginProvider(profile.provider) ||
      (option && !option.capabilities.includes(capability))
    )
      return;
    const generationId =
      capability === "image_generation" ? option?.candidateModelId : profile.candidateModelId;
    const editId = capability === "image_edit" ? option?.candidateModelId : profile.editCandidateModelId;
    if (
      !generationId ||
      (generationId === profile.candidateModelId && editId === profile.editCandidateModelId)
    )
      return;
    void run(async () => {
      if (!window.eco) throw new Error(t("settings.imageGeneration.desktopOnly"));
      await window.eco.saveImageGenerationProfile({
        // This is the existing ownership record used by migration and snapshots, not a user-managed provider.
        id: profile.id,
        name: profile.name,
        provider:
          capability === "image_generation" && option
            ? imageProviderForProtocol(option.apiCompat)
            : profile.provider,
        endpoint: "",
        model: "",
        candidateModelId: generationId,
        expectedUpdatedAt: profile.updatedAt,
        ...(editId ? { editCandidateModelId: editId } : {}),
      });
      onChange(await window.eco.getImageGenerationSettings());
    });
  }

  function unlinkGeneration(profile: ImageGenerationProfileSnapshot) {
    if (
      isImageGenerationLoginProvider(profile.provider) ||
      (!profile.candidateModelId && !profile.editCandidateModelId)
    )
      return;
    void run(async () => {
      if (!window.eco) throw new Error(t("settings.imageGeneration.desktopOnly"));
      await window.eco.saveImageGenerationProfile({
        id: profile.id,
        name: profile.name,
        provider: profile.provider,
        endpoint: "",
        model: "",
        ...(profile.candidateModelId ? { candidateModelId: profile.candidateModelId } : {}),
        expectedUpdatedAt: profile.updatedAt,
        disconnect: true,
      });
      onChange(await window.eco.getImageGenerationSettings());
    });
  }

  function modelEditor(profile: ImageGenerationProfileSnapshot | undefined) {
    return (
      <ImageGenerationApiModels
        key={profile?.id ?? "none"}
        profile={profile}
        busy={busy}
        generationEnabled={settings.enabled}
        onSelect={(capability, option) => profile && saveModel(profile, capability, option)}
        onClearEdit={() => profile && saveModel(profile, "image_edit")}
        onUnlinkGeneration={() => profile && unlinkGeneration(profile)}
      />
    );
  }

  return (
    <SettingsPage
      className="image-generation-settings capability-settings-page"
      title={t("settings.imageGeneration.title")}
      description={t("settings.imageGeneration.pageDesc")}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("settings.imageGeneration.masterTitle")}
          description={t("settings.imageGeneration.masterHint")}
          control={(controlProps) => (
            <Switch
              {...controlProps}
              checked={settings.enabled}
              disabled={
                busy ||
                (!settings.enabled &&
                  !login &&
                  (!activeProfile?.candidateModelId ||
                    !activeProfile?.hasApiKey ||
                    activeProfile.candidateUnavailable))
              }
              onCheckedChange={(checked) =>
                void run(async () => {
                  if (!window.eco) throw new Error(t("settings.imageGeneration.desktopOnly"));
                  onChange(await window.eco.saveImageGenerationEnabled(checked));
                })
              }
            />
          )}
        />
        <SettingsRow
          label={t("settings.imageGeneration.approvalMode")}
          description={t("settings.imageGeneration.approvalModeHint")}
          stackControlOnNarrow
          control={(controlProps) => (
            <label className="browser-settings-select">
              <span className="sr-only">{t("settings.imageGeneration.approvalMode")}</span>
              <SettingsSelect
                {...controlProps}
                variant="inline"
                value={settings.approvalMode}
                disabled={busy}
                onChange={(event) => {
                  const approvalMode = event.target.value as ImageGenerationApprovalMode;
                  void run(async () => {
                    if (!window.eco) throw new Error(t("settings.imageGeneration.desktopOnly"));
                    onChange(await window.eco.saveImageGenerationSettings({ approvalMode }));
                  });
                }}
              >
                {IMAGE_GENERATION_APPROVAL_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(`settings.imageGeneration.approvalMode.${mode}`)}
                  </option>
                ))}
              </SettingsSelect>
            </label>
          )}
        />
      </SettingsGroup>

      <SettingsGroup>
        <SettingsRow
          label={t("settings.imageGeneration.source")}
          control={(controlProps) => (
            <SettingsSelect
              {...controlProps}
              variant="inline"
              value={login ? "chatgpt_login" : "api"}
              disabled={busy}
              onChange={(event) => {
                const source = event.target.value as ImageGenerationSource;
                void run(async () => {
                  if (!window.eco) throw new Error(t("settings.imageGeneration.desktopOnly"));
                  onChange(await window.eco.selectImageGenerationSource({ source }));
                });
              }}
            >
              <option value="api">API</option>
              <option value="chatgpt_login">{t("settings.imageGeneration.providerCodexShort")}</option>
            </SettingsSelect>
          )}
        />
      </SettingsGroup>

      {login ? (
        <ImageGenerationLoginSettings
          profile={activeProfile}
          busy={busy}
          onRouteChange={(route: ImageGenerationLoginRoute) =>
            void run(async () => {
              if (!window.eco) throw new Error(t("settings.imageGeneration.desktopOnly"));
              onChange(await window.eco.selectImageGenerationSource({ source: "chatgpt_login", route }));
            })
          }
          onChatModelChange={(chatModel) =>
            void run(async () => {
              if (!window.eco) throw new Error(t("settings.imageGeneration.desktopOnly"));
              await window.eco.saveImageGenerationProfile({
                ...loginProfileInput(activeProfile),
                chatModel,
              });
              onChange(await window.eco.getImageGenerationSettings());
            })
          }
          onImageModelChange={(model) =>
            void run(async () => {
              if (!window.eco) throw new Error(t("settings.imageGeneration.desktopOnly"));
              await window.eco.saveImageGenerationProfile({
                ...loginProfileInput(activeProfile),
                model,
              });
              onChange(await window.eco.getImageGenerationSettings());
            })
          }
          onImageEditingChange={(checked) =>
            void run(async () => {
              if (!window.eco) throw new Error(t("settings.imageGeneration.desktopOnly"));
              await window.eco.saveImageGenerationProfile({
                ...loginProfileInput(activeProfile),
                supportsImageToImage: checked,
              });
              onChange(await window.eco.getImageGenerationSettings());
            })
          }
          onPoolChange={() =>
            void run(async () => {
              if (!window.eco) throw new Error(t("settings.imageGeneration.desktopOnly"));
              onChange(await window.eco.getImageGenerationSettings());
            })
          }
          onError={onError}
          {...(onManageAccounts ? { onManageAccounts } : {})}
        />
      ) : (
        modelEditor(activeProfile)
      )}
    </SettingsPage>
  );
}
