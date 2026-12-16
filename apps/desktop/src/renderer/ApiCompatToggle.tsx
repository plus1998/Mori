import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  API_COMPAT_THEME,
  normalizeUpstreamApiCompat,
  toggleUpstreamApiCompat,
  UPSTREAM_API_COMPAT_OPTIONS,
  type UpstreamApiCompat,
} from "../shared/api-compat";

import { useTranslation } from "react-i18next";
import { protocolIcon } from "./EndpointCompatSelect";

interface ApiCompatToggleProps {
  /** Runtime may still carry legacy `openai`; normalized before render. */
  value: UpstreamApiCompat | string | undefined;
  onChange: (value: UpstreamApiCompat) => void;
  /** When set, limits cycling to supported endpoint surfaces (e.g. provider presets). */
  getNextCompat?: ((current: UpstreamApiCompat) => UpstreamApiCompat) | undefined;
  disabled?: boolean | undefined;
}

function apiCompatOption(value: UpstreamApiCompat | string | undefined) {
  const normalized = normalizeUpstreamApiCompat(value);
  return UPSTREAM_API_COMPAT_OPTIONS.find((option) => option.value === normalized);
}

export function ApiCompatToggle({ value, onChange, getNextCompat, disabled }: ApiCompatToggleProps) {
  const { t, i18n } = useTranslation();
  const wrapRef = useRef<HTMLSpanElement>(null);
  const [hovered, setHovered] = useState(false);
  const [tooltipPos, setTooltipPos] = useState({ top: 0, left: 0 });

  const normalizedValue = normalizeUpstreamApiCompat(value);
  const nextValue = getNextCompat
    ? getNextCompat(normalizedValue)
    : toggleUpstreamApiCompat(normalizedValue);
  const currentOption = apiCompatOption(normalizedValue);
  const nextOption = apiCompatOption(nextValue);
  const currentLabel = currentOption?.label ?? API_COMPAT_THEME[normalizedValue].label;
  const nextLabel = nextOption?.label ?? API_COMPAT_THEME[nextValue].label;
  const shortLabel = API_COMPAT_THEME[normalizedValue]?.label ?? normalizedValue;

  const updateTooltipPosition = useCallback(() => {
    const el = wrapRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    setTooltipPos({
      top: rect.bottom + 8,
      left: rect.left + rect.width / 2,
    });
  }, []);

  const showTooltip = useCallback(() => {
    updateTooltipPosition();
    setHovered(true);
  }, [updateTooltipPosition]);

  const hideTooltip = useCallback(() => {
    setHovered(false);
  }, []);

  const tooltip =
    hovered &&
    createPortal(
      <span
        className="api-compat-toggle-tooltip"
        role="tooltip"
        style={{
          position: "fixed",
          top: tooltipPos.top,
          left: tooltipPos.left,
          transform: "translateX(-50%)",
        }}
      >
        <span className="api-compat-toggle-tooltip-line">
          <strong>{t("candidateModels.currentProtocol")}</strong>
          {currentLabel}
        </span>
        {i18n.language.startsWith("zh") && currentOption?.hint ? (
          <span className="api-compat-toggle-tooltip-line api-compat-toggle-tooltip-hint">
            {currentOption.hint}
          </span>
        ) : null}
        <span className="api-compat-toggle-tooltip-line api-compat-toggle-tooltip-action">
          {t("candidateModels.switchProtocol", { protocol: nextLabel })}
        </span>
      </span>,
      document.body,
    );

  return (
    <>
      <span
        ref={wrapRef}
        className="api-compat-toggle-wrap"
        onMouseEnter={showTooltip}
        onMouseLeave={hideTooltip}
        onFocus={showTooltip}
        onBlur={hideTooltip}
      >
        <button
          type="button"
          className={`api-compat-tag api-compat-tag--${normalizedValue.replace(/_/g, "-")}`}
          disabled={disabled}
          aria-label={[currentLabel, t("candidateModels.switchProtocol", { protocol: nextLabel })].join(", ")}
          onClick={() => onChange(nextValue)}
        >
          <img
            className="api-compat-tag-icon"
            src={protocolIcon(normalizedValue)}
            alt=""
            aria-hidden="true"
            loading="lazy"
            decoding="async"
          />
          <span className="api-compat-tag-label">{shortLabel}</span>
        </button>
      </span>
      {tooltip}
    </>
  );
}
