import type {
  ChatGptSubscriptionAccountView,
  ChatGptSubscriptionLogin,
} from "./chatgpt-subscription-service";

type AuthorizationResult =
  | { success: true; account: ChatGptSubscriptionAccountView }
  | { success: false; message: string };
type AuthorizationAttempt = {
  login: ChatGptSubscriptionLogin;
  settled: Promise<void>;
};

export class ChatGptSubscriptionAuthorization {
  private readonly attempts = new Map<string, Promise<AuthorizationAttempt>>();

  constructor(
    private readonly beginLogin: (
      accountId: string,
      options: { includeAccountHints: boolean },
    ) => Promise<ChatGptSubscriptionLogin>,
    private readonly openExternal: (url: string) => Promise<void>,
    private readonly onResult: (result: AuthorizationResult) => void,
  ) {}

  async link(accountId: string): Promise<string> {
    return (await this.getAttempt(accountId)).login.authorizationUrl;
  }

  async open(accountId: string): Promise<void> {
    const url = await this.link(accountId);
    // No Electron window, browser account/session or proxy configuration.
    // An OS-browser failure leaves the same link copyable.
    await this.openExternal(url);
  }

  async cancel(accountId: string): Promise<void> {
    const attempt = await this.attempts.get(accountId)?.catch(() => undefined);
    if (!attempt) return;
    attempt.login.cancel();
    await attempt.settled.catch(() => {});
  }

  private getAttempt(accountId: string): Promise<AuthorizationAttempt> {
    const existing = this.attempts.get(accountId);
    if (existing) return existing;
    const clear = () => {
      if (this.attempts.get(accountId) === opening) this.attempts.delete(accountId);
    };
    // Copy and open share one expiring PKCE attempt, without ID-token or login hints
    // in the clipboard/default browser. The caller never supplies the URL.
    const opening = this.beginLogin(accountId, { includeAccountHints: false }).then(
      (login) => {
        const settled = login.result.then(
          (account) => this.onResult({ success: true, account }),
          (error: unknown) => this.onResult({
            success: false,
            message: error instanceof Error ? error.message : String(error),
          }),
        ).finally(clear);
        void settled.catch(() => {});
        return { login, settled };
      },
      (error) => {
        clear();
        throw error;
      },
    );
    this.attempts.set(accountId, opening);
    return opening;
  }
}
