import type { ReactNode } from "react";

type ConnectionCardProps = {
  name: "Tailscale" | "Supabase";
  description: string;
  controls: ReactNode;
  status: string;
  tone?: "online" | "pending" | "error" | "offline";
  action?: ReactNode;
  children?: ReactNode;
};

export function ConnectionCard({
  name, description, controls, status, tone = "offline", action, children,
}: ConnectionCardProps) {
  return (
    <section className="cs-channel" aria-label={name}>
      <div className="cs-channel-head">
        <div className="cs-channel-brand">
          {name === "Tailscale" ? (
            <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
              {[4, 12, 20].map(y => [4, 12, 20].map(x =>
                <circle key={x} cx={x} cy={y} r="3.1" opacity={y === 12 || (x === 12 && y === 20) ? 1 : .25} />,
              ))}
            </svg>
          ) : (
            <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#24b47e" d="M11 10h10a1 1 0 0 1 .77 1.64l-10 11.6a.85.85 0 0 1-1.5-.59Z" />
              <path fill="#3ecf8e" d="M13 14H3a1 1 0 0 1-.77-1.64l10-11.6a.85.85 0 0 1 1.5.59Z" />
            </svg>
          )}
          <h2>{name}</h2>
        </div>
        <div className="cs-channel-controls">{controls}</div>
      </div>
      <p className="cs-channel-description">{description}</p>
      <div className="cs-channel-footer">
        <span role="status" className="cs-channel-status" data-tone={tone}>{status}</span>
        {action}
      </div>
      {children}
    </section>
  );
}
