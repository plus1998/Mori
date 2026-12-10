import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ComposerReferencesMenu } from "../../src/renderer/ComposerReferencesMenu";
import { ComposerSkillsInput, type ComposerSkillsInputHandle } from "../../src/renderer/ComposerSkillsInput";
import { UserPromptBodyContent } from "../../src/renderer/UserPromptBodyContent";
import { useComposerReferences } from "../../src/renderer/use-composer-references";
import { type ComposerReference, composerReferenceToken } from "../../src/shared/composer-references";

const skills = new Map();
const references: [ComposerReference, ComposerReference, ...ComposerReference[]] = [
  { kind: "web", id: "browser-1", label: "第一个网页", detail: "https://example.com/" },
  { kind: "web", id: "browser-2", label: "第二个网页", detail: "https://example.org/" },
  { kind: "ssh", id: "ssh-1", label: "企微管理系统", detail: "root@8.138.129.96" },
  { kind: "ssh", id: "ssh-2", label: "活动系统", detail: "root@8.138.129.97" },
  { kind: "multi_agents", id: "team-1", label: "开发协作", detail: "独立会话 · 并发 2" },
];
Object.defineProperty(window, "eco", {
  value: { searchComposerReferences: async ({ kind }: { kind?: string }) => ({
    items: references.filter(reference => !kind || reference.kind === kind), hasMore: false,
  }) },
});

function ComposerReferencesFixture() {
  const [value, setValue] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<ComposerSkillsInputHandle>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const menu = useComposerReferences({
    browserScopeId: "",
    prompt: value,
    cursor,
    inputRef,
    onChange: setValue,
    onCursorChange: setCursor,
    capabilities: [],
    projects: [],
  });
  return (
    <div ref={anchorRef}>
      <ComposerSkillsInput
        ref={inputRef}
        value={value}
        onChange={setValue}
        skillsByName={skills}
        onCursorChange={setCursor}
        onKeyDown={menu.onKeyDown}
      />
      {menu.open ? (
        <ComposerReferencesMenu
          anchorRef={anchorRef}
          {...menu}
          onSelectedKindChange={menu.setSelectedKind}
          onActiveIndexChange={menu.setActiveIndex}
          onSelect={menu.select}
          onClose={menu.close}
        />
      ) : null}
      <button type="button" onClick={() => setValue(`${value}${composerReferenceToken(references[1])} `)}>
        Append second reference
      </button>
      <output data-testid="draft-value" hidden>
        {value}
      </output>
      <div data-testid="message-preview">
        <UserPromptBodyContent text={value} />
      </div>
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing fixture root");
createRoot(root).render(<ComposerReferencesFixture />);
