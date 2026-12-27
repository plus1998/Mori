import { useEffect, useState } from "react";
import type { PromptImageAttachment } from "../shared/ipc";
import { readPromptImageData } from "./composer-attachments";

export function usePromptImageData(
  { contentRef, mediaType, data }: PromptImageAttachment,
  contextKey: string | undefined,
) {
  const [loaded, setLoaded] = useState<{ contextKey: string; contentRef: string; data?: string }>();
  useEffect(() => {
    if (data || !contentRef || !contextKey) return;
    const readChunk = window.eco?.readPromptImageChunk;
    if (!readChunk) {
      setLoaded({ contextKey, contentRef });
      return;
    }
    let current = true;
    void readPromptImageData({ contentRef, mediaType, contextKey, readChunk }).then(
      (result) => { if (current) setLoaded({ contextKey, contentRef, data: result.data }); },
      () => { if (current) setLoaded({ contextKey, contentRef }); },
    );
    return () => { current = false; };
  }, [contentRef, contextKey, data, mediaType]);

  const resolved = loaded?.contentRef === contentRef && loaded?.contextKey === contextKey ? loaded : undefined;
  return {
    data: data || resolved?.data,
    loading: Boolean(!data && contentRef && contextKey && !resolved),
  };
}
