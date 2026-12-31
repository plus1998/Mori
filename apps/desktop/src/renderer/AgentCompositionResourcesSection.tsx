import { UserFacingErrorText } from "./UserFacingErrorText";
import { Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type MainAgentPromptResource,
  resolveAgentTemplateCatalog,
} from "../shared/agent-orchestration";
import type { McpServerConfigView, ModelRef, ModelSettingsSnapshot } from "../shared/ipc";
import {
  type AgentCompositionEditorMode,
  AgentResourceEditorModal,
} from "./agent-resource-editor-modal";
import {
  type AgentResourceFormState,
  buildMainAgentPromptFromForm,
  createBlankMainAgentPromptForm,
  createCopiedMainAgentPromptForm,
  mainAgentPromptToForm,
} from "./agent-resource-form";

interface AgentCompositionResourcesSectionProps {
  settings: ModelSettingsSnapshot;
  mainModel?: ModelRef | undefined;
  mcpServers?: McpServerConfigView[] | undefined;
  busy?: boolean | undefined;
  onRegistryChange: () => Promise<void> | void;
  onSavingChange?: ((saving: boolean) => void) | undefined;
  onErrorMessage?: ((message: string) => void) | undefined;
}

interface CompositionEditorSession {
  mode: AgentCompositionEditorMode;
  form: AgentResourceFormState;
}

export function AgentCompositionResourcesSection({
  settings,
  mainModel,
  mcpServers = [],
  busy = false,
  onRegistryChange,
  onSavingChange,
  onErrorMessage,
}: AgentCompositionResourcesSectionProps) {
  const [error, setError] = useState("");
  const [editorSession, setEditorSession] = useState<CompositionEditorSession>();
  const { t } = useTranslation();

  const clearError = useCallback(() => {
    setError("");
  }, []);

  const handleAsyncOperation = useCallback(
    async (operation: () => Promise<unknown>) => {
      if (!window.eco) {
        return;
      }
      onSavingChange?.(true);
      clearError();
      try {
        await operation();
        await Promise.resolve(onRegistryChange());
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : String(caught);
        if (onErrorMessage) {
          onErrorMessage(message);
        } else {
          setError(message);
        }
      } finally {
        onSavingChange?.(false);
      }
    },
    [onErrorMessage, onRegistryChange, onSavingChange, clearError],
  );

  const mainAgentPrompts = settings.mainAgentPrompts ?? [];

  const templates = useMemo(
    () => resolveAgentTemplateCatalog(settings.agentTemplates),
    [settings.agentTemplates],
  );

  const formOptions = useMemo(
    () => ({
      providers: settings.providers.filter((provider) => provider.apiCompat !== "system_one"),
      templates,
      existingIds: mainAgentPrompts.map((entry) => entry.id),
      existingNames: mainAgentPrompts.map((entry) => entry.name),
    }),
    [mainAgentPrompts, settings.providers, templates],
  );

  const userMainPrompts = useMemo(
    () =>
      mainAgentPrompts.filter((prompt) => prompt.mode === "custom_append" && prompt.source !== "built_in"),
    [mainAgentPrompts],
  );

  const openCreateEditor = useCallback(() => {
    clearError();
    setEditorSession({ mode: "create", form: createBlankMainAgentPromptForm(formOptions) });
  }, [clearError, formOptions]);
  const openEditEditor = useCallback((resource: MainAgentPromptResource) => {
    clearError();
    setEditorSession({ mode: "edit", form: mainAgentPromptToForm(resource) });
  }, [clearError]);
  const saveEditorSession = useCallback(async () => {
    if (!editorSession) return;
    await handleAsyncOperation(async () => {
      const form = editorSession.form;
      const existing = mainAgentPrompts.find((entry) => entry.id === form.id);
      await window.eco!.saveMainAgentPrompt(buildMainAgentPromptFromForm(form, existing ? { existing } : {}));
      setEditorSession(undefined);
    });
  }, [editorSession, handleAsyncOperation, mainAgentPrompts]);

  const handleCopyMainPrompt = useCallback(
    async (prompt: MainAgentPromptResource) => {
      const copied = buildMainAgentPromptFromForm(createCopiedMainAgentPromptForm(prompt, formOptions));
      await handleAsyncOperation(() => window.eco!.saveMainAgentPrompt(copied));
    },
    [formOptions, handleAsyncOperation],
  );

  const handleDeleteMainPrompt = useCallback(
    async (prompt: MainAgentPromptResource) => {
      if (!window.confirm(t("settings.models.resources.confirmDeletePrompt", { name: prompt.name }))) {
        return;
      }
      await handleAsyncOperation(() => window.eco!.deleteMainAgentPrompt(prompt.id));
    },
    [handleAsyncOperation],
  );

  return (
    <div className="composition-resources-panel">
      {error && <p className="settings-form-error mcp-list-error"><UserFacingErrorText error={error} /></p>}

        <section className="mcp-list-section composition-resources-block">
          <div className="mcp-list-toolbar">
            <span className="mcp-list-toolbar-label">{t("settings.models.resources.mainPrompt")}</span>
            <button
              type="button"
              className="mcp-add-button"
              onClick={openCreateEditor}
              aria-label={t("settings.models.resources.mainPromptAdd")}
              disabled={busy}
            >
              <Plus size={18} /> {t("settings.models.resources.add")}
            </button>
          </div>
          {userMainPrompts.length === 0 ? (
            <p className="mcp-list-empty">{t("settings.models.resources.mainPromptEmpty")}</p>
          ) : (
            <ul className="mcp-server-list">
              {userMainPrompts.map((prompt) => (
                <li key={prompt.id} className="mcp-server-row">
                  <div className="mcp-server-summary">
                    <span className="mcp-server-name">{prompt.name}</span>
                    <span className="mcp-server-meta">
                      {prompt.prompt.slice(0, 48)}
                      {prompt.prompt.length > 48 ? "…" : ""}
                    </span>
                  </div>
                  <div className="mcp-server-actions">
                    <button
                      type="button"
                      className="mcp-icon-button"
                      onClick={() => openEditEditor(prompt)}
                      aria-label={t("settings.models.editor.editAria", { name: prompt.name })}
                      disabled={busy}
                    >
                      <Pencil size={18} />
                    </button>
                    <button
                      type="button"
                      className="mcp-icon-button"
                      onClick={() => void handleCopyMainPrompt(prompt)}
                      aria-label={t("settings.models.editor.copyAria", { name: prompt.name })}
                      disabled={busy}
                    >
                      <Copy size={18} />
                    </button>
                    <button
                      type="button"
                      className="mcp-icon-button danger"
                      onClick={() => void handleDeleteMainPrompt(prompt)}
                      aria-label={t("settings.models.editor.deleteAria", { name: prompt.name })}
                      disabled={busy}
                    >
                      <Trash2 size={18} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

      {editorSession ? (
        <AgentResourceEditorModal
          form={editorSession.form}
          setForm={(updater) =>
            setEditorSession((current) => {
              if (!current) {
                return current;
              }
              const nextForm = typeof updater === "function" ? updater(current.form) : updater;
              return { ...current, form: nextForm };
            })
          }
          scope="prompt"
          mode={editorSession.mode}
          providers={settings.providers.filter((provider) => provider.apiCompat !== "system_one")}
          templates={templates}
          mcpServers={mcpServers}
          mainModel={mainModel}
          error={error || undefined}
          busy={busy}
          onClose={() => setEditorSession(undefined)}
          onSave={() => void saveEditorSession()}
        />
      ) : null}

    </div>
  );
}
