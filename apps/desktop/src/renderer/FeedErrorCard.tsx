import { ChevronDown, CircleAlert } from "lucide-react";
import { formatUserFacingError, getUserFacingError, redactErrorDetails } from "./user-facing-error";
import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import "./FeedErrorCard.css";

interface FeedErrorCardProps {
  message: ReactNode;
  context?: ReactNode;
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
  title?: string;
}

export function FeedErrorCard({
  message,
  context,
  detail,
  actionLabel,
  onAction,
  title,
}: FeedErrorCardProps) {
  return (
    <section className="feed-error-card" role="alert" {...(title ? { title: formatUserFacingError(title) } : {})}>
      <CircleAlert className="feed-error-card-icon" size={16} strokeWidth={1.75} aria-hidden />
      <FeedErrorBody message={message} context={context} {...(detail !== undefined ? { detail } : {})} />
      {onAction && actionLabel ? (
        <button
          type="button"
          className="feed-error-card-retry"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onAction();
          }}
        >
          {actionLabel}
        </button>
      ) : null}
    </section>
  );
}

function FeedErrorBody({ message, context, detail }: Pick<FeedErrorCardProps, "message" | "context" | "detail">) {
  const { t } = useTranslation();
  const presentation = typeof message === "string" ? getUserFacingError(message, { translate: t }) : undefined;
  const diagnostic = [presentation?.detail, detail && redactErrorDetails(detail).slice(0, 1800)].filter(Boolean).filter((value, index, values) => values.indexOf(value) === index).join("\n");
  const copy = (
    <>
      {context ? <span className="feed-error-card-context">{context}</span> : null}
      <span className="feed-error-card-message">{presentation?.message ?? message}</span>
    </>
  );

  return (
    <>
      {diagnostic ? (
        <details className="feed-error-card-details">
          <summary className="feed-error-card-copy">
            {copy}
            <ChevronDown className="feed-error-card-disclosure" size={14} strokeWidth={2} aria-hidden />
          </summary>
          <pre className="feed-error-card-detail">{diagnostic}</pre>
        </details>
      ) : (
        <div className="feed-error-card-copy">{copy}</div>
      )}
    </>
  );
}
