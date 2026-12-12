/**
 * Platform-agnostic External Document Provider contracts (M5).
 *
 * Keeps business logic decoupled from Feishu-specific APIs so future document
 * platforms (Notion, Confluence, DingTalk Docs) can plug in with explicit
 * capability negotiation — never pretending all platforms share identical capabilities.
 */

export const EXTERNAL_DOCUMENT_PLATFORMS = ["feishu"] as const;
export type ExternalDocumentPlatform = (typeof EXTERNAL_DOCUMENT_PLATFORMS)[number];

export interface DocumentProviderCapabilities {
  /** Read a document by user-supplied URL/token (never remote search in v1). */
  readByUrl: boolean;
  /** Create a brand-new remote document from Markdown. */
  createDocument: boolean;
  /** Replace or append content on an existing remote document. */
  updateDocument: boolean;
  /** Optimistic concurrency lock via remote revision_id before overwrite. */
  optimisticLock: boolean;
  /** Remote search across external docs (explicitly disabled in v1). */
  remoteSearch: boolean;
}

export type ExternalDocumentWriteMode = "create" | "replace" | "append";

export interface ExternalDocumentWriteRequest {
  mode: ExternalDocumentWriteMode;
  title: string;
  markdownContent: string;
  /** Required when mode is "replace" or "append". Supports /docx/<token> or /wiki/<token>. */
  targetUrl?: string;
  /** Optional remote folder token when mode is "create". */
  folderToken?: string;
  /**
   * Optimistic concurrency lock when mode is "replace" or "append".
   * If remote revision differs, write MUST abort with an explicit conflict error.
   */
  expectedRevisionId?: number;
}

export interface ExternalDocumentWriteResult {
  platform: ExternalDocumentPlatform;
  sourceType: "docx" | "wiki_docx";
  documentId: string;
  remoteToken: string;
  sourceUrl: string;
  title: string;
  revisionId: number;
  blocksWritten: number;
  warnings: string[];
}

export interface ExternalDocumentProvider<TReadResult = unknown> {
  readonly platform: ExternalDocumentPlatform;
  readonly capabilities: DocumentProviderCapabilities;
  readByUrl(url: string): Promise<TReadResult>;
  writeDocument?(request: ExternalDocumentWriteRequest): Promise<ExternalDocumentWriteResult>;
}
