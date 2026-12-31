import { UserFacingErrorText } from "./UserFacingErrorText";
import {i18n} from "./i18n";
import {
  AlertTriangle,
  ArrowUp,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CodeXml,
  Eye,
  FileText,
  Globe2,
  ListChecks,
  LoaderCircle,
  LockKeyhole,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Users,
  X,
} from "lucide-react";
import MarkdownIt from "markdown-it";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  KnowledgeConfig,
  KnowledgeDocDetail,
  KnowledgeDocRecord,
  KnowledgeIndexStatus,
  KnowledgePage,
  OperatorSnapshot,
} from "../shared/im-operator";
import { SettingsButton, SettingsSelect } from "./components/SettingsControls";
import { type KnowledgeMethod, MoriKnowledgeForm, visibilityNames } from "./MoriKnowledgeForm";
import { moriOperatorUiText as t } from "./mori-ui-copy";
import "./mori-knowledge.css";

interface Props {
  assistantId?: string | undefined;
  assistantKind?: "personal" | "work" | undefined;
  snapshot: Pick<
    OperatorSnapshot,
    "channels" | "knowledgeDocs" | "knowledgeIndex" | "pendingDocWriteRequests" | "members" | "projects"
  >;
  onReload: () => Promise<void>;
  onOpenMemory: () => void;
  onOpenFeishuSettings?: (() => void) | undefined;
  onModalStateChange?: ((state: { dirty: boolean; saving: boolean }) => void) | undefined;
}

function desktopApi() {
  if (!window.eco) throw new Error(t("桌面连接尚未就绪，请重新打开 Mori。"));
  return window.eco;
}

const sourceNames = { markdown: "本地文档", docx: "飞书文档", wiki_docx: "飞书知识库" };
const icons = { owner_only: LockKeyhole, project_shared: Users, external_safe: Globe2 };

function documentDate(timestamp: string) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(i18n.language, {
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}),
    month: "short",
    day: "numeric",
  });
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

type Filters = { query: string; principalId: string };
const allDocs: Filters = { query: "", principalId: "owner" };

function useDocumentSearch({ snapshot, assistantId }: Props) {
  const [input, setInput] = useState("");
  const [filters, setFilters] = useState(allDocs);
  const [page, setPage] = useState<KnowledgePage>();
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);
  const filtered = filters.query !== "" || filters.principalId !== "owner";
  const docs = page?.docs ?? (filtered ? [] : snapshot.knowledgeDocs);
  const total = page?.total ?? (filtered ? 0 : (snapshot.knowledgeIndex?.total ?? docs.length));
  const next = page ? page.nextCursor : total > docs.length ? docs.length : undefined;

  async function search(criteria: Filters, cursor?: number) {
    const id = ++request.current;
    setError("");
    if (cursor === undefined) {
      setFilters(criteria);
      setPage(undefined);
      if (!criteria.query && criteria.principalId === "owner") {
        setSearching(false);
        return;
      }
    }
    setSearching(true);
    try {
      const result = await desktopApi().moriKnowledgePage(
        {
          ...criteria,
          cursor: cursor ?? 0,
          limit: 30,
        },
        assistantId,
      );
      if (id === request.current) {
        setPage(cursor ? { ...result, docs: [...docs, ...result.docs] } : result);
      }
    } catch (err) {
      if (id === request.current) setError(errorText(err));
    } finally {
      if (id === request.current) setSearching(false);
    }
  }
  function clear(principalId = "owner") {
    setInput("");
    void search({ query: "", principalId });
  }
  return {
    input,
    setInput,
    filters,
    docs,
    total,
    next,
    error,
    searching,
    search,
    clear,
    partial: page?.mode === "partial",
  };
}

type Screen =
  | { kind: "list" | "settings" | "requests" }
  | { kind: "add"; method: KnowledgeMethod }
  | { kind: "read"; doc: KnowledgeDocRecord; detail?: KnowledgeDocDetail; loading?: boolean }
  | { kind: "edit"; doc: KnowledgeDocDetail };

export function MoriOperatorKnowledgeTab(props: Props) {
  return <KnowledgeLibrary key={props.assistantId} {...props} />;
}

function KnowledgeLibrary(props: Props) {
  const { assistantId, assistantKind, snapshot, onReload, onOpenMemory } = props;
  const personal = assistantKind === "personal" || assistantId === "personal";
  const library = useDocumentSearch(props);
  const [screen, setScreen] = useState<Screen>({ kind: "list" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const reading = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const index = snapshot.knowledgeIndex;
  const modalDirty = screen.kind === "add" || screen.kind === "edit";
  useEffect(() => { props.onModalStateChange?.({ dirty: modalDirty, saving: busy }); },
    [modalDirty, busy, props.onModalStateChange]);
  const requests = snapshot.pendingDocWriteRequests ?? [];

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useLayoutEffect(() => {
    const pane = root.current?.parentElement;
    if (pane) pane.scrollTop = screen.kind === "list" ? scroll.current : 0;
  }, [screen.kind]);

  function navigate(next: Screen) {
    if (screen.kind === "list") scroll.current = root.current?.parentElement?.scrollTop ?? 0;
    reading.current++;
    setError("");
    setNotice("");
    setScreen(next);
  }

  function back() {
    navigate(
      screen.kind === "edit" ? { kind: "read", doc: screen.doc, detail: screen.doc } : { kind: "list" },
    );
  }

  async function openDoc(doc: KnowledgeDocRecord) {
    navigate({ kind: "read", doc, loading: true });
    const id = reading.current;
    try {
      const detail = await desktopApi().moriOperatorReadKnowledgeDoc(doc.id, assistantId);
      if (id === reading.current) setScreen({ kind: "read", doc: detail, detail });
    } catch (err) {
      if (id !== reading.current) return;
      setScreen({ kind: "read", doc });
      setError(errorText(err));
    }
  }

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await operation();
    } catch (err) {
      setError(errorText(err));
      root.current?.querySelector(".mori-kb-bar")?.scrollIntoView({ block: "nearest" });
    } finally {
      setBusy(false);
    }
  }

  async function saved(message: string, detail?: KnowledgeDocDetail) {
    navigate(detail ? { kind: "read", doc: detail, detail } : { kind: "list" });
    setNotice(message);
    if (screen.kind === "add") {
      library.clear();
      scroll.current = 0;
    } else {
      void library.search(library.filters);
    }
    await onReload();
  }

  async function configure(action: KnowledgeConfig["action"]) {
    await desktopApi().moriConfigureKnowledge(
      {
        action,
        ...(index?.endpoint && index.model ? { endpoint: index.endpoint, model: index.model } : {}),
        ...(index?.candidateModelId ? { candidateModelId: index.candidateModelId } : {}),
        ...(index?.dimension !== undefined ? { dimension: index.dimension } : {}),
      },
      assistantId,
    );
    await onReload();
  }

  const list = screen.kind === "list";
  const empty = (index?.total ?? snapshot.knowledgeDocs.length) === 0;
  const preview = library.filters.principalId !== "owner";
  const addButton = (
    <SettingsButton variant="primary" onClick={() => navigate({ kind: "add", method: "local" })}>
      <Plus size={15} />
      {t("添加文档")}
    </SettingsButton>
  );

  return (
    <div className="mori-kb" ref={root}>
      <div className="mori-kb-bar">
        {list ? (
          <>
            <div className="mori-kb-title">
              <h2>{library.filters.query ? t("搜索结果") : preview ? t("可见文档") : t("全部文档")}</h2>
              {!empty && !library.searching && !library.error && (
                <span className="mori-kb-count">{library.total}</span>
              )}
            </div>
            <div className="mori-kb-actions">
              {index && (
                <SettingsButton
                  variant="ghost"
                  title={t("检索设置")}
                  aria-label={t("检索设置")}
                  onClick={() => navigate({ kind: "settings" })}
                >
                  <Settings2 size={16} />
                  <span className="mori-kb-wide">{t("检索设置")}</span>
                </SettingsButton>
              )}
              {!empty && addButton}
            </div>
          </>
        ) : (
          <>
            <SettingsButton className="mori-kb-back" variant="ghost" disabled={busy} onClick={back}>
              <ChevronLeft size={16} />
              {screen.kind === "edit" ? t("返回文档") : t("知识库")}
            </SettingsButton>
            {screen.kind === "read" && screen.detail && !preview && (
              <SettingsButton
                disabled={busy}
                onClick={() => screen.detail && navigate({ kind: "edit", doc: screen.detail })}
              >
                <Pencil size={13} />
                {t("编辑信息")}
              </SettingsButton>
            )}
          </>
        )}
      </div>

      {error && (
        <div role="alert" className="mori-kb-error">
          <UserFacingErrorText error={error} />
        </div>
      )}
      {notice && (
        <div role="status" className="mori-kb-status">
          <Check size={14} />
          {notice}
        </div>
      )}

      {list && (
        <>
          {requests.length > 0 && (
            <button type="button" className="mori-kb-task" onClick={() => navigate({ kind: "requests" })}>
              <ListChecks size={16} />
              {t("待确认的飞书写入")} · {requests.length}
              <ChevronRight size={14} />
            </button>
          )}
          {index && (index.error || index.failed.length > 0) && (
            <button type="button" className="mori-kb-task" onClick={() => navigate({ kind: "settings" })}>
              <AlertTriangle size={15} />
              {t("索引异常，查看详情")}
              <ChevronRight size={14} />
            </button>
          )}
          {empty ? (
            <div className="mori-kb-empty">
              <BookOpen size={30} strokeWidth={1.4} />
              <h2>{t("还没有文档")}</h2>
              {personal ? (
                <>
                  <span>{t("可以新建文档，或从本地和飞书导入。")}</span>
                  {addButton}
                </>
              ) : (
                <>
                  <span>
                    {t(
                      "在对话里粘贴机器人可读的飞书链接，告诉助理「收录到知识库并整理要点」。也可以直接导入本地文件。",
                    )}
                  </span>
                  <div className="mori-kb-actions">
                    <SettingsButton
                      variant="primary"
                      onClick={() => navigate({ kind: "add", method: "feishu" })}
                    >
                      <Cloud size={15} />
                      {t("从飞书导入")}
                    </SettingsButton>
                    <SettingsButton onClick={() => navigate({ kind: "add", method: "files" })}>
                      {t("导入本地文件")}
                    </SettingsButton>
                    <SettingsButton
                      variant="ghost"
                      onClick={() => navigate({ kind: "add", method: "local" })}
                    >
                      {t("新建文档")}
                    </SettingsButton>
                  </div>
                </>
              )}
            </div>
          ) : (
            <DocumentList library={library} personal={personal} snapshot={snapshot} openDoc={openDoc} />
          )}
        </>
      )}

      {screen.kind === "settings" && index && (
        <RetrievalSettings
          key={JSON.stringify([index.endpoint, index.model, index.enabled])}
          index={index}
          busy={busy}
          onOpenMemory={onOpenMemory}
          configure={(action) => run(() => configure(action))}
        />
      )}

      {(screen.kind === "add" || screen.kind === "edit") && (
        <>
          <h2>{screen.kind === "add" ? t("添加文档") : t("编辑信息")}</h2>
          <MoriKnowledgeForm
            initialMethod={screen.kind === "add" ? screen.method : "local"}
            channels={snapshot.channels}
            onOpenFeishuSettings={props.onOpenFeishuSettings}
            doc={screen.kind === "edit" ? screen.doc : undefined}
            assistantId={assistantId}
            projects={snapshot.projects}
            personal={personal}
            busy={busy}
            run={run}
            onSaved={saved}
            onReload={onReload}
          />
        </>
      )}

      {screen.kind === "read" &&
        (screen.loading ? (
          <div className="mori-kb-empty">
            <LoaderCircle className="spinning" size={18} />
            {t("正在读取文档")}
          </div>
        ) : (
          <KnowledgeDocumentView
            key={screen.doc.id}
            doc={screen.doc}
            detail={screen.detail}
            assistantId={assistantId}
            personal={personal}
            preview={preview}
            busy={busy}
            run={run}
            onSaved={saved}
            projects={snapshot.projects}
          />
        ))}

      {screen.kind === "requests" && (
        <>
          <h2>{t("待确认的飞书写入")}</h2>
          {!requests.length && <div className="mori-kb-muted">{t("暂无待确认的申请")}</div>}
          {requests.map((req) => {
            const resolve = (decision: "approve" | "reject") =>
              run(async () => {
                const { request } = await desktopApi().moriOperatorResolveDocWriteRequest(
                  { requestId: req.id, decision },
                  assistantId,
                );
                await onReload();
                if (request.status === "failed") throw new Error(request.errorMessage || t("写入失败"));
                if (decision === "approve") void library.search(library.filters);
                setNotice(decision === "approve" ? t("已写入飞书") : t("已拒绝申请"));
              });
            return (
              <section className="mori-kb-section" key={req.id}>
                <strong>{req.title}</strong>
                <div className="mori-kb-muted">
                  {snapshot.members.find((m) => m.id === req.requestedByPrincipalId)?.displayName ||
                    req.requestedByPrincipalId}
                  {" · "}
                  {t({ create: "新建文档", replace: "覆盖文档", append: "追加内容" }[req.mode])}
                  {" · "}
                  {t(visibilityNames[req.visibilityScope])}
                  {req.expectedRevisionId !== undefined && ` · rev. ${req.expectedRevisionId}`}
                </div>
                {req.targetUrl && <div className="mori-kb-muted">{req.targetUrl}</div>}
                <pre>{req.markdownContent}</pre>
                <div className="mori-kb-actions">
                  <SettingsButton disabled={busy} onClick={() => resolve("reject")}>
                    {t("拒绝")}
                  </SettingsButton>
                  <SettingsButton disabled={busy} variant="primary" onClick={() => resolve("approve")}>
                    {t("确认写入")}
                  </SettingsButton>
                </div>
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

function projectName(projects: OperatorSnapshot["projects"], path?: string) {
  if (!path) return "";
  return projects.find((p) => p.projectPath === path)?.displayName || path.split(/[\\/]/).pop();
}

function DocumentList({
  library,
  personal,
  snapshot,
  openDoc,
}: {
  library: ReturnType<typeof useDocumentSearch>;
  personal: boolean;
  snapshot: Props["snapshot"];
  openDoc: (doc: KnowledgeDocRecord) => void;
}) {
  const { input, setInput, docs, filters, search, clear, searching, next, error } = library;
  const { principalId } = filters;
  const members = snapshot.members.filter((m) => m.id !== "owner");
  const submit = (id = principalId) => search({ query: input.trim(), principalId: id });
  return (
    <>
      <div className="mori-kb-search">
        <button type="button" aria-label={t("搜索")} disabled={searching} onClick={() => submit()}>
          {searching ? <LoaderCircle size={15} className="spinning" /> : <Search size={15} />}
        </button>
        <input
          value={input}
          placeholder={t("搜索文档或正文")}
          aria-label={t("搜索文档或正文")}
          onChange={(e) => {
            setInput(e.target.value);
            if (!e.target.value && filters.query) clear(principalId);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
            if (e.key === "Escape" && (input || filters.query)) {
              e.stopPropagation();
              clear(principalId);
            }
          }}
        />
        {(input || filters.query) && (
          <button type="button" aria-label={t("清除搜索")} onClick={() => clear(principalId)}>
            <X size={14} />
          </button>
        )}
        {input.trim() !== filters.query && (
          <button type="button" className="mori-kb-submit" title={t("搜索")} onClick={() => submit()}>
            <ArrowUp size={14} />
          </button>
        )}
        {!personal && (members.length > 0 || principalId !== "owner") && (
          <div className="mori-kb-perspective">
            <SettingsSelect
              variant="inline"
              value={principalId}
              aria-label={t("预览成员可见的文档")}
              title={t("预览成员可见的文档")}
              onChange={(e) => void submit(e.target.value)}
              displayLabel={
                <span>
                  <Eye size={14} />
                  <span>
                    {principalId === "owner"
                      ? t("主人视角")
                      : members.find((m) => m.id === principalId)?.displayName || principalId}
                  </span>
                </span>
              }
            >
              <option value="owner">{t("主人视角")}</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName || m.id}
                </option>
              ))}
            </SettingsSelect>
          </div>
        )}
      </div>
      {error && (
        <div role="alert" className="mori-kb-error">
          <UserFacingErrorText error={error} />
        </div>
      )}
      {library.partial && (
        <div role="status" className="mori-kb-muted">
          {t("语义检索未完整覆盖，结果可能不全。")}
        </div>
      )}
      {!searching && !error && !docs.length && (
        <div className="mori-kb-empty">
          <Search size={24} />
          {filters.query ? t("没有匹配的文档") : t("该成员暂无可见文档")}
          <SettingsButton onClick={() => (filters.query ? clear(principalId) : clear())}>
            {filters.query ? t("清除搜索") : t("返回主人视角")}
          </SettingsButton>
        </div>
      )}
      <div className="mori-kb-list" aria-busy={searching}>
        {docs.map((doc) => {
          const Icon = doc.sourcePlatform === "feishu" ? Cloud : FileText;
          const Visibility = icons[doc.visibilityScope];
          const source = [t(sourceNames[doc.sourceType]), projectName(snapshot.projects, doc.projectPath)]
            .filter(Boolean)
            .join(" · ");
          const snippet = doc.match && [doc.match.heading, doc.match.snippet].filter(Boolean).join(" · ");
          return (
            <button key={doc.id} type="button" className="mori-kb-doc" onClick={() => openDoc(doc)}>
              <Icon size={18} strokeWidth={1.65} />
              <span className="mori-kb-description">
                <strong title={doc.title}>{doc.title}</strong>
                <span title={source}>
                  {source}
                  {!personal && (
                    <span className="mori-kb-compact"> · {t(visibilityNames[doc.visibilityScope])}</span>
                  )}
                </span>
              </span>
              {!personal && (
                <span className="mori-kb-visibility">
                  <Visibility size={13} />
                  {t(visibilityNames[doc.visibilityScope])}
                </span>
              )}
              <time dateTime={doc.updatedAt} title={new Date(doc.updatedAt).toLocaleString(i18n.language)}>
                {documentDate(doc.updatedAt)}
              </time>
              <ChevronRight size={14} />
              {snippet && <span className="mori-kb-snippet">{snippet}</span>}
            </button>
          );
        })}
      </div>
      {next !== undefined && (
        <SettingsButton
          className="mori-kb-more"
          disabled={searching}
          onClick={() => void search(filters, next)}
        >
          {t("加载更多")}
        </SettingsButton>
      )}
    </>
  );
}

function RetrievalSettings({
  index,
  busy,
  configure,
  onOpenMemory,
}: {
  index: KnowledgeIndexStatus;
  busy: boolean;
  configure: (action: KnowledgeConfig["action"]) => void;
  onOpenMemory: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <h2>{t("检索设置")}</h2>
      <div className="mori-kb-section">
        <div className="mori-kb-bar">
          <strong>{t("本机全文检索")}</strong>
          <span className="mori-kb-muted">
            {t("已索引文档")} · {index.indexed} / {index.total}
          </span>
        </div>
      </div>
      <div className="mori-kb-section">
        <div className="mori-kb-bar">
          <strong>{t("语义检索")}</strong>
          {index.enabled ? (
            <SettingsButton disabled={busy} onClick={() => configure("disable")}>
              {t("停用语义检索")}
            </SettingsButton>
          ) : index.endpoint && index.model ? (
            !confirm && (
              <SettingsButton disabled={busy} onClick={() => setConfirm(true)}>
                {t("启用语义检索")}
              </SettingsButton>
            )
          ) : (
            <SettingsButton disabled={busy} onClick={onOpenMemory}>
              {t("前往记忆设置")}
              <ChevronRight size={12} />
            </SettingsButton>
          )}
        </div>
        {index.endpoint && index.model ? (
          <>
            <div className="mori-kb-muted">
              {index.model} · {index.endpoint}
            </div>
            {index.enabled && (
              <span className="mori-kb-muted">
                {t("已索引段落")} · {index.chunks - index.pending} / {index.chunks}
              </span>
            )}
          </>
        ) : (
          <div className="mori-kb-muted">{t("需先在记忆设置中配置 Embedding 服务。")}</div>
        )}
        {!index.enabled && confirm && (
          <div className="mori-kb-confirm">
            {t(
              "启用后，查询内容和本助理已有及新增文档的标题、章节与正文将发送到上述服务。仅本机检索的文档除外。",
            )}
            <div className="mori-kb-actions">
              <SettingsButton disabled={busy} variant="ghost" onClick={() => setConfirm(false)}>
                {t("取消")}
              </SettingsButton>
              <SettingsButton disabled={busy} variant="primary" onClick={() => configure("enable")}>
                {t("同意并建立索引")}
              </SettingsButton>
            </div>
          </div>
        )}
      </div>
      {(index.error || index.failed.length > 0) && (
        <div className="mori-kb-section">
          <div className="mori-kb-error" role="alert">
            <UserFacingErrorText error={index.error} />
            {index.failed.length > 0 && (
              <div>
                {t("全文索引失败，请检查原文")} · {index.failed.join("、")}
              </div>
            )}
          </div>
          <div>
            <SettingsButton disabled={busy} onClick={() => configure("retry")}>
              <RefreshCw size={13} />
              {t("重试")}
            </SettingsButton>
          </div>
        </div>
      )}
    </>
  );
}

// Render untrusted local and Feishu text without loading images or navigating from the settings window.
const previewMarkdown = new MarkdownIt({ html: false, linkify: false });
previewMarkdown.renderer.rules.image = (tokens, i) =>
  previewMarkdown.utils.escapeHtml(tokens[i]?.content ?? "");
previewMarkdown.renderer.rules.link_open = () => "";
previewMarkdown.renderer.rules.link_close = () => "";

export function KnowledgeDocumentView({
  doc,
  detail,
  assistantId,
  personal,
  preview,
  busy,
  run,
  onSaved,
  projects,
}: {
  doc: KnowledgeDocRecord;
  detail: KnowledgeDocDetail | undefined;
  assistantId: string | undefined;
  personal: boolean;
  preview: boolean;
  busy: boolean;
  run: (operation: () => Promise<void>) => void;
  onSaved: (message: string, detail?: KnowledgeDocDetail) => Promise<void>;
  projects: OperatorSnapshot["projects"];
}) {
  const [raw, setRaw] = useState(false);
  const [confirm, setConfirm] = useState<"delete" | "replace" | "create">();
  const feishu = doc.sourcePlatform === "feishu";
  const body = detail?.markdownContent.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trimEnd() ?? "";
  const html = useMemo(() => {
    const firstLine = body.split("\n", 1)[0] ?? "";
    const duplicateTitle = firstLine.trimEnd() === `# ${doc.title}`;
    return previewMarkdown.render(duplicateTitle ? body.slice(firstLine.length) : body);
  }, [body, doc.title]);
  const meta = [
    t(sourceNames[doc.sourceType]),
    projectName(projects, doc.projectPath),
    !personal && t(visibilityNames[doc.visibilityScope]),
    doc.localOnly && t("仅本机检索"),
    documentDate(doc.updatedAt),
  ].filter(Boolean);
  async function refresh() {
    const result = await desktopApi().moriOperatorRefreshKnowledgeDoc(doc.id, undefined, assistantId);
    await onSaved(t("已从飞书刷新"), result.doc);
  }
  async function perform() {
    if (!confirm) return;
    if (confirm === "delete") {
      const result = await desktopApi().moriOperatorDeleteKnowledgeDoc(doc.id, assistantId);
      if (!result.deleted) throw new Error(t("删除失败，文档不存在"));
      return onSaved(t("已从本机删除文档"));
    }
    const result = await desktopApi().moriOperatorWriteKnowledgeFeishu(
      {
        mode: confirm,
        title: doc.title,
        ...(confirm === "create"
          ? {
              markdownContent: body,
              purpose: doc.purpose,
              visibilityScope: doc.visibilityScope,
              projectPath: doc.projectPath ?? null,
            }
          : {
              docId: doc.id,
              ...(doc.remoteRevision !== undefined ? { expectedRevisionId: doc.remoteRevision } : {}),
            }),
      },
      assistantId,
    );
    setConfirm(undefined);
    await onSaved([t("已写入飞书"), ...result.warnings].join(" · "), result.doc);
  }
  return (
    <>
      <div className="mori-kb-heading">
        <h2>{doc.title}</h2>
        <div className="mori-kb-muted">{meta.join(" · ")}</div>
        {doc.purpose && <span className="mori-kb-muted">{doc.purpose}</span>}
      </div>
      {!preview && (
        <details
          className="mori-kb-manage"
          onToggle={(e) => {
            if (!e.currentTarget.open) setConfirm(undefined);
          }}
        >
          <summary>{t("文档管理")}</summary>
          <div className="mori-kb-section">
            {feishu && (
              <div className="mori-kb-muted">
                {doc.sourceUrl} · {new Date(doc.syncedAt).toLocaleString(i18n.language)}
              </div>
            )}
            <div className="mori-kb-muted">{doc.localMarkdownPath}</div>
            <div className="mori-kb-actions">
              {feishu && (
                <SettingsButton disabled={busy} onClick={() => run(refresh)}>
                  <RefreshCw size={13} />
                  {t("从飞书刷新")}
                </SettingsButton>
              )}
              {detail && feishu && doc.writePolicy !== "read_only" && (
                <SettingsButton disabled={busy} onClick={() => setConfirm("replace")}>
                  {t("写回飞书")}
                </SettingsButton>
              )}
              {detail && !personal && (
                <SettingsButton disabled={busy} onClick={() => setConfirm("create")}>
                  {t("发布为新飞书文档")}
                </SettingsButton>
              )}
              <SettingsButton disabled={busy} variant="danger" onClick={() => setConfirm("delete")}>
                <Trash2 size={13} />
                {t("删除文档")}
              </SettingsButton>
            </div>
            {confirm && (
              <div className="mori-kb-confirm">
                {confirm === "delete"
                  ? t("将删除本机副本和索引，无法撤销。")
                  : confirm === "replace"
                    ? t("将用本机内容覆盖飞书原文档。")
                    : t("将把本机正文发布为新的飞书文档。")}
                <div className="mori-kb-actions">
                  <SettingsButton disabled={busy} variant="ghost" onClick={() => setConfirm(undefined)}>
                    {t("取消")}
                  </SettingsButton>
                  <SettingsButton
                    disabled={busy}
                    variant={confirm === "create" ? "primary" : "danger"}
                    onClick={() => run(perform)}
                  >
                    {confirm === "delete"
                      ? t("确认删除")
                      : confirm === "replace"
                        ? t("确认覆盖")
                        : t("确认发布")}
                  </SettingsButton>
                </div>
              </div>
            )}
          </div>
        </details>
      )}
      {doc.unsupportedBlockCount > 0 && (
        <div className="mori-kb-muted">
          {t("未能转换的排版块")} · {doc.unsupportedBlockCount}
        </div>
      )}
      {detail && (
        <div className="mori-kb-content">
          {raw ? (
            <pre>{body}</pre>
          ) : (
            // biome-ignore lint/security/noDangerouslySetInnerHtml: markdown-it escapes HTML and only emits passive markup here.
            <article dangerouslySetInnerHTML={{ __html: html }} />
          )}
          <SettingsButton variant="ghost" onClick={() => setRaw(!raw)}>
            <CodeXml size={14} />
            {raw ? t("预览正文") : t("Markdown 原文")}
          </SettingsButton>
        </div>
      )}
    </>
  );
}
