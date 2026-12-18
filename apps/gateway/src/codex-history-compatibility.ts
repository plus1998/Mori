/**
 * Input forms the compatibility paths already handle. Delegation messages,
 * encrypted data and compaction have their own checks in the request adapter.
 * This classification only covers top-level history item types.
 */
const handledHistoryTypes = new Set([
  "message",
  "reasoning",
  "function_call",
  "function_call_output",
  "custom_tool_call",
  "custom_tool_call_output",
  "compaction_trigger",
  "input_text",
  "text",
  "input_image",
]);

// Use only known wire names in errors. A caller can put arbitrary data in
// item.type, and a converter must never reflect that value in a user-facing
// error or diagnostic.
const unconvertedNativeHistoryTypes = [
  "web_search_call",
  "file_search_call",
  "image_generation_call",
  "code_interpreter_call",
  "computer_call",
  "computer_call_output",
  "local_shell_call",
  "local_shell_call_output",
  "shell_call",
  "shell_call_output",
  "apply_patch_call",
  "apply_patch_call_output",
  "tool_search_call",
  "tool_search_output",
  "mcp_call",
  "mcp_list_tools",
  "mcp_approval_request",
  "mcp_approval_response",
  "item_reference",
  "input_file",
  "input_audio",
] as const;

export type CodexUnsupportedHistoryType = typeof unconvertedNativeHistoryTypes[number] | "unknown_history_item";

const knownUnconvertedTypes = new Set<string>(unconvertedNativeHistoryTypes);

/** Only call in the Codex compatibility request adapter, never on passthrough. */
export function unsupportedCodexHistoryType(item: Record<string, unknown>): CodexUnsupportedHistoryType | undefined {
  const type = item.type;
  // The wire permits a simple message with an implicit type.
  if (type === undefined || type === "" || (typeof type === "string" && handledHistoryTypes.has(type)))
    return undefined;
  // The list above is the only source of strings we reflect verbatim.
  if (typeof type === "string" && knownUnconvertedTypes.has(type))
    return type as typeof unconvertedNativeHistoryTypes[number];
  return "unknown_history_item";
}
