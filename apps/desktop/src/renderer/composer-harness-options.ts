import type { AcpAgentId, CoreKind } from "@eco/runtime/core-runtime";
import type { CoreAvailabilitySnapshot } from "../shared/ipc";
import type { I18nKey } from "../shared/i18n-catalogs";
import { coreDisplayName, coreIconSrc, runtimeCoreOptions } from "./SidebarCoreSelector";

export type ComposerHarnessId = CoreKind | "antigravity";

interface ComposerHarnessTarget {
  id: ComposerHarnessId;
  coreKind: CoreKind;
  acpAgentId?: AcpAgentId;
}

export interface ComposerHarnessChoice extends ComposerHarnessTarget {
  label: string;
  iconSrc: string;
  unavailableReason?: string;
}

export function composerHarnessId(coreKind: CoreKind, agent?: AcpAgentId): ComposerHarnessId {
  return coreKind === "acp" && agent === "antigravity" ? "antigravity" : coreKind;
}

export function buildComposerHarnessChoices(input: {
  availability: CoreAvailabilitySnapshot | undefined;
  loading: boolean;
  hasGrokAccount: boolean;
  hasAntigravityAccount: boolean;
  hasAntigravityModel: boolean;
  checkingAntigravity?: boolean;
  hasConfiguredModel: (kind: CoreKind) => boolean;
  t: (key: I18nKey) => string;
}): ComposerHarnessChoice[] {
  const { availability, loading, t } = input;
  const targets: ComposerHarnessTarget[] = [
    ...runtimeCoreOptions().map(({ kind }) => ({ id: kind, coreKind: kind })),
    { id: "acp", coreKind: "acp", acpAgentId: "cursor" },
    { id: "antigravity", coreKind: "acp", acpAgentId: "antigravity" },
  ];
  return targets.map((target) => {
    const capability =
      target.id === "antigravity"
        ? availability?.antigravity
        : target.id === "acp"
          ? availability?.cursor
          : availability?.[target.id];
    const unavailableReason =
      !availability && loading
        ? t("composer.harness.checking")
        : capability?.available !== true
          ? (capability &&
              "reason" in capability &&
              typeof capability.reason === "string" &&
              capability.reason) ||
            t("composer.harness.unavailable")
          : target.id === "antigravity"
            ? !input.hasAntigravityAccount
              ? t("composer.harness.prepareAntigravityAccount")
              : !input.hasAntigravityModel
                ? t(
                    input.checkingAntigravity
                      ? "composer.harness.checkingAntigravity"
                      : "composer.harness.prepareAntigravityModel",
                  )
                : undefined
            : target.id === "acp"
              ? !input.hasGrokAccount
                ? t("composer.harness.prepareGrokAccount")
                : undefined
              : !input.hasConfiguredModel(target.coreKind)
                ? t("composer.harness.prepareModel")
                : undefined;
    return {
      ...target,
      label: coreDisplayName(target.coreKind, target.acpAgentId),
      iconSrc: coreIconSrc(target.coreKind, target.acpAgentId),
      ...(unavailableReason ? { unavailableReason } : {}),
    };
  });
}
