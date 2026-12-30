import type { I18nKey } from "../shared/i18n-catalogs";
import { moriOperatorUiKey } from "../shared/mori-operator-ui-i18n";
import { i18n } from "./i18n";

export function moriOperatorUiText(text: string, values?: Readonly<Record<string, string | number | boolean | undefined>>): string {
  return i18n.t(moriOperatorUiKey(text) as I18nKey, {defaultValue:text, ...values});
}
