import { ChevronRight, FileUp, LoaderCircle } from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  KNOWLEDGE_WRITE_POLICIES,
  type KnowledgeDocDetail,
  type KnowledgeWritePolicy,
  MEMORY_VISIBILITY_SCOPES,
  type MemoryVisibilityScope,
  type OperatorSnapshot,
} from "../shared/im-operator";
import {
  DEFAULT_WORK_ASSISTANT_ID,
  defaultFeishuChannelIdForAssistant,
  PERSONAL_ASSISTANT_ID,
} from "../shared/mori-assistants";
import { readFeishuChannelConfig } from "../shared/operator-setup-readiness";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
  SettingsTextarea,
} from "./components/SettingsControls";
import { Switch } from "./components/Switch";
import { moriOperatorUiText as t } from "./mori-ui-copy";

export const visibilityNames: Record<MemoryVisibilityScope, string> = {
  owner_only: "仅主人可见",
  project_shared: "项目共享",
  external_safe: "可对外使用",
};

const writePolicyNames: Record<KnowledgeWritePolicy, string> = {
  read_only: "只读",
  owner_confirm: "覆写前需主人确认",
  auto_draft: "允许自动写入草稿",
};

const methods = { local: "新建文档", files: "本地文件", feishu: "飞书链接" };

export type KnowledgeMethod = keyof typeof methods;

interface FormProps {
  initialMethod: KnowledgeMethod;
  channels: OperatorSnapshot["channels"];
  onOpenFeishuSettings?: (() => void) | undefined;
  doc?: KnowledgeDocDetail | undefined;
  projects: OperatorSnapshot["projects"];
  personal: boolean;
  assistantId?: string | undefined;
  busy: boolean;
  run: (operation: () => Promise<void>) => void;
  onSaved: (notice: string, doc?: KnowledgeDocDetail) => Promise<void>;
  onReload: () => Promise<void>;
}

export function MoriKnowledgeForm({
  initialMethod,
  channels,
  onOpenFeishuSettings,
  doc,
  projects,
  personal,
  assistantId,
  busy,
  run,
  onSaved,
  onReload,
}: FormProps) {
  const id = useId();
  const [optionsOpen, setOptionsOpen] = useState(Boolean(doc));
  const [method, setMethod] = useState<KnowledgeMethod>(initialMethod);
  const [title, setTitle] = useState(doc?.title ?? "");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const [purpose, setPurpose] = useState(doc?.purpose ?? "");
  const [visibility, setVisibility] = useState<MemoryVisibilityScope>(doc?.visibilityScope ?? "owner_only");
  const [project, setProject] = useState(doc?.projectPath ?? "");
  const [policy, setPolicy] = useState<KnowledgeWritePolicy>(doc?.writePolicy ?? "owner_confirm");
  const [localOnly, setLocalOnly] = useState(Boolean(doc?.localOnly));

  const channelId = defaultFeishuChannelIdForAssistant(
    assistantId ?? (personal ? PERSONAL_ASSISTANT_ID : DEFAULT_WORK_ASSISTANT_ID),
  );
  const channel = channels.find((item) => item.id === channelId);
  const configured = channel?.hasSecret && readFeishuChannelConfig(channel).appId;
  const selectedProject = projects.find((p) => p.projectPath === project)?.displayName;
  const needsProject = !personal && visibility === "project_shared";
  const summary = [
    !personal && t(visibilityNames[visibility]),
    selectedProject || (needsProject && t("请选择项目")),
  ]
    .filter(Boolean)
    .join(" · ");
  const ready = doc
    ? title.trim()
    : method === "local"
      ? title.trim() && body.trim()
      : method === "feishu"
        ? url.trim()
        : files.length;

  const save = async () => {
    const api = window.eco;
    if (!api) throw new Error(t("桌面连接尚未就绪，请重新打开 Mori。"));
    const meta = {
      purpose: purpose.trim(),
      projectPath: project || null,
      visibilityScope: personal ? ("owner_only" as const) : visibility,
      localOnly,
    };
    if (doc) {
      const saved = await api.moriOperatorUpdateKnowledgeDocMeta(
        {
          ...meta,
          id: doc.id,
          title: title.trim(),
          writePolicy: policy,
        },
        assistantId,
      );
      return onSaved(t("已保存文档信息"), saved);
    }
    if (method === "feishu") {
      const result = await api.moriOperatorIngestKnowledgeUrl({ ...meta, url: url.trim() }, assistantId);
      return onSaved(result.fetchedRemote ? t("已导入飞书文档") : t("文档已存在，可从飞书刷新"), result.doc);
    }
    if (method === "local") {
      const saved = await api.moriOperatorSaveLocalKnowledgeDoc(
        {
          ...meta,
          title: title.trim(),
          markdownContent: body.trim(),
        },
        assistantId,
      );
      return onSaved(t("已保存文档"), saved);
    }
    let last: KnowledgeDocDetail | undefined;
    for (const [i, file] of files.entries()) {
      try {
        const markdownContent = (await file.text()).trim();
        if (!markdownContent) throw new Error(t("文件内容为空"));
        last = await api.moriOperatorSaveLocalKnowledgeDoc(
          {
            ...meta,
            title: file.name.replace(/\.(md|markdown|txt)$/i, "").trim() || file.name,
            markdownContent,
          },
          assistantId,
        );
      } catch (error) {
        // Keep only the failed and unprocessed files for a retry.
        setFiles(files.slice(i));
        if (i > 0) await onReload();
        throw new Error([file.name, error instanceof Error ? error.message : String(error)].join(" · "));
      }
    }
    await onSaved(`${t("已导入文档")} · ${files.length}`, files.length === 1 ? last : undefined);
  };

  return (
    <div className="mori-kb-form">
      {!doc && (
        <fieldset className="mori-kb-methods" aria-label={t("添加方式")}>
          {Object.entries(methods).map(([id, label]) => (
            <button
              key={id}
              type="button"
              disabled={busy}
              aria-pressed={method === id}
              onClick={() => setMethod(id as KnowledgeMethod)}
            >
              {t(label)}
            </button>
          ))}
        </fieldset>
      )}

      {(doc || method === "local") && (
        <label htmlFor={`${id}-title`}>
          {t("文档标题")}
          <SettingsInput
            id={`${id}-title`}
            value={title}
            disabled={busy}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("输入标题")}
          />
        </label>
      )}
      {!doc && method === "local" && (
        <label htmlFor={`${id}-body`}>
          {t("正文")}
          <SettingsTextarea
            id={`${id}-body`}
            rows={4}
            value={body}
            disabled={busy}
            onChange={(e) => setBody(e.target.value)}
            placeholder={t("输入或粘贴 Markdown 内容")}
          />
        </label>
      )}
      {!doc && method === "files" && (
        <>
          <input
            ref={picker}
            hidden
            type="file"
            multiple
            accept=".md,.markdown,.txt"
            onChange={(e) => {
              if (e.target.files?.length) setFiles(Array.from(e.target.files));
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={busy}
            className="mori-kb-picker"
            onClick={() => picker.current?.click()}
          >
            <FileUp size={20} />
            {files.length ? files.map((file) => file.name).join(" · ") : t("选择本地文件")}
            <span className="mori-kb-muted">{t("支持 Markdown 和 TXT，可多选")}</span>
          </button>
        </>
      )}
      {!doc && method === "feishu" && (
        <>
          {!configured && (
            <div className="mori-kb-bar">
              <span>{t("请先为当前助理配置飞书 App ID 和 App Secret。")}</span>
              {onOpenFeishuSettings && (
                <SettingsButton type="button" disabled={busy} onClick={onOpenFeishuSettings}>
                  {t("配置飞书")}
                </SettingsButton>
              )}
            </div>
          )}
          <label htmlFor={`${id}-url`}>
            {t("飞书文档或知识库链接")}
            <SettingsInput
              id={`${id}-url`}
              value={url}
              disabled={busy}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…feishu.cn/docx/…"
            />
            <span className="mori-kb-muted">
              {t("每次导入一篇新版云文档（docx）或指向它的 Wiki 页面。仅保存本地副本，不修改飞书原文。")}
            </span>
          </label>
          <div className="mori-kb-muted mori-kb-import-help">
            {t(
              "飞书应用需开通 docx:document:readonly，Wiki 页面还需 wiki:wiki:readonly。发布应用后，将机器人添加为文档协作者或知识库成员，授予阅读权限。",
            )}
            {!personal && (
              <div>{t("想一次导入多篇？在助理对话中粘贴多个链接并说「收录到知识库并整理要点」。")}</div>
            )}
          </div>
        </>
      )}
      {!doc && (
        <button
          className="mori-kb-options"
          type="button"
          aria-expanded={optionsOpen}
          onClick={() => setOptionsOpen(!optionsOpen)}
        >
          <ChevronRight size={14} />
          {personal ? (projects.length ? t("用途与项目") : t("用途说明")) : t("用途与权限")}
          {!optionsOpen && summary && <span className="mori-kb-muted">{summary}</span>}
        </button>
      )}
      {optionsOpen && (
        <>
          <label htmlFor={`${id}-purpose`}>
            {t("用途说明")}
            <SettingsInput
              id={`${id}-purpose`}
              value={purpose}
              disabled={busy}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder={t("选填，说明何时使用这份资料")}
            />
          </label>
          {(!personal || projects.length > 0 || project) && (
            <div className="mori-kb-fields">
              {!personal && (
                <label htmlFor={`${id}-visibility`}>
                  {t("可见范围")}
                  <SettingsSelect
                    id={`${id}-visibility`}
                    disabled={busy}
                    value={visibility}
                    onChange={(e) => setVisibility(e.target.value as MemoryVisibilityScope)}
                  >
                    {MEMORY_VISIBILITY_SCOPES.map((v) => (
                      <option key={v} value={v}>
                        {t(visibilityNames[v])}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
              )}
              {(projects.length > 0 || project || needsProject) && (
                <label htmlFor={`${id}-project`}>
                  {t("关联项目")}
                  <SettingsSelect
                    id={`${id}-project`}
                    disabled={busy}
                    value={project}
                    onChange={(e) => setProject(e.target.value)}
                  >
                    <option value="">{needsProject ? t("请选择项目") : t("不关联项目")}</option>
                    {project && !projects.some((p) => p.projectPath === project) && (
                      <option value={project}>{project}</option>
                    )}
                    {projects.map((p) => (
                      <option key={p.projectPath} value={p.projectPath}>
                        {p.displayName}
                      </option>
                    ))}
                  </SettingsSelect>
                  {needsProject && !project && !projects.length && (
                    <span className="mori-kb-muted">{t("请先在「项目」中添加项目")}</span>
                  )}
                </label>
              )}
            </div>
          )}
        </>
      )}
      {doc?.sourcePlatform === "feishu" && (
        <label htmlFor={`${id}-policy`}>
          {t("云文档写回策略")}
          <SettingsSelect
            id={`${id}-policy`}
            value={policy}
            disabled={busy}
            onChange={(e) => setPolicy(e.target.value as KnowledgeWritePolicy)}
          >
            {KNOWLEDGE_WRITE_POLICIES.map((p) => (
              <option key={p} value={p}>
                {t(writePolicyNames[p])}
              </option>
            ))}
          </SettingsSelect>
        </label>
      )}
      <div className="mori-kb-bar mori-kb-privacy">
        <div>
          {t("仅本机检索")}
          <div className="mori-kb-muted">{t("不将文档发送至 Embedding 服务")}</div>
        </div>
        <Switch
          size="sm"
          tone="neutral"
          aria-label={t("仅本机检索")}
          checked={localOnly}
          disabled={busy}
          onCheckedChange={setLocalOnly}
        />
      </div>
      <div className="mori-kb-actions">
        <SettingsButton
          size="dialog"
          variant="primary"
          disabled={busy || !ready || (needsProject && !project)}
          onClick={() => run(save)}
        >
          {busy && <LoaderCircle className="spinning" size={14} />}
          {doc ? t("保存信息") : method === "local" ? t("保存文档") : t("导入文档")}
        </SettingsButton>
      </div>
    </div>
  );
}
