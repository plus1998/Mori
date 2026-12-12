import { sha256Hex } from "../_shared/crypto.ts";
import { handleCors } from "../_shared/cors.ts";
import { requireOwnedDevice } from "../_shared/devices.ts";
import {
  errorResponse,
  HttpError,
  json,
  readJsonObject,
  requireMethod,
  requireString,
} from "../_shared/http.ts";
import {
  createServiceClient,
  requireAuthSession,
} from "../_shared/supabase.ts";
import { type ApnsTarget, requireApnsConfiguration, sendApns } from "./apns.ts";

type Admin = ReturnType<typeof createServiceClient>;
type Phase = "running" | "waiting" | "completed" | "interrupted";
type Activity = ApnsTarget & {
  binding_id: string;
  activity_id: string;
  thread_id: string;
  activity_token: string | null;
  device_token: string | null;
  language: "zh" | "en";
  notify_completion: boolean;
  pending_id: string | null;
  last_alert_id: string | null;
  phase: Phase;
  sent_at: string | null;
};

const table = "mobile_live_activities";
const settingsTable = "mobile_live_activity_settings";
const validHarnesses = new Set([
  "claude",
  "codex",
  "pi",
  "cursor",
  "antigravity",
]);

type Binding = { id: string; mobile_device_id: string };

type Settings = ApnsTarget & {
  mobile_device_id: string;
  mobile_session_id: string;
  start_token: string;
  device_token: string | null;
  language: "en" | "zh";
  notify_completion: boolean;
  show_title: boolean;
};

function activityPhase(body: Record<string, unknown>): Phase {
  const value = requireString(body, "phase");
  if (
    value === "running" || value === "waiting" || value === "completed" ||
    value === "interrupted"
  ) return value;
  throw new HttpError(400, "Invalid activity phase.", "invalid_phase");
}

function pushToken(body: Record<string, unknown>, key: string): string {
  const value = requireString(body, key);
  if (!/^(?:[0-9a-f]{2}){16,256}$/.test(value)) {
    throw new HttpError(400, "Invalid push token.", "invalid_push_token");
  }
  return value;
}

function activityId(body: Record<string, unknown>, key = "activityId"): string {
  const value = requireString(body, key);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new HttpError(
      400,
      "Invalid activity identifier.",
      "invalid_activity_id",
    );
  }
  return value;
}

async function liveBindings(
  admin: Admin,
  userId: string,
  desktopId: string,
  mobileId?: string,
) {
  let query = admin.from("device_bindings")
    .select(
      "id, mobile_device_id, mobile:devices!device_bindings_mobile_device_id_fkey!inner(disabled_at)",
    )
    .eq("user_id", userId)
    .eq("desktop_device_id", desktopId)
    .is("revoked_at", null)
    .is("mobile.disabled_at", null);
  if (mobileId) query = query.eq("mobile_device_id", mobileId);
  const { data, error } = await query;
  if (error) throw error;
  return data as Binding[];
}

async function deliver(
  admin: Admin,
  activity: Activity,
  desktopId: string,
  phase: Phase,
  pendingId: string | null,
) {
  if (!activity.activity_token) return;
  const now = Math.floor(Date.now() / 1000);
  const terminal = phase === "completed" || phase === "interrupted";
  const phaseChanged = activity.phase !== phase ||
    activity.pending_id !== pendingId;
  const alertId = phase === "waiting" && pendingId
    ? "waiting:" + pendingId
    : terminal && (phase === "interrupted" || activity.notify_completion)
    ? phase
    : null;
  const needsAlert = activity.device_token && alertId &&
    activity.last_alert_id !== alertId;
  const recentlySent = activity.sent_at &&
    now - Date.parse(activity.sent_at) / 1000 < 55;
  if (!terminal && !phaseChanged && !needsAlert && recentlySent) return;

  // Keep the activity state current even when the optional banner needs retrying.
  if (phaseChanged || (terminal ? !activity.sent_at : !recentlySent)) {
    const delivery = await sendApns(
      activity,
      activity.activity_token,
      "liveactivity",
      {
        aps: {
          timestamp: now,
          event: terminal ? "end" : "update",
          "content-state": { phase, updatedAt: now },
          ...(terminal
            ? { "dismissal-date": now + 90 }
            : { "stale-date": now + 120 }),
        },
      },
    );
    if (delivery === "unregistered") {
      const { error } = await admin.from(table).delete()
        .eq("binding_id", activity.binding_id).eq(
          "activity_id",
          activity.activity_id,
        )
        .eq("activity_token", activity.activity_token);
      if (error) throw error;
      return;
    }
    const { error } = await admin.from(table)
      .update({
        phase,
        pending_id: pendingId,
        sent_at: new Date().toISOString(),
      })
      .eq("binding_id", activity.binding_id).eq(
        "activity_id",
        activity.activity_id,
      )
      .eq("activity_token", activity.activity_token);
    if (error) throw error;
  }

  if (needsAlert) {
    const zh = activity.language === "zh";
    const message = phase === "waiting"
      ? zh ? "有一项操作需要确认" : "Your input is needed"
      : phase === "completed"
      ? zh ? "任务已完成" : "Task complete"
      : zh
      ? "任务运行中断"
      : "Task interrupted";
    const result = await sendApns(activity, activity.device_token!, "alert", {
      aps: { alert: { title: "Mori", body: message }, sound: "default" },
      moriThreadId: activity.thread_id,
      moriDesktopId: desktopId,
    }, activity.activity_id.slice(0, 64));
    const { error } = await admin.from(table).update({
      last_alert_id: alertId,
      ...(result === "unregistered" ? { device_token: null } : {}),
    }).eq("binding_id", activity.binding_id).eq(
      "activity_id",
      activity.activity_id,
    );
    if (error) throw error;
  }

  if (terminal) {
    const { error } = await admin.from(table).delete()
      .eq("binding_id", activity.binding_id).eq(
        "activity_id",
        activity.activity_id,
      );
    if (error) throw error;
  }
}

async function startActivities(
  admin: Admin,
  bindings: Binding[],
  desktopId: string,
  body: Record<string, unknown>,
) {
  const threadId = requireString(body, "threadId");
  if (threadId.length > 128) {
    throw new HttpError(400, "Invalid thread identifier.", "invalid_thread");
  }
  const startedAt = Number(body.startedAt);
  const now = Math.floor(Date.now() / 1000);
  if (
    !Number.isInteger(startedAt) || startedAt > now + 60 ||
    startedAt < now - 120
  ) return;
  const phase = activityPhase(body);
  if (phase !== "running" && phase !== "waiting") return;
  const pendingId = phase === "waiting" && typeof body.pendingId === "string" &&
      body.pendingId.length <= 512
    ? body.pendingId
    : null;
  const harness = typeof body.harness === "string" &&
      validHarnesses.has(body.harness)
    ? body.harness
    : undefined;
  const { data, error } = await admin.from(settingsTable).select().in(
    "mobile_device_id",
    bindings.map((binding) => binding.mobile_device_id),
  );
  if (error) throw error;
  if (!data.length) return;
  requireApnsConfiguration();

  await Promise.all((data as Settings[]).map(async (setting) => {
    const binding = bindings.find((item) =>
      item.mobile_device_id === setting.mobile_device_id
    )!;
    const { error: cleanupError } = await admin.from(table).delete()
      .eq("mobile_device_id", setting.mobile_device_id)
      .or(
        `expires_at.lt.${new Date().toISOString()},start_deadline.lt.${
          new Date().toISOString()
        }`,
      );
    if (cleanupError) throw cleanupError;

    const id = crypto.randomUUID();
    const key = Array.from(
      crypto.getRandomValues(new Uint8Array(32)),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const { error: claimError } = await admin.from(table).insert(
      {
        binding_id: binding.id,
        mobile_device_id: setting.mobile_device_id,
        mobile_session_id: setting.mobile_session_id,
        activity_id: id,
        thread_id: threadId,
        activity_token: null,
        upload_key_hash: await sha256Hex(key),
        start_deadline: new Date((now + 120) * 1000).toISOString(),
        device_token: setting.device_token,
        bundle_id: setting.bundle_id,
        environment: setting.environment,
        language: setting.language,
        notify_completion: setting.notify_completion,
        phase,
        pending_id: pendingId,
        last_alert_id: pendingId ? "waiting:" + pendingId : null,
      },
    );
    if (claimError?.code === "23505" || claimError?.code === "23503") return;
    if (claimError) throw claimError;

    const delivery = await sendApns(
      setting,
      setting.start_token,
      "liveactivity",
      {
        aps: {
          timestamp: now,
          event: "start",
          "stale-date": now + 120,
          "attributes-type": "MoriActivityAttributes",
          attributes: {
            ...(setting.show_title && typeof body.title === "string"
              ? { title: body.title.slice(0, 100) }
              : {}),
            ...(harness ? { harness } : {}),
            threadId,
            desktopId,
            language: setting.language,
            startedAt,
            remoteId: id,
            uploadKey: key,
          },
          "content-state": { phase, updatedAt: now },
          alert: {
            title: "Mori",
            body: setting.language === "zh" ? "任务已开始" : "Task started",
          },
        },
      },
      id,
      "10",
    );
    if (delivery === "unregistered") {
      const { error } = await admin.from(table).delete().eq("activity_id", id);
      if (error) throw error;
    }
  }));
}

Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;

  try {
    requireMethod(req, "POST");
    const auth = await requireAuthSession(req);
    const body = await readJsonObject(req);
    const action = requireString(body, "action");
    const admin = createServiceClient();
    const desktopId = requireString(body, "desktopId");
    const desktopRequest = action === "list" || action === "publish" ||
      action === "auto-start";
    const mobileId = desktopRequest
      ? undefined
      : requireString(body, "mobileId");
    await requireOwnedDevice(admin, {
      userId: auth.user.id,
      deviceId: mobileId ?? desktopId,
      deviceSecret: requireString(body, "deviceSecret"),
      kind: desktopRequest ? "desktop" : "mobile",
    });
    const bindings = await liveBindings(
      admin,
      auth.user.id,
      desktopId,
      mobileId,
    );
    if (desktopRequest) {
      if (bindings.length === 0) return json({ activities: [] });
      if (action === "auto-start") {
        await startActivities(admin, bindings, desktopId, body);
        return json({ ok: true });
      }
      const { data, error } = await admin.from(table).select()
        .in("binding_id", bindings.map((binding) => binding.id)).gt(
          "expires_at",
          new Date().toISOString(),
        )
        .not("activity_token", "is", null);
      if (error) throw error;
      const activities = data as Activity[];
      if (action === "list") {
        const { count, error: settingsError } = await admin.from(settingsTable)
          .select("mobile_device_id", { count: "exact", head: true })
          .in(
            "mobile_device_id",
            bindings.map((binding) => binding.mobile_device_id),
          ).eq("show_title", true);
        if (settingsError) throw settingsError;
        return json({
          showTitles: (count ?? 0) > 0,
          activities: activities.map((row) => ({
            threadId: row.thread_id,
            activityId: row.activity_id,
          })),
        });
      }
      const thread = requireString(body, "threadId");
      const phase = activityPhase(body);
      const pending =
        phase === "waiting" && typeof body.pendingId === "string" &&
          body.pendingId.length <= 512
          ? body.pendingId
          : null;
      const id = activityId(body);
      await Promise.all(
        activities.filter((row) =>
          row.thread_id === thread && row.activity_id === id
        )
          .map((row) => deliver(admin, row, desktopId, phase, pending)),
      );
      return json({ ok: true });
    }

    if (bindings.length !== 1) {
      throw new HttpError(
        403,
        "The desktop is not paired.",
        "binding_required",
      );
    }
    const bindingId = bindings[0].id;
    if (!auth.sessionId) {
      throw new HttpError(
        401,
        "A signed-in device session is required.",
        "session_required",
      );
    }
    if (action === "settings") {
      const { data, error } = await admin.from(settingsTable)
        .select("mobile_device_id, device_token, notify_completion").eq(
          "mobile_device_id",
          mobileId,
        ).maybeSingle();
      if (error) throw error;
      return json({
        enabled: data !== null,
        notify: data?.device_token != null,
        notifyCompletion: data?.notify_completion === true,
      });
    }
    if (action === "disable") {
      const { error } = await admin.from(settingsTable).delete().eq(
        "mobile_device_id",
        mobileId,
      );
      if (error) throw error;
      const { error: activityError } = await admin.from(table).delete().eq(
        "mobile_device_id",
        mobileId,
      );
      if (activityError) throw activityError;
      return json({ ok: true });
    }
    if (action === "stop") {
      const { error } = await admin.from(table).delete()
        .eq("binding_id", bindingId).eq("activity_id", activityId(body));
      if (error) throw error;
      return json({ ok: true });
    }
    if (action !== "enable" && action !== "refresh-start-token") {
      throw new HttpError(400, "Invalid action.", "invalid_action");
    }
    if (action === "refresh-start-token") {
      const { error } = await admin.from(settingsTable).update({
        start_token: pushToken(body, "startToken"),
        ...(body.deviceToken == null
          ? {}
          : { device_token: pushToken(body, "deviceToken") }),
      }).eq("mobile_device_id", mobileId).eq(
        "mobile_session_id",
        auth.sessionId,
      );
      if (error) throw error;
      return json({ ok: true });
    }

    requireApnsConfiguration();
    const bundleId = requireString(body, "bundleId");
    const environment = requireString(body, "environment");
    if (
      !["com.plus.ecoding", "com.plus.ecoding.dev"].includes(bundleId) ||
      !["development", "production"].includes(environment)
    ) {
      throw new HttpError(
        400,
        "Invalid APNs topic or environment.",
        "invalid_apns_target",
      );
    }
    const { error } = await admin.from(settingsTable).upsert({
      mobile_device_id: mobileId,
      mobile_session_id: auth.sessionId,
      start_token: pushToken(body, "startToken"),
      device_token: body.deviceToken == null
        ? null
        : pushToken(body, "deviceToken"),
      bundle_id: bundleId,
      environment,
      language: body.language === "zh" ? "zh" : "en",
      notify_completion: body.notifyCompletion === true,
      show_title: body.showTitle === true,
    }, { onConflict: "mobile_device_id" });
    if (error) throw error;
    return json({ ok: true });
  } catch (error) {
    if (error instanceof HttpError) return errorResponse(error);
    const code = (error as { code?: unknown } | null)?.code;
    console.error(
      "Mobile Live Activity request failed",
      typeof code === "string" ? code : "internal",
    );
    return json({
      error: "Mobile Live Activity request failed.",
      code: "internal",
    }, 500);
  }
});
