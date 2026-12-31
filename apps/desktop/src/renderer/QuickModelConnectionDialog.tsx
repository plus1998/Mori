import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ChatApiCompat } from "../shared/api-compat";
import { FirstRunAccessFlow } from "./FirstRunAccessFlow";
import "./quick-model-connection.css";

/** The ordinary chat uses exactly the same account-connection flow as first
 * run. Closing this modal never completes a first-run marker or selects a new
 * model for the current conversation. */
export function QuickModelConnectionDialog({
  defaultProtocol, onClose, onConnected,
}: {
  defaultProtocol: ChatApiCompat;
  onClose: () => void;
  onConnected: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const inside = useRef(false);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);
  return <dialog ref={dialog} className="quick-model-connection-dialog"
    aria-label={t("firstRun.accessQuestion")}
    onCancel={event => {
      // The nested flow owns cancellation of its exact authorization attempt.
      // At its home page there is no in-flight login to abandon.
      event.preventDefault();
      if (!inside.current) onClose();
    }}>
    <FirstRunAccessFlow defaultProtocol={defaultProtocol} homeBack
      onBack={onClose} onConnected={onConnected}
      onModeChange={value => { inside.current = value; }} />
  </dialog>;
}
