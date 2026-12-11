import { authorizeAdminApi } from "@/lib/admin";
import {
  createEventNfcEvent,
  removeEventNfcRecord,
  createEventNfcTag,
  createEventNfcTagBatch,
  getEventAdminSummary,
  listEventNfcEvents,
  normalizeEventCode,
  normalizeTagId,
  updateEventTag,
} from "@/lib/event-nfc";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await authorizeAdminApi(request);
  if (!auth.ok) return auth.response;
  try {
    const rawCode = new URL(request.url).searchParams.get("eventCode");
    if (!rawCode) return Response.json({ events: await listEventNfcEvents() }, { headers: { "Cache-Control": "no-store" } });
    const code = normalizeEventCode(rawCode);
    if (!code) return Response.json({ error: "Invalid event." }, { status: 400 });
    return Response.json(await getEventAdminSummary(code), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Event NFC data could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await authorizeAdminApi(request);
  if (!auth.ok) return auth.response;
  try {
    const body = await request.json() as Record<string, unknown>;
    const result = body.action === "create_event"
      ? await createEventNfcEvent(auth.user.email, body, request)
      : body.action === "create_tag"
        ? await createEventNfcTag(auth.user.email, body, request)
        : body.action === "create_tag_batch"
        ? await createEventNfcTagBatch(auth.user.email, body, request)
        : (() => { throw new Error("Unknown Event NFC action."); })();
    return Response.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Event NFC record could not be created." }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const auth = await authorizeAdminApi(request);
  if (!auth.ok) return auth.response;
  try {
    const body = await request.json() as Record<string, unknown>;
    const code = normalizeEventCode(String(body.eventCode ?? ""));
    const tag = normalizeTagId(String(body.tagId ?? ""));
    if (!code || !tag) throw new Error("Invalid event tag.");
    return Response.json(await updateEventTag(auth.user.email, code, tag, body, request), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Event NFC update failed." }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const auth = await authorizeAdminApi(request);
  if (!auth.ok) return auth.response;
  try { return Response.json(await removeEventNfcRecord(auth.user.email, await request.json(), request)); }
  catch (error) { return Response.json({error: error instanceof Error ? error.message : "Removal failed."}, {status:400}); }
}
