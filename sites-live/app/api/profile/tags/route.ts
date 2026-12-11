import { authorizeProfileApi } from "@/lib/profile-auth";
import { beginOwnerNfcTransfer, disconnectOwnedNfcProduct, getOwnedNfcProducts, reconnectOwnedNfcProduct, setOwnerNfcStatus } from "@/lib/nfc";
import { getOwnedNfcAnalytics, getOwnedNfcLeads } from "@/lib/nfc-analytics";
import { saveOwnerNfcDestination } from "@/lib/nfc-experiences";
import { listOwnerProfiles } from "@/lib/profiles";
import { listOwnerExperiences } from "@/lib/experiences";

export async function GET(request: Request) {
  const auth = await authorizeProfileApi(request);
  if (!auth.ok) return auth.response;
  try {
    const url = new URL(request.url);
    const unitId = url.searchParams.get("unitId");
    if (unitId && url.searchParams.get("analytics") === "1") {
      const analytics = await getOwnedNfcAnalytics(auth.user.email, unitId, url.searchParams.get("from"), url.searchParams.get("to"));
      if (url.searchParams.get("export") === "csv") return csvResponse(analytics);
      return Response.json({ analytics }, { headers: { "Cache-Control": "no-store" } });
    }
    if (unitId && url.searchParams.get("leads") === "1") {
      return Response.json({ leads: await getOwnedNfcLeads(auth.user.email, unitId) }, { headers: { "Cache-Control": "no-store" } });
    }
    const [products, profiles, experiences] = await Promise.all([getOwnedNfcProducts(auth.user.email, request), listOwnerProfiles(auth.user.email), listOwnerExperiences(auth.user.email)]);
    return Response.json({ products, profiles, experiences }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Your TapLex products could not be loaded.";
    return Response.json({ error: /do not own/i.test(message) ? "You do not own that TapLex product." : "Your TapLex products could not be loaded." }, { status: /do not own/i.test(message) ? 403 : 500 });
  }
}

export async function POST(request: Request) {
  const auth = await authorizeProfileApi(request);
  if (!auth.ok) return auth.response;
  try {
    const body = await request.json() as Record<string, unknown>;
    const result = body.action === "transfer"
      ? await beginOwnerNfcTransfer(body.unitId, auth.user.email, body.recipientEmail, request)
      : body.action === "disconnect"
        ? await disconnectOwnedNfcProduct(body.unitId, auth.user, body.confirmation, request)
      : body.action === "connect_profile"
        ? await reconnectOwnedNfcProduct(body.unitId, auth.user.email, body.profileId, request)
      : body.action === "set_destination"
        ? await saveOwnerNfcDestination(body.unitId, auth.user.email, body, request)
      : ["activate", "freeze", "disable"].includes(String(body.action))
        ? await setOwnerNfcStatus(body.unitId, auth.user.email, body.action, request)
        : (() => { throw new Error("Unknown product action."); })();
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Product action could not be completed.";
    return Response.json({ error: message }, { status: /do not own/i.test(message) ? 403 : 400 });
  }
}

function csvResponse(analytics: Awaited<ReturnType<typeof getOwnedNfcAnalytics>>) {
  const rows: string[][] = [["section", "date_or_type", "count"]];
  for (const row of analytics.daily as Array<Record<string, unknown>>) rows.push(["taps_by_day", String(row.day ?? ""), String(row.taps ?? 0)]);
  for (const row of analytics.conversions as Array<Record<string, unknown>>) rows.push(["conversion", String(row.event_type ?? ""), String(row.total ?? 0)]);
  for (const row of analytics.leads as Array<Record<string, unknown>>) rows.push(["lead", String(row.channel ?? ""), String(row.total ?? 0)]);
  const csv = rows.map((row) => row.map((value) => `"${value.replace(/"/g, '""')}"`).join(",")).join("\r\n");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="taplex-nfc-analytics-${analytics.unitId}.csv"`, "Cache-Control": "private, no-store" } });
}
