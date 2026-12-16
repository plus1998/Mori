import { useId } from "react";
import { useTranslation } from "react-i18next";
import { AGENT_CORE_META } from "./gateway-core-meta";
import "./gateway-architecture.css";

const HARNESS_ORDER = ["pi", "codex", "claude"] as const;
const GATEWAY_PROTOCOLS = ["/v1/responses", "/v1/messages", "/v1/chat/completions"] as const;
const UPSTREAM_PROTOCOLS = ["Anthropic Messages", "OpenAI Responses", "Chat Completions"] as const;

/** SDK Bridge is loopback; the separate outbound leg may reach external providers. */
export function GatewayArchitectureDiagram() {
  const { t } = useTranslation();
  const titleId = useId();

  return (
    <figure className="gateway-arch" aria-labelledby={titleId}>
      <h3 id={titleId} className="gateway-arch-diagram-title">
        {t("settings.aboutMori.gateway.title")}
      </h3>
      <div className="gateway-arch-agents">
        {HARNESS_ORDER.map((core) => (
          <div className="gateway-arch-agent" key={core}>
            <img className="gateway-arch-agent-icon" src={AGENT_CORE_META[core].icon} alt="" aria-hidden />
            <span className="gateway-arch-agent-name">{AGENT_CORE_META[core].name}</span>
            <code className="gateway-arch-agent-protocol">
              {core === "pi"
                ? t("settings.aboutMori.gateway.modelProtocol")
                : core === "codex"
                  ? "/v1/responses"
                  : "/v1/messages"}
            </code>
          </div>
        ))}
      </div>

      <svg className="gateway-arch-converge" viewBox="0 0 300 46" aria-hidden="true" focusable="false">
        <g fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round">
          <path d="M48 0V24" />
          <path d="M150 0V24" />
          <path d="M252 0V24" />
          <path d="M48 24H252" />
          <path d="M150 24V38" />
        </g>
        <path d="M150 46l-4.5-8h9z" fill="currentColor" />
      </svg>

      <div className="gateway-arch-core">
        <div className="gateway-arch-core-head">
          <span className="gateway-arch-core-title">{t("settings.aboutMori.gateway.core")}</span>
          <span className="gateway-arch-core-address">{t("settings.aboutMori.gateway.loopback")}</span>
        </div>
        <span className="gateway-arch-core-label">{t("settings.aboutMori.gateway.protocols")}</span>
        <ul className="gateway-arch-core-protocols">
          {GATEWAY_PROTOCOLS.map((protocol) => (
            <li key={protocol}>
              <code>{protocol}</code>
            </li>
          ))}
        </ul>
        <div className="gateway-arch-core-credential">
          <span className="gateway-arch-core-credential-label">
            {t("settings.aboutMori.gateway.credentials")}
          </span>
          <span className="gateway-arch-core-credential-value">
            {t("settings.aboutMori.gateway.credentialsValue")}
          </span>
        </div>
      </div>

      <div className="gateway-arch-outbound">
        <span className="gateway-arch-outbound-chip">
          <span className="gateway-arch-outbound-title">{t("settings.aboutMori.gateway.outbound")}</span>
          <span className="gateway-arch-outbound-hint">{t("settings.aboutMori.gateway.outboundHint")}</span>
        </span>
      </div>

      <div className="gateway-arch-upstream">
        <span className="gateway-arch-upstream-title">{t("settings.aboutMori.gateway.upstream")}</span>
        <ul className="gateway-arch-upstream-list">
          {UPSTREAM_PROTOCOLS.map((protocol) => (
            <li key={protocol}>{protocol}</li>
          ))}
        </ul>
        <span className="gateway-arch-upstream-hint">{t("settings.aboutMori.gateway.upstreamHint")}</span>
      </div>

      <figcaption className="gateway-arch-notes">
        <ul>
          <li>{t("settings.aboutMori.gateway.noteLoopback")}</li>
          <li>{t("settings.aboutMori.gateway.noteProtocol")}</li>
          <li>{t("settings.aboutMori.gateway.independentProtocol")}</li>
        </ul>
        <div className="gateway-arch-accounts">
          <h3>{t("settings.aboutMori.gateway.accountsTitle")}</h3>
          <section className="gateway-arch-account">
            <h4>{t("settings.models.tab.openaiAccounts")}</h4>
            <p>{t("settings.aboutMori.gateway.login")}</p>
            <p>{t("settings.aboutMori.gateway.loginLimits")}</p>
          </section>
          <section className="gateway-arch-account">
            <h4>{t("settings.models.tab.chatgptAccounts")}</h4>
            <p>{t("settings.aboutMori.gateway.oauth")}</p>
          </section>
          <section className="gateway-arch-account">
            <h4>{t("settings.aboutMori.gateway.customTitle")}</h4>
            <p>{t("settings.aboutMori.gateway.custom")}</p>
          </section>
        </div>
      </figcaption>
    </figure>
  );
}
