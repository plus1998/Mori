import { i18n } from "./i18n";
import { getUserFacingError as present, type UserFacingErrorOptions } from "../shared/user-facing-error";

export { redactErrorDetails, unwrapIpcErrorMessage } from "../shared/user-facing-error";
export type { UserFacingError, UserFacingErrorOptions, UserErrorCategory } from "../shared/user-facing-error";

/** Renderer-specific locale binding. All classification and redaction is shared. */
export function getUserFacingError(error: unknown, options: UserFacingErrorOptions = {}) {
  return present(error, { ...options, translate: options.translate ?? (key => i18n.t(key)) });
}

export function formatUserFacingError(error: unknown, options?: UserFacingErrorOptions): string {
  return getUserFacingError(error, options).message;
}
