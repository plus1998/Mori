import type { ComponentPropsWithRef, ReactNode, RefObject } from "react";

export interface ConversationWorkspaceLayoutOptions {
  hasWorkspacePanel: boolean;
  cardsDocked: boolean;
  feedPanelLayout: boolean;
}

export function ConversationWorkspaceLayout({
  layout,
  header,
  overlay,
  topbar,
  children,
  belowConversation,
  scrollBodyRef,
  className,
  inactive = false,
  inert = inactive,
  label,
}: {
  layout: ConversationWorkspaceLayoutOptions;
  header: ReactNode;
  overlay?: ReactNode;
  topbar?: "solid" | "clear" | undefined;
  children: ReactNode;
  belowConversation?: ReactNode;
  scrollBodyRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  inactive?: boolean;
  inert?: boolean;
  label?: string;
}) {
  return (
    <div
      role={label ? "region" : undefined}
      aria-label={label}
      aria-hidden={inert || undefined}
      inert={inert || undefined}
      className={[
        "codex-main-scroll",
        className,
        inactive && "is-inactive-project-conversation",
        layout.hasWorkspacePanel && "has-workspace-panel",
        layout.cardsDocked && "is-workspace-cards-docked",
        layout.feedPanelLayout && "is-feed-panel-layout",
        topbar && `is-topbar-${topbar}`,
      ].filter(Boolean).join(" ")}
    >
      {header}
      {overlay}
      <div className="codex-main-left-column">
        <div ref={scrollBodyRef} className="codex-main-scroll-body">{children}</div>
        {belowConversation}
      </div>
    </div>
  );
}

export function ConversationChatShell({
  landing = false,
  className,
  ...props
}: ComponentPropsWithRef<"div"> & { landing?: boolean }) {
  return (
    <div {...props}
      className={["codex-chat-shell", landing ? "is-landing" : "is-conversation", className].filter(Boolean).join(" ")} />
  );
}
