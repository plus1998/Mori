import { ArrowUpRight, Link2, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ImageGenerationCapability, ImageGenerationProfileSnapshot } from "../shared/image-generation";
import type { MediaCandidateOption } from "../shared/media-candidates";
import { MediaBindingUnlink } from "./MediaBindingUnlink";
import { SettingsButton, SettingsSelect } from "./components/SettingsControls";
import { SettingsSection } from "./components/SettingsPage";
import "./image-generation-api-models.css";

type Catalog = { choices: MediaCandidateOption[]; failed?: boolean } | undefined;

function useImageCatalog(capability: ImageGenerationCapability): Catalog {
  const [catalog, setCatalog] = useState<Catalog>();
  useEffect(() => {
    let revision = 0;
    const refresh = () => {
      const request = ++revision;
      const pending = window.eco?.listMediaCandidates?.(capability) ?? Promise.resolve([]);
      void pending.then(
        (choices) => {
          if (request === revision) setCatalog({ choices });
        },
        () => {
          if (request === revision) setCatalog({ choices: [], failed: true });
        },
      );
    };
    refresh();
    window.addEventListener("mori:catalog-updated", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      revision++;
      window.removeEventListener("mori:catalog-updated", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [capability]);
  return catalog;
}

export function imageCandidateModelLabel(
  option: MediaCandidateOption,
  choices: readonly MediaCandidateOption[],
) {
  const name =
    option.displayName && option.displayName !== option.modelId
      ? `${option.displayName} (${option.modelId})`
      : option.modelId;
  const sameModel = choices.filter(
    (choice) => choice.providerId === option.providerId && choice.modelId === option.modelId,
  );
  if (sameModel.length < 2) return name;
  const sameEndpointName = sameModel.filter((choice) => choice.endpointName === option.endpointName);
  const endpointLabel =
    sameEndpointName.length > 1 ? `${option.endpointName} · ${option.endpoint}` : option.endpointName;
  const sameEndpoint = sameEndpointName.filter((choice) => choice.endpoint === option.endpoint);
  return sameEndpoint.length > 1
    ? `${name} · ${endpointLabel} (${option.endpointId})`
    : `${name} · ${endpointLabel}`;
}

function providerDisplayLabel(option: MediaCandidateOption, providers: MediaCandidateOption[]) {
  const sameName = providers.filter((provider) => provider.providerName === option.providerName);
  if (sameName.length < 2) return option.providerName;
  const host = new URL(option.endpoint).host;
  return sameName.filter((provider) => new URL(provider.endpoint).host === host).length === 1
    ? `${option.providerName} · ${host}`
    : `${option.providerName} · ${host} (${option.providerId})`;
}

function ImageModelPicker({
  capability,
  bindingId,
  generationId,
  disabled,
  catalog,
  disconnected,
  onSelect,
  onClear,
  unlink,
}: {
  capability: ImageGenerationCapability;
  bindingId: string | undefined;
  generationId: string | undefined;
  disabled: boolean;
  catalog: Catalog;
  disconnected?: true;
  onSelect: (option: MediaCandidateOption) => void;
  onClear?: () => void;
  unlink?: { turnsOffDrawing: boolean; confirm: () => void };
}) {
  const { t } = useTranslation();
  const id = useId();
  const [draftProvider, setDraftProvider] = useState<string>();
  const editing = capability === "image_edit";
  const label = t(
    editing ? "settings.imageGeneration.editCandidate" : "settings.imageGeneration.generateCandidate",
  );
  const choices = catalog?.choices ?? [];
  const providerById = new Map<string, MediaCandidateOption>();
  for (const choice of choices)
    if (!providerById.has(choice.providerId)) providerById.set(choice.providerId, choice);
  const providers = [...providerById.values()];
  const bound = choices.find((choice) => choice.candidateModelId === bindingId);
  const reusable = editing && choices.find((choice) => choice.candidateModelId === generationId);
  const providerId =
    draftProvider && providerById.has(draftProvider) ? draftProvider : (bound?.providerId ?? "");
  const models = choices.filter((choice) => choice.providerId === providerId);
  const status = !catalog
    ? t("mediaCatalog.loading")
    : catalog.failed
      ? t("mediaCatalog.failed")
      : disconnected
        ? t("settings.imageGeneration.generationDisconnected")
        : bindingId && !bound
          ? t(
              editing
                ? "settings.imageGeneration.editBindingUnavailable"
                : "settings.imageGeneration.generationBindingUnavailable",
            )
          : !choices.length
            ? t(
                editing
                  ? "settings.imageGeneration.noEditCandidates"
                  : "settings.imageGeneration.noGenerationCandidates",
              )
            : editing && !generationId
              ? t("settings.imageGeneration.chooseGenerationFirst")
              : draftProvider && bound && providerId !== bound.providerId
                ? t("settings.imageGeneration.changeAfterModel")
                : "";
  const supplierLabel = t("settings.imageGeneration.supplier");
  const modelLabel = t("settings.imageGeneration.model");
  return (
    <fieldset className="image-api-model" disabled={disabled}>
      <legend>{label}</legend>
      <p>
        {t(
          editing ? "settings.imageGeneration.editModelHint" : "settings.imageGeneration.generationModelHint",
        )}
      </p>
      <div className="image-api-model-controls">
        <div>
          <label id={`${id}-provider`} htmlFor={`${id}-provider-button`}>
            {supplierLabel}
          </label>
          <SettingsSelect
            id={`${id}-provider-button`}
            aria-label={`${label} · ${supplierLabel}`}
            value={providerId}
            placement="auto"
            disabled={disabled || !providers.length}
            onValueChange={setDraftProvider}
          >
            <option disabled value="">
              {t("settings.imageGeneration.chooseSupplier")}
            </option>
            {providers.map((provider) => (
              <option key={provider.providerId} value={provider.providerId}>
                {providerDisplayLabel(provider, providers)}
              </option>
            ))}
          </SettingsSelect>
        </div>
        <div>
          <label id={`${id}-model`} htmlFor={`${id}-model-button`}>
            {modelLabel}
          </label>
          <SettingsSelect
            id={`${id}-model-button`}
            aria-label={`${label} · ${modelLabel}`}
            value={bound && bound.providerId === providerId ? bound.candidateModelId : ""}
            placement="auto"
            disabled={disabled || !models.length}
            onValueChange={(candidateId) => {
              const option = models.find((choice) => choice.candidateModelId === candidateId);
              if (option) onSelect(option);
            }}
          >
            <option disabled value="">
              {t(providerId ? "mediaCatalog.select" : "settings.imageGeneration.chooseSupplierFirst")}
            </option>
            {models.map((option) => (
              <option key={option.candidateModelId} value={option.candidateModelId}>
                {imageCandidateModelLabel(option, models)}
              </option>
            ))}
          </SettingsSelect>
        </div>
      </div>
      {status && (
        <p className="image-api-model-status" role="status">
          {status}
        </p>
      )}
      {unlink ? (
        <div className="image-api-model-actions">
          <MediaBindingUnlink
            key={bindingId}
            busy={disabled}
            label={t("settings.imageGeneration.unlinkGeneration")}
            description={t(
              unlink.turnsOffDrawing
                ? "settings.imageGeneration.unlinkEnabledGenerationConfirm"
                : "settings.imageGeneration.unlinkGenerationConfirm",
            )}
            onConfirm={unlink.confirm}
          />
        </div>
      ) : null}
      {editing && ((reusable && reusable.candidateModelId !== bindingId) || bindingId) ? (
        <div className="image-api-model-actions">
          {reusable && reusable.candidateModelId !== bindingId ? (
            <SettingsButton variant="ghost" disabled={disabled} onClick={() => onSelect(reusable)}>
              <Link2 size={14} aria-hidden />
              {t("settings.imageGeneration.reuseGenerationModel")}
            </SettingsButton>
          ) : null}
          {bindingId ? (
            <SettingsButton variant="ghost" disabled={disabled} onClick={onClear}>
              <X size={14} aria-hidden />
              {t("settings.imageGeneration.noEditModel")}
            </SettingsButton>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}

export function ImageGenerationApiModels({
  profile,
  busy,
  generationEnabled,
  onSelect,
  onClearEdit,
  onUnlinkGeneration,
}: {
  profile: ImageGenerationProfileSnapshot | undefined;
  busy: boolean;
  generationEnabled: boolean;
  onSelect: (capability: ImageGenerationCapability, option: MediaCandidateOption) => void;
  onClearEdit: () => void;
  onUnlinkGeneration: () => void;
}) {
  const { t } = useTranslation();
  const generation = useImageCatalog("image_generation");
  const edit = useImageCatalog("image_edit");
  const models = (
    <div className="image-api-models">
      <ImageModelPicker
        key={`generation:${profile?.id ?? ""}:${profile?.candidateModelId ?? ""}`}
        capability="image_generation"
        catalog={generation}
        disabled={busy || !profile}
        bindingId={profile?.candidateModelId}
        generationId={profile?.candidateModelId}
        {...(profile?.disconnected ? { disconnected: true } : {})}
        {...(profile?.candidateModelId || profile?.editCandidateModelId
          ? { unlink: { turnsOffDrawing: generationEnabled, confirm: onUnlinkGeneration } }
          : {})}
        onSelect={(option) => onSelect("image_generation", option)}
      />
      <ImageModelPicker
        key={`edit:${profile?.id ?? ""}:${profile?.editCandidateModelId ?? ""}`}
        capability="image_edit"
        catalog={edit}
        disabled={busy || !profile?.candidateModelId}
        bindingId={profile?.editCandidateModelId}
        generationId={profile?.candidateModelId}
        onSelect={(option) => onSelect("image_edit", option)}
        onClear={onClearEdit}
      />
    </div>
  );
  return (
    <SettingsSection
      title={t("settings.imageGeneration.apiModels")}
      description={t("settings.imageGeneration.apiModelsHint")}
      actions={
        <SettingsButton
          variant="secondary"
          onClick={() => window.dispatchEvent(new Event("mori:configure-providers"))}
        >
          {t("settings.imageGeneration.manageProviders")}
          <ArrowUpRight size={14} aria-hidden />
        </SettingsButton>
      }
    >
      {models}
    </SettingsSection>
  );
}
