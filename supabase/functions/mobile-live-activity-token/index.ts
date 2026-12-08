import { sha256Hex } from "../_shared/crypto.ts";
import {
  errorResponse,
  HttpError,
  json,
  readJsonObject,
  requireMethod,
  requireString,
} from "../_shared/http.ts";
import { createServiceClient } from "../_shared/supabase.ts";

Deno.serve(async (request) => {
  try {
    requireMethod(request, "POST");
    const body = await readJsonObject(request);
    const key = requireString(body, "key");
    const id = requireString(body, "id");
    const token = requireString(body, "token");
    if (
      !/^[0-9a-f]{64}$/.test(key) || !/^[0-9a-f-]{36}$/.test(id) ||
      !/^(?:[0-9a-f]{2}){16,256}$/.test(token)
    ) {
      throw new HttpError(
        400,
        "Invalid activity registration.",
        "invalid_request",
      );
    }
    // This capability only replaces the update token of one already reserved activity.
    const { data, error } = await createServiceClient().from(
      "mobile_live_activities",
    )
      .update({ activity_token: token, start_deadline: null })
      .eq("activity_id", id)
      .eq("upload_key_hash", await sha256Hex(key))
      .gt("expires_at", new Date().toISOString())
      .select("activity_id").maybeSingle();
    if (error) {
      throw new HttpError(
        500,
        "Could not register the activity token.",
        "token_update_failed",
      );
    }
    if (!data) {
      throw new HttpError(
        404,
        "The activity registration expired.",
        "activity_not_found",
      );
    }
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
});
