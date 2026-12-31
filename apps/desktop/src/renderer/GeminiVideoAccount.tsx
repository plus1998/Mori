import { UserFacingErrorText } from "./UserFacingErrorText";
import { ExternalLink, Plus, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AntigravityAccountView } from "../shared/ipc";
import { isCloakBrowserReadyForAccount, useCloakBrowserState } from "./cloakbrowser-store";
import { CloakBrowserSetupDialog } from "./components/CloakBrowserSetupDialog";
import { SettingsButton, SettingsSelect } from "./components/SettingsControls";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";

export function GeminiVideoAccount({
  boundId,
  disabled,
  bind,
  refresh,
}: {
  boundId: string;
  disabled: boolean;
  bind(id: string): Promise<void>;
  refresh(): Promise<void>;
}) {
  const { t } = useTranslation();
  function desktop() {
    if (!window.eco) throw new Error(t("settings.video.desktopOnly"));
    return window.eco;
  }
  const [accounts, setAccounts] = useState<AntigravityAccountView[]>([]);
  const [selected, setSelected] = useState(boundId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [setup, setSetup] = useState<AntigravityAccountView>();
  const { status, preferences } = useCloakBrowserState();
  const current = accounts.find((a) => a.id === selected);
  const locked = busy || disabled;
  useEffect(() => {
    const api = window.eco;
    if (!api) return;
    let active = true;
    void api
      .listAntigravityAccounts()
      .then((list) => {
        if (!active) return;
        setAccounts(list);
        setSelected((id) => (list.some((a) => a.id === id) ? id : (list[0]?.id ?? "")));
      })
      .catch((err) => setError(String(err)));
    const remove = api.onAntigravityWebSessionChanged(({ accountId, webHasSession }) => {
      setAccounts((items) => items.map((a) => (a.id === accountId ? { ...a, webHasSession } : a)));
      if (accountId === boundId) void refresh().catch((err) => setError(String(err)));
    });
    return () => {
      active = false;
      remove();
    };
  }, [boundId, refresh]);

  async function run(work: () => Promise<void>) {
    if (locked) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function login(existing?: AntigravityAccountView) {
    void run(async () => {
      const api = desktop();
      let account = existing;
      if (!account) {
        const names = new Set(accounts.map((a) => a.name));
        let index = 1;
        while (names.has("Gemini Web " + index)) index++;
        const created = await api.saveAntigravityAccount({
          name: "Gemini Web " + index,
          proxyMode: "system",
        });
        account = created;
        setAccounts((prev) => [...prev, created]);
        setSelected(account.id);
      }
      if (!isCloakBrowserReadyForAccount(status, preferences, "antigravity", account.id)) {
        setSetup(account);
        return;
      }
      await api.openAntigravityWeb(account.id, "cloakbrowser");
    });
  }
  return (
    <>
      <SettingsGroup>
        <SettingsRow
          label={t("video.webAccount")}
          description={t("video.webAccountHint")}
          stackControlOnNarrow
          control={(props) => (
            <div className="video-account-controls">
              {accounts.length > 0 && (
                <SettingsSelect
                  {...props}
                  variant="inline"
                  value={selected}
                  disabled={locked}
                  onValueChange={setSelected}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </SettingsSelect>
              )}
              <SettingsButton disabled={locked} onClick={() => login()}>
                <Plus size={14} />
                {t("video.newWebAccount")}
              </SettingsButton>
            </div>
          )}
        />
        {current && (
          <SettingsRow
            label={t(
              current.webHasSession === undefined
                ? "settings.openaiAccounts.webStatusUnknown"
                : current.webHasSession
                  ? "settings.openaiAccounts.webLoggedIn"
                  : "settings.openaiAccounts.webNotLoggedIn",
            )}
            description={current.id === boundId ? t("video.webBound") : t("video.webSelectHint")}
            stackControlOnNarrow
            control={() => (
              <div className="video-account-controls">
                <SettingsButton disabled={locked} onClick={() => login(current)}>
                  <ExternalLink size={14} />
                  {t(current.webHasSession ? "video.webOpen" : "video.webSignIn")}
                </SettingsButton>
                <SettingsButton
                  disabled={locked}
                  onClick={() =>
                    void run(async () => {
                      const webHasSession = await desktop().refreshAntigravityWebSession(current.id);
                      setAccounts((items) =>
                        items.map((a) => (a.id === current.id ? { ...a, webHasSession } : a)),
                      );
                      await refresh();
                    })
                  }
                >
                  <RefreshCw size={14} />
                  {t("video.webCheck")}
                </SettingsButton>
                {current.id !== boundId && (
                  <SettingsButton
                    variant="primary"
                    disabled={locked || !current.webHasSession}
                    onClick={() => void run(() => bind(current.id))}
                  >
                    {t("video.webBind")}
                  </SettingsButton>
                )}
              </div>
            )}
          />
        )}
      </SettingsGroup>
      {error && <p role="alert"><UserFacingErrorText error={error} /></p>}
      {setup && (
        <CloakBrowserSetupDialog
          provider="antigravity"
          account={setup}
          onClose={() => setSetup(undefined)}
          onReadyToOpen={() => desktop().openAntigravityWeb(setup.id, "cloakbrowser")}
        />
      )}
    </>
  );
}
