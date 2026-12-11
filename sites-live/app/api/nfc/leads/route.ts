import { capturePublicNfcLead } from "@/lib/nfc-analytics";

export async function POST(request: Request) {
  try {
    const body = await request.json() as Record<string, unknown>;
    return Response.json(await capturePublicNfcLead(body, request), { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Your signup could not be saved.";
    const status = /Cross-site/i.test(message) ? 403 : /too many/i.test(message) ? 429 : 400;
    return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
