import { UserFacingErrorText } from "./UserFacingErrorText";
import { ChevronRight, Copy, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { type Dispatch, type ReactNode, type SetStateAction, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AgentTemplate, McpServerConfigView } from "../shared/ipc";
import {
  type AgentTemplateFormState,
  agentTemplateToForm,
  buildAgentTemplateCapabilityOptions,
  buildAgentTemplateFromForm,
  buildAgentTemplatePermissionChips,
  createBlankAgentTemplateForm,
  createCopiedAgentTemplateForm,
} from "./agent-template-form";
import { i18n } from "./i18n";
import { ToolCapabilityPanel } from "./ToolCapabilityPanel";
import "./subagents-settings.css";

interface SubagentSettingsSectionProps {
  templates: AgentTemplate[];
  standalone?: boolean;
  headerAction?: ReactNode;
  mcpServers?: McpServerConfigView[] | undefined;
  registryDisabled?: boolean | undefined;
  onRegistryChange: () => Promise<void> | void;
  onSavingChange?: ((saving: boolean) => void) | undefined;
}

export function SubagentSettingsSection({
  templates,
  standalone = false,
  headerAction,
  mcpServers = [],
  registryDisabled,
  onRegistryChange,
  onSavingChange,
}: SubagentSettingsSectionProps) {
  const { t } = useTranslation();
  const [editorForm, setEditorForm] = useState<AgentTemplateFormState>();
  const [editingTemplateId, setEditingTemplateId] = useState<string>();
  const [editorError, setEditorError] = useState<string>();
  const [registrySaving, setRegistrySaving] = useState(false);
  const [registryMessage, setRegistryMessage] = useState<string>();
  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string>();
  const listId = useId();

  const sortedTemplates = useMemo(
    () =>
      [...templates].sort((left, right) => {
        const sourceDelta = sourceRank(left) - sourceRank(right);
        if (sourceDelta !== 0) {
          return sourceDelta;
        }
        return left.name.localeCompare(right.name);
      }),
    [templates],
  );

  const hasTemplateSearch = sortedTemplates.length > SEARCH_THRESHOLD;
  const filteredTemplates = filterRoles(sortedTemplates, hasTemplateSearch ? query : "", template => template.name);
  const groups = [
    { label: t("agent.source.builtin"), records: filteredTemplates.filter(template => sourceRank(template) === 0) },
    { label: t("subagentSettings.customRoles"), records: filteredTemplates.filter(template => sourceRank(template) === 1) },
    { label: t("agent.source.derived"), records: filteredTemplates.filter(template => sourceRank(template) === 2) },
  ].filter(group => group.records.length > 0);

  const editorTemplate = editingTemplateId
    ? templates.find((template) => template.id === editingTemplateId)
    : undefined;
  const registryBusy = registryDisabled || registrySaving;

  function openCreateTemplate() {
    setRegistryMessage(undefined);
    setEditorError(undefined);
    setEditingTemplateId(undefined);
    setEditorForm(createBlankAgentTemplateForm(templates));
  }

  function openCopyTemplate(template: AgentTemplate) {
    setRegistryMessage(undefined);
    setEditorError(undefined);
    setEditingTemplateId(undefined);
    setEditorForm(createCopiedAgentTemplateForm(template, templates));
  }

  function openEditTemplate(template: AgentTemplate) {
    setRegistryMessage(undefined);
    if (template.builtIn || template.source === "built_in" || template.source === "derived") {
      openCopyTemplate(template);
      return;
    }
    setEditorError(undefined);
    setEditingTemplateId(template.id);
    setEditorForm(agentTemplateToForm(template));
  }

  function closeEditor() {
    setEditorForm(undefined);
    setEditingTemplateId(undefined);
    setEditorError(undefined);
  }

  async function saveTemplate() {
    if (!window.eco || !editorForm) {
      return;
    }
    setEditorError(undefined);
    setRegistrySaving(true);
    onSavingChange?.(true);
    try {
      const template = buildAgentTemplateFromForm(editorForm, { existing: editorTemplate });
      await window.eco.saveAgentTemplate(template);
      await onRegistryChange();
      setRegistryMessage(t("subagentSettings.saved", { name: template.name }));
      closeEditor();
    } catch (caught) {
      setEditorError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRegistrySaving(false);
      onSavingChange?.(false);
    }
  }

  async function deleteTemplate(template: AgentTemplate) {
    if (!window.eco || template.builtIn || template.source === "built_in" || template.source === "derived") {
      return;
    }
    if (!window.confirm(t("subagentSettings.confirmDelete", { name: template.name }))) {
      return;
    }
    setRegistrySaving(true);
    onSavingChange?.(true);
    try {
      await window.eco.deleteAgentTemplate(template.id);
      await onRegistryChange();
      setRegistryMessage(t("subagentSettings.deleted", { name: template.name }));
    } catch (caught) {
      setEditorError(caught instanceof Error ? caught.message : String(caught));
      setEditorForm(agentTemplateToForm(template));
      setEditingTemplateId(template.id);
    } finally {
      setRegistrySaving(false);
      onSavingChange?.(false);
    }
  }

  return (
    <>
      {standalone ? <header className="settings-page-header settings-page-header-with-action subagents-settings-heading">
        <h1>{t("settings.subagents")}</h1>
        <div className="subagents-settings-heading-actions">
          {headerAction}
          <button type="button" className="mcp-add-button" disabled={registryBusy} onClick={openCreateTemplate}>
            <Plus size={16} aria-hidden />
            {t("subagentSettings.newTemplate")}
          </button>
        </div>
      </header> : null}
      <section className="models-agent-library subagents-settings-library" aria-label={t("settings.subagents")}>
        {!standalone && <div className="subagents-settings-heading-actions">
          <button type="button" className="mcp-add-button" disabled={registryBusy} onClick={openCreateTemplate}>
            <Plus size={16} aria-hidden />
            {t("subagentSettings.newTemplate")}
          </button>
        </div>}
        {hasTemplateSearch && <SubagentSearch query={query} onChange={setQuery} label={t("subagentSettings.search")} />}
        {registryMessage ? <p className="models-agent-registry-message" role="status">{registryMessage}</p> : null}

        {groups.length === 0 ? (
          <p className="mcp-list-empty">{t(sortedTemplates.length ? "subagentSettings.noResults" : "subagentSettings.empty")}</p>
        ) : groups.map(group => (
          <div key={group.label} className="subagents-settings-group">
            <h2>{group.label}</h2>
            <ul className="subagents-settings-list">
              {group.records.map(template => {
                const expanded = expandedId === template.id;
                const editable = sourceRank(template) === 1;
                const detailsId = listId + "-" + encodeURIComponent(template.id);
                return (
                  <li key={template.id} className="subagents-settings-item">
                    <button type="button" className="subagents-settings-row subagents-settings-trigger"
                      aria-expanded={expanded} aria-controls={expanded ? detailsId : undefined}
                      onClick={() => setExpandedId(expanded ? undefined : template.id)}>
                      <span>{template.name}</span>
                      <ChevronRight size={14} aria-hidden />
                    </button>
                    {expanded && <div id={detailsId} className="subagents-settings-details">
                      {template.description && <p>{template.description}</p>}
                      <p className="subagents-settings-model">{formatModelBinding(template)}</p>
                      <details className="subagents-settings-policies">
                        <summary>{t("subagentSettings.permissions")}</summary>
                        <div className="models-agent-template-permissions">
                          {buildAgentTemplatePermissionChips(template).map(chip =>
                            <span key={chip.label} className={`models-agent-permission-chip is-${chip.tone}`}>{chip.label}</span>
                          )}
                        </div>
                      </details>
                      <div className="subagents-settings-actions">
                        {editable && <button type="button" className="settings-secondary-button" onClick={() => openEditTemplate(template)}
                          aria-label={t("subagentSettings.editNamed", { name: template.name })} disabled={registryBusy}>
                          <Pencil size={14} aria-hidden />{t("subagentSettings.edit")}
                        </button>}
                        <button type="button" className="settings-secondary-button" onClick={() => openCopyTemplate(template)}
                          aria-label={t("subagentSettings.copyNamed", { name: template.name })} disabled={registryBusy}>
                          <Copy size={14} aria-hidden />{t("subagentSettings.copy")}
                        </button>
                        {editable && <button type="button" className="mcp-icon-button subagents-settings-delete"
                          onClick={() => void deleteTemplate(template)} aria-label={t("subagentSettings.deleteNamed", { name: template.name })}
                          title={t("subagentSettings.deleteNamed", { name: template.name })} disabled={registryBusy}>
                          <Trash2 size={15} aria-hidden />
                        </button>}
                      </div>
                    </div>}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>

      {editorForm && (
        <AgentTemplateEditorModal
          form={editorForm}
          setForm={setEditorForm}
          templates={templates}
          error={editorError}
          busy={registryBusy}
          editing={Boolean(editingTemplateId)}
          onClose={closeEditor}
          onSave={() => void saveTemplate()}
        />
      )}
    </>
  );
}

function AgentTemplateEditorModal({
  form,
  setForm,
  templates,
  error,
  busy,
  editing,
  onClose,
  onSave,
}: {
  form: AgentTemplateFormState;
  setForm: Dispatch<SetStateAction<AgentTemplateFormState | undefined>>;
  templates: AgentTemplate[];
  error?: string | undefined;
  busy?: boolean | undefined;
  editing: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  const title = editing
    ? t("subagentSettings.editTitle", {
        name: form.name.trim() || t("subagentSettings.templateFallback"),
      })
    : t("subagentSettings.createTitle");
  const capabilityOptions = useMemo(
    () =>
      buildAgentTemplateCapabilityOptions({
        templates,
        form: {
          advancedDisallowedTools: form.advancedDisallowedTools,
        },
      }),
    [templates, form.advancedDisallowedTools],
  );

  function patchForm(patch: Partial<AgentTemplateFormState>) {
    setForm((current) => (current ? { ...current, ...patch } : current));
  }

  return (
    <div className="settings-modal-backdrop">
      <button
        type="button"
        className="settings-modal-backdrop-close"
        onClick={onClose}
        aria-label={t("common.close")}
        title={t("common.close")}
        disabled={busy}
      />
      <div
        className="settings-modal settings-modal-agent-template"
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-template-modal-title"
      >
        <header className="settings-modal-header">
          <h2 id="agent-template-modal-title" className="settings-modal-title">
            {title}
          </h2>
          <button
            type="button"
            className="mcp-icon-button"
            onClick={onClose}
            aria-label={t("common.close")}
            title={t("common.close")}
            disabled={busy}
          >
            <X size={18} />
          </button>
        </header>

        <div className="settings-modal-body mcp-editor-form models-agent-template-form">
          <div className="models-agent-template-editor-layout">
            <section className="models-agent-template-editor-main">
              <div className="models-agent-template-form-grid">
                <label className="mcp-field">
                  <span className="mcp-field-label">{t("subagentSettings.templateId")}</span>
                  <input
                    className="mcp-field-input"
                    value={form.id}
                    disabled={busy || editing}
                    onChange={(event) => patchForm({ id: event.target.value })}
                  />
                </label>
                <label className="mcp-field">
                  <span className="mcp-field-label">{t("subagentSettings.name")}</span>
                  <input
                    className="mcp-field-input"
                    value={form.name}
                    disabled={busy}
                    onChange={(event) => patchForm({ name: event.target.value })}
                  />
                </label>
              </div>

              <label className="mcp-field">
                <span className="mcp-field-label">{t("subagentSettings.description")}</span>
                <input
                  className="mcp-field-input"
                  value={form.description}
                  disabled={busy}
                  onChange={(event) => patchForm({ description: event.target.value })}
                />
              </label>

              <label className="mcp-field">
                <span className="mcp-field-label">{t("subagentSettings.whenToUse")}</span>
                <input
                  className="mcp-field-input"
                  value={form.whenToUse}
                  disabled={busy}
                  onChange={(event) => patchForm({ whenToUse: event.target.value })}
                />
              </label>

              <label className="mcp-field">
                <span className="mcp-field-label">{t("subagentSettings.prompt")}</span>
                <textarea
                  className="mcp-field-input mcp-field-textarea models-agent-prompt-textarea"
                  value={form.prompt}
                  disabled={busy}
                  onChange={(event) => patchForm({ prompt: event.target.value })}
                />
              </label>

              <label className="mcp-field">
                <span className="mcp-field-label">{t("subagentSettings.outputContract")}</span>
                <textarea
                  className="mcp-field-input mcp-field-textarea"
                  value={form.outputContract}
                  disabled={busy}
                  onChange={(event) => patchForm({ outputContract: event.target.value })}
                />
              </label>
            </section>

            <aside className="models-agent-template-policy-panel">
              <div className="models-agent-template-policy-head">
                <span className="models-route-profile-section-title">
                  {t("subagentSettings.permissions")}
                </span>
                <p>{t("subagentSettings.permissionsHint")}</p>
              </div>

              <ToolCapabilityPanel
                values={form}
                disabled={busy}
                capabilityOptions={capabilityOptions}
                onChange={(patch) => patchForm(patch)}
              />
            </aside>
          </div>

          {error && <p className="settings-form-error"><UserFacingErrorText error={error} /></p>}
        </div>

        <footer className="settings-modal-footer">
          <button type="button" className="settings-modal-cancel" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </button>
          <button type="button" className="mcp-save-button" disabled={busy} onClick={onSave}>
            {t("common.save")}
          </button>
        </footer>
      </div>
    </div>
  );
}

function formatModelBinding(template: AgentTemplate): string {
  if (template.modelRequirements?.capabilities.length) {
    return i18n.t("subagentSettings.modelRequirements", {
      capabilities: template.modelRequirements.capabilities.join("/"),
    });
  }
  return i18n.t("subagentSettings.orchestrationBindsModel");
}

function sourceRank(template: AgentTemplate): number {
  if (template.builtIn || template.source === "built_in") return 0;
  return template.source === "derived" ? 2 : 1;
}

const SEARCH_THRESHOLD = 8;

function filterRoles<T>(roles: readonly T[], query: string, name: (role: T) => string): readonly T[] {
  const normalized = query.trim().toLocaleLowerCase();
  return normalized ? roles.filter(role => name(role).toLocaleLowerCase().includes(normalized)) : roles;
}

function SubagentSearch({ query, onChange, label }: {
  query: string; onChange: (query: string) => void; label: string;
}) {
  const { t } = useTranslation();
  return <div className="provider-list-search subagents-settings-search">
    <Search size={14} className="provider-list-search-icon" aria-hidden />
    <input type="search" value={query} placeholder={label} aria-label={label}
      onChange={event => onChange(event.currentTarget.value)} />
    {query && <button type="button" aria-label={t("common.clearSearch")} onClick={event => {
      event.currentTarget.parentElement?.querySelector("input")?.focus();
      onChange("");
    }}><X size={13} aria-hidden /></button>}
  </div>;
}
