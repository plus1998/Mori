import { useTranslation } from "react-i18next";
import { formatUserFacingError } from "./user-facing-error";

/** Inline error-only text. Doesn't change DOM structure, status, or action behavior.
 * Use only for actual errors, never normal chat/Agent/tool output. */
export function UserFacingErrorText({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (error === undefined || error === null || error === false || error === "") return null;
  return <>{formatUserFacingError(error, { translate: t })}</>;
}
