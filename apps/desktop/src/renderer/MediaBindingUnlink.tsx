import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsButton } from "./components/SettingsControls";
import "./media-binding-unlink.css";

export function MediaBindingUnlink({
  label,
  description,
  busy,
  onConfirm,
}: {
  label?: string;
  description: string;
  busy: boolean;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const restoreFocus = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirming) cancel.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus();
    }
  }, [confirming]);

  const action = label ?? t("mediaCatalog.confirmUnlink");
  return confirming ? (
    <fieldset className="media-binding-confirmation" disabled={busy}>
      <legend>{description}</legend>
      <div className="media-binding-actions">
        <SettingsButton
          ref={cancel}
          onClick={() => {
            restoreFocus.current = true;
            setConfirming(false);
          }}
        >
          {t("common.cancel")}
        </SettingsButton>
        <SettingsButton variant="danger" onClick={onConfirm}>
          {action}
        </SettingsButton>
      </div>
    </fieldset>
  ) : (
    <SettingsButton ref={trigger} variant="ghost" disabled={busy} onClick={() => setConfirming(true)}>
      {action}
    </SettingsButton>
  );
}
