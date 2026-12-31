import { UserFacingErrorText } from "./UserFacingErrorText";
import { Check, Link2, Loader2, QrCode, ShieldCheck, SlidersHorizontal, Smartphone, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConnectionCard } from "./ConnectionCard";
import { Switch } from "./components/Switch";
import "./tailscale-panel.css";

import type { TailscaleSnapshot as Snapshot, TailscaleAction as Action } from "../shared/tailscale-control";

export function TailscalePanel({ control }: { control: (action: Action, deviceId?: string) => Promise<Snapshot> }) {
  const { t } = useTranslation();
  const [state, setState] = useState<Snapshot | null>(null);
  const [invite, setInvite] = useState<Snapshot["invitation"]>();
  const [managing, setManaging] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);
  const enabled = Boolean(state?.enabled);
  const connected = state?.connected ?? 0;
  const label = enabled ? t("settings.center.tailscale.stop") : t("settings.center.tailscale.start");
  const status = connected > 0
    ? t("settings.center.tailscale.active", { count: connected })
    : t("settings.center.tailscale.waiting");
  const devices = state?.devices ?? [];
  const update = useCallback(async (action: Action, deviceId?: string) => {
    const id = ++request.current;
    if (action !== "status") setBusy(true);
    try {
      let next = await control(action, deviceId);
      if ((action === "start" || action === "configure") && !next.devices.length && next.listening) next = await control("pair");
      if (id !== request.current) {
        if (next.invitation) await control("cancel", next.invitation.id);
        return;
      }
      setState(next);
      if (action === "configure") setEditing(false);
      if (next.invitation) setInvite(next.invitation);
      if (!next.enabled) setInvite(undefined);
      setError(next.error ?? "");
    } catch (cause) {
      if (id === request.current) setError(String(cause));
    } finally {
      if (action !== "status") setBusy(false);
    }
  }, [control]);

  useEffect(() => {
    void update("status");
    return () => { request.current++; };
  }, [update]);
  useEffect(() => {
    if (!invite) return;
    return () => { void control("cancel", invite.id).catch(console.error); };
  }, [control, invite]);
  const polling = enabled || !state || Boolean(state.error);
  const displayError = !error ? "" :
    error.includes("TS_INVALID_ADDRESS") ? t("settings.center.tailscale.invalidAddress") :
    error.includes("TS_NOT_LOCAL") ? t("settings.center.tailscale.notLocal") :
    error.includes("TS_DNS_FAILED") ? t("settings.center.tailscale.dnsFailed") :
    error.includes("EADDRINUSE") ? t("settings.center.tailscale.portBusy") :
    error.includes("Tailscale CLI not found") ? t("settings.center.tailscale.missing") :
    error.includes("Tailscale is not connected") ? t("settings.center.tailscale.offline") :
    error.includes("unlocked system keyring") ? t("settings.center.tailscale.locked") : error;
  useEffect(() => {
    if (busy || editing || !polling) return;
    const timer = window.setInterval(() => void update("status"), invite || managing ? 1200 : 4000);
    return () => window.clearInterval(timer);
  }, [busy, editing, polling, managing, invite, update]);

  return (
    <ConnectionCard
      name="Tailscale"
      description={t("settings.center.tailscale.detail")}
      status={!state ? t("common.loading") : !enabled ? t("settings.center.status.disabled")
        : !state.listening ? t("settings.center.status.disconnected") : status}
      tone={connected ? "online" : enabled ? "pending" : "offline"}
      controls={
        <>
          {busy && <Loader2 className="cs-spin" size={15} />}
          <button className="cs-icon-btn" type="button" disabled={busy || !state}
            title={t("settings.center.tailscale.address")} aria-label={t("settings.center.tailscale.address")}
            onClick={() => setEditing(true)}><SlidersHorizontal size={16} /></button>
          {devices.length > 0 && (
            <button className="cs-icon-btn" type="button" onClick={() => setManaging(true)}
              title={t("settings.center.tailscale.devices")} aria-label={t("settings.center.tailscale.devices")}>
              <Smartphone size={16} />
            </button>
          )}
          <Switch checked={enabled} disabled={busy || !state} aria-label={label} title={label}
            onCheckedChange={on => void update(on ? "start" : "stop")} />
        </>
      }
      action={state?.listening ? (
        <button type="button" className="cs-channel-action" disabled={busy} onClick={() => void update("pair")}>
          <QrCode size={15} />{t("settings.center.pairPhone")}
        </button>
      ) : (
        <button type="button" className="cs-channel-action" disabled={busy || !state} onClick={() => setEditing(true)}>
          {t("settings.center.tailscale.manual")}
        </button>
      )}
    >
      {error && !editing && <p className="cs-error" role="alert"><UserFacingErrorText error={displayError} /></p>}
      {editing && state && (
        <AddressDialog state={state} busy={busy} error={displayError}
          clearError={() => setError("")}
          save={value => void update("configure", value)}
          onClose={() => { setEditing(false); setError(state.error ?? ""); }} />
      )}
      {invite && (
        <PairingDialog qr={invite.qr} paired={state?.claimed === invite.id} expired={state?.pending !== invite.id}
          refresh={() => void update("pair")} status={status} error={displayError} onClose={() => setInvite(undefined)} />
      )}
      {managing && (
        <DeviceDialog devices={devices} error={displayError} busy={busy}
          revoke={id => void update("revoke", id)} onClose={() => setManaging(false)} />
      )}
    </ConnectionCard>
  );
}

function AddressDialog({ state, busy, error, clearError, save, onClose }: {
  state: Snapshot; busy: boolean; error: string; clearError: () => void; save: (value: string) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [manual, setManual] = useState(Boolean(state.manualAddress) || !state.listening);
  const [address, setAddress] = useState(state.manualAddress || state.endpoint?.host || "");
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} className="ts-dialog" aria-labelledby="ts-address"
      onKeyDown={event => event.stopPropagation()}
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={event => { if (!busy && event.target === event.currentTarget) onClose(); }}>
      <form className="ts-content ts-address" onSubmit={event => {
        event.preventDefault();
        if (!busy && (!manual || address.trim())) save(manual ? address.trim() : "");
      }}>
        <h2 id="ts-address" className="cs-sheet-title">{t("settings.center.tailscale.address")}</h2>
        <div className="ts-modes" role="group" aria-labelledby="ts-address">
          {[false, true].map(mode => (
            <button key={String(mode)} type="button" disabled={busy} aria-pressed={manual === mode}
              onClick={() => { setManual(mode); clearError(); }}>
              {t(mode ? "settings.center.tailscale.manual" : "settings.center.tailscale.auto")}
            </button>
          ))}
        </div>
        {manual && (
          <label className="ts-field">
            {t("settings.center.tailscale.addressLabel")}
            <input className="cs-input" value={address} maxLength={254} autoComplete="off" spellCheck={false}
              placeholder="100.86.12.34 / mac.tail1234.ts.net" disabled={busy}
              onChange={event => { setAddress(event.target.value); clearError(); }} />
          </label>
        )}
        <p className="ts-guide">{t(manual ? "settings.center.tailscale.manualHint" : "settings.center.tailscale.autoHint")}</p>
        {state.endpoint && <div className="ts-current">
          <span>{t("settings.center.tailscale.current")}</span>
          <code>{state.endpoint.host}:{state.endpoint.port}</code>
          {state.endpoint.dns && <code>{state.endpoint.dns}</code>}
        </div>}
        {error && <p className="cs-error" role="alert"><UserFacingErrorText error={error} /></p>}
        <div className="ts-actions">
          <button type="button" className="cs-btn cs-btn--ghost" disabled={busy} onClick={onClose}>{t("common.cancel")}</button>
          <button type="submit" className="cs-btn cs-btn--accent" disabled={busy || (manual && !address.trim())}>
            {busy && <Loader2 className="cs-spin" size={14} />}
            {t(state.listening ? "common.save" : "settings.center.tailscale.saveStart")}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function DeviceDialog({ devices, error, busy, revoke, onClose }: {
  devices: Snapshot["devices"]; error: string; busy: boolean; revoke: (id: string) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} className="ts-dialog" aria-labelledby="ts-devices" onCancel={onClose}
      onKeyDown={event => event.stopPropagation()} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="ts-content">
        <h2 id="ts-devices" className="cs-sheet-title">{t("settings.center.tailscale.devices")}</h2>
        <p className="ts-guide">{t("settings.center.tailscale.manageHint")}</p>
        {devices.map(device => (
          <div key={device.id} className="ts-device">
            <div>
              <strong>{device.name}</strong>
              <span className="ts-status" data-online={device.online}>
                {t(device.online ? "settings.center.online" : "settings.center.offline")} · {new Date(device.pairedAt).toLocaleString()}
              </span>
            </div>
            <button type="button" className="cs-channel-action" disabled={busy} onClick={() => {
              if (window.confirm(t("settings.center.tailscale.confirm", { name: device.name }))) revoke(device.id);
            }}>{t("settings.center.tailscale.revoke")}</button>
          </div>
        ))}
        {!devices.length && <span>{t("settings.center.tailscale.noDevices")}</span>}
        {error && <p className="cs-error" role="alert"><UserFacingErrorText error={error} /></p>}
        <button className="cs-btn cs-btn--block" type="button" onClick={onClose}>{t("common.done")}</button>
      </div>
    </dialog>
  );
}

function PairingDialog({ qr, paired, expired, refresh, status, error, onClose }: {
  expired: boolean;
  refresh: () => void;
  qr: string;
  paired: boolean;
  status: string;
  error: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => setCopy("idle"), [qr]);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} className="ts-dialog" aria-labelledby="ts-title"
      onCancel={onClose}
      onKeyDown={event => event.stopPropagation()}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="ts-content">
        <button type="button" className="cs-icon-btn ts-close" aria-label={t("common.close")} onClick={onClose}>
          <X size={17} />
        </button>
        {paired && <span className="ts-success"><Check size={26} /></span>}
        <h2 id="ts-title" className="cs-sheet-title" aria-live="polite">
          {t(paired ? "settings.center.tailscale.success" : "settings.center.tailscale.pair")}
        </h2>
        <p className="ts-guide">{t(paired ? "settings.center.tailscale.ready" : "settings.center.tailscale.scan")}</p>
        {!paired && expired && <button type="button" className="cs-btn" onClick={refresh}>{t("settings.center.tailscale.expired")}</button>}
        {!paired && !expired && <QRCodeSVG className="ts-qr" value={qr} size={228} marginSize={4} />}
        {!paired && !expired && (
          <button className="cs-channel-action" type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(qr); setCopy("copied"); }
            catch { setCopy("failed"); }
          }}>
            {copy === "copied" ? <Check size={15} /> : <Link2 size={15} />}
            {t(copy === "copied" ? "settings.center.tailscale.copied" :
              copy === "failed" ? "settings.center.tailscale.copyFailed" : "settings.center.tailscale.copy")}
          </button>
        )}
        <span className="ts-status" role="status" data-online={paired}>{status}</span>
        {error && <p className="cs-error" role="alert"><UserFacingErrorText error={error} /></p>}
        {paired ? (
          <button type="button" className="cs-btn cs-btn--accent cs-btn--block" onClick={onClose}>{t("common.done")}</button>
        ) : (
          <div className="ts-warning"><ShieldCheck size={16} />{t("settings.center.tailscale.private")}</div>
        )}
      </div>
    </dialog>
  );
}
