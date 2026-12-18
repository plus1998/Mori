import { handleShare } from "./handler.ts";
Deno.serve(async (req) => {
  const response = await handleShare(req);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
});
