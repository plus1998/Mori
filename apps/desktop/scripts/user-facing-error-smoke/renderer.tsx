import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ComposerMainModelPicker } from "../../src/renderer/ComposerMainModelPicker";
import { i18n } from "../../src/renderer/i18n";
import { FeedErrorCard } from "../../src/renderer/FeedErrorCard";
import "../../src/renderer/styles.css";

function Fixture() {
  const anchor = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState("");
  return <div style={{ position: "fixed", inset: "auto 30px 30px", width: 520 }} ref={anchor}>
    <button id="zh" onClick={() => void i18n.changeLanguage("zh-CN")}>中文</button>
    <button id="en" onClick={() => void i18n.changeLanguage("en-US")}>English</button>
    <output id="selection">{selected}</output>
    <ComposerMainModelPicker
      anchorRef={anchor}
      coreKind="codex"
      purpose="assistant"
      includeOAuth={false}
      model={{ providerId: "openai", modelId: "fixture-existing", accountId: "fixture-account" }}
      onSelect={choice => setSelected(choice.modelId)}
    />
    <FeedErrorCard message="Error invoking remote method 'fixture:load': Error: net::ERR_PROXY_CONNECTION_FAILED" />
  </div>;
}
void i18n.changeLanguage("zh-CN").then(() => createRoot(document.getElementById("root")!).render(<Fixture />));
