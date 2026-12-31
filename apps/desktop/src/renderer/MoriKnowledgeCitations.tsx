import { UserFacingErrorText } from "./UserFacingErrorText";
import { moriOperatorUiText } from "./mori-ui-copy";
import { createContext, useContext, useState } from "react";
import type { KnowledgeCitation } from "../shared/im-operator";

export const KnowledgeAssistant = createContext<string | undefined>(undefined);

const citation = /【知识:([a-f0-9]{24})\|([^】]+)】/gu;
export function knowledgeAnswerBody(text: string) {
  return text.replace(citation, "").replace(/【知识[:：][^】]*】/gu, "");
}

export function MoriKnowledgeCitations({ text, messageId }: { text: string; messageId: string }) {
  const assistantId = useContext(KnowledgeAssistant);
  const [current, setCurrent] = useState<string>();
  const [source, setSource] = useState<KnowledgeCitation>();
  const [error, setError] = useState("");
  if (!assistantId) return null;
  const refs = new Map([...text.matchAll(citation)].map((m) => [m[1]!, m[2]!]));
  if (!refs.size) return null;
  const open = async (reference: string) => {
    if (current === reference) {
      setCurrent(undefined);
      return;
    }
    setCurrent(reference);
    setSource(undefined);
    setError("");
    try {
      if (!window.eco) throw new Error(moriOperatorUiText("桌面连接不可用。"));
      setSource(await window.eco.moriKnowledgeCitation(messageId, reference, assistantId));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  const start = source ? (source.start ?? 0) - source.offset : 0;
  const end = source ? (source.end ?? 0) - source.offset : 0;
  return (
    <div style={{ marginBlock: 8, fontSize: 12 }}>
      {[...refs].map(([ref, title]) => (
        <button
          key={ref}
          type="button"
          aria-expanded={current === ref}
          style={{
            color: "inherit",
            border: "1px solid currentColor",
            cursor: "pointer",
            background: "transparent",
            borderRadius: 6,
            padding: "3px 7px",
            margin: "0 6px 4px 0",
          }}
          disabled={!!current && !source && !error}
          onClick={() => void open(ref)}
        >
          {title}
        </button>
      ))}
      {current &&
        (error ? (
          <div role="alert"><UserFacingErrorText error={error} /></div>
        ) : source ? (
          <div
            style={{
              maxHeight: 300,
              overflow: "auto",
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
              padding: 10,
              lineHeight: 1.65,
            }}
          >
            {source.content.slice(0, start)}
            <mark
              ref={(el) => {
                if (el?.parentElement)
                  el.parentElement.scrollTop =
                    el.getBoundingClientRect().top -
                    el.parentElement.getBoundingClientRect().top +
                    el.parentElement.scrollTop -
                    48;
              }}
            >
              {source.content.slice(start, end)}
            </mark>
            {source.content.slice(end)}
          </div>
        ) : (
          moriOperatorUiText("正在读取原文…")
        ))}
    </div>
  );
}
