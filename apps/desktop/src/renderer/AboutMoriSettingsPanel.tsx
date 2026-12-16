import { ArrowDown, ArrowRight, ChevronDown, ExternalLink, FolderGit2, Shapes, Workflow } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { SettingsPage, SettingsSection } from "./components/SettingsPage";
import { GatewayArchitectureDiagram } from "./GatewayArchitectureDiagram";
import { ABOUT_MORI_ANCHORS, type AboutMoriChapter, type AboutMoriLocation } from "./settings-about-mori";
import "./about-mori-settings.css";

const CAPABILITIES = [
  { id: "projects", Icon: FolderGit2 },
  { id: "tools", Icon: Workflow },
  { id: "media", Icon: Shapes },
] as const;

const ACP_STEPS = [
  { id: "connect", methods: "initialize" },
  { id: "session", methods: "session/new · session/load" },
  { id: "stream", methods: "session/prompt · session/update" },
  { id: "permissions", methods: "session/request_permission" },
] as const;

export function AboutMoriSettingsPanel({ location }: { location?: AboutMoriLocation | undefined }) {
  const { t } = useTranslation();
  const capabilities = useRef<HTMLSpanElement>(null);
  const architecture = useRef<HTMLSpanElement>(null);
  const acp = useRef<HTMLSpanElement>(null);
  const gatewayDetails = useRef<HTMLDetailsElement>(null);

  const goTo = useCallback((chapter: AboutMoriChapter) => {
    const focus = { capabilities, architecture, acp }[chapter].current;
    focus?.focus({ preventScroll: true });
    focus?.scrollIntoView({ block: "start", behavior: "auto" });
  }, []);

  useEffect(() => {
    if (!location) return;
    if (location.expandGateway && gatewayDetails.current) gatewayDetails.current.open = true;
    goTo(location.chapter);
  }, [location, goTo]);

  return (
    <SettingsPage
      className="about-mori-settings"
      title={t("settings.aboutMori")}
      description={t("settings.aboutMori.intro")}
    >
      <nav className="about-mori-contents" aria-label={t("settings.aboutMori.contents")}>
        {(["capabilities", "architecture", "acp"] as const).map((chapter) => (
          <a
            key={chapter}
            href={`#${ABOUT_MORI_ANCHORS[chapter]}`}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              goTo(chapter);
            }}
          >
            {t(`settings.aboutMori.${chapter}`)} <ArrowDown size={12} aria-hidden />
          </a>
        ))}
      </nav>

      <SettingsSection
        title={
          <span
            id={ABOUT_MORI_ANCHORS.capabilities}
            ref={capabilities}
            className="about-mori-section-anchor"
            tabIndex={-1}
          >
            {t("settings.aboutMori.capabilities")}
          </span>
        }
      >
        <ul className="about-mori-capabilities">
          {CAPABILITIES.map(({ id, Icon }) => (
            <li key={id}>
              <Icon size={17} aria-hidden />
              <div>
                <h3>{t(`settings.aboutMori.feature.${id}`)}</h3>
                <p>{t(`settings.aboutMori.feature.${id}Desc`)}</p>
              </div>
            </li>
          ))}
        </ul>
      </SettingsSection>

      <SettingsSection
        title={
          <span
            id={ABOUT_MORI_ANCHORS.architecture}
            ref={architecture}
            className="about-mori-section-anchor"
            tabIndex={-1}
          >
            {t("settings.aboutMori.architecture")}
          </span>
        }
      >
        <div className="about-mori-architecture">
          <div className="about-mori-architecture-layer">
            <h3>{t("settings.aboutMori.local")}</h3>
            <ol className="about-mori-architecture-flow">
              <li>
                <strong>{t("settings.aboutMori.flow.ui")}</strong>
                <span>{t("settings.aboutMori.flow.uiDesc")}</span>
              </li>
              <li>
                <ArrowRight size={15} className="about-mori-flow-arrow" aria-hidden />
                <strong>{t("settings.aboutMori.flow.host")}</strong>
                <span>{t("settings.aboutMori.flow.hostDesc")}</span>
              </li>
              <li>
                <ArrowRight size={15} className="about-mori-flow-arrow" aria-hidden />
                <strong>{t("settings.aboutMori.flow.runtime")}</strong>
                <span>{t("settings.aboutMori.flow.runtimeDesc")}</span>
              </li>
            </ol>
          </div>
          <div className="about-mori-architecture-layer about-mori-architecture-outside">
            <h3>{t("settings.aboutMori.outside")}</h3>
            <p>{t("settings.aboutMori.outsideDesc")}</p>
          </div>
        </div>
        <details id="gateway-tabpanel-architecture" ref={gatewayDetails} className="about-mori-disclosure">
          <summary id="gateway-tab-architecture">
            {t("settings.aboutMori.gatewayDetails")}
            <ChevronDown size={15} aria-hidden />
          </summary>
          <GatewayArchitectureDiagram />
        </details>
      </SettingsSection>

      <SettingsSection
        title={
          <span id={ABOUT_MORI_ANCHORS.acp} ref={acp} className="about-mori-section-anchor" tabIndex={-1}>
            {t("settings.aboutMori.acp")}
          </span>
        }
      >
        <p className="about-mori-acp-intro">{t("settings.aboutMori.acpIntro")}</p>
        <ol className="about-mori-acp-steps">
          {ACP_STEPS.map(({ id, methods }) => (
            <li key={id}>
              <h3>{t(`settings.aboutMori.acp.${id}`)}</h3>
              <code>{methods}</code>
              <p>{t(`settings.aboutMori.acp.${id}Desc`)}</p>
            </li>
          ))}
        </ol>
        <div className="about-mori-acp-boundary">
          <p>{t("settings.aboutMori.acpLimit")}</p>
          <a href="https://agentclientprotocol.com/protocol/v1/overview" target="_blank" rel="noreferrer">
            {t("settings.aboutMori.acpSpec")} <ExternalLink size={12} aria-hidden />
          </a>
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
