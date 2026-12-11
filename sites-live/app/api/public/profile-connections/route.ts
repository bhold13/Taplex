import { ContactInputError, recordProfileContactView, submitProfileContact } from "@/lib/profile-contacts";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const requestOrigin = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if ((origin && origin !== requestOrigin) || request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Cross-site request rejected." }, { status: 403 });
  }
  if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) {
    return Response.json({ error: "Invalid contact request." }, { status: 415 });
  }
  try {
    const body = await request.json() as Record<string, unknown>;
    if (body.action === "view") {
      await recordProfileContactView(String(body.profileId ?? ""), body.source, request);
      return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    }
    const result = await submitProfileContact(request, body);
    return Response.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (!(error instanceof ContactInputError)) console.error("Public contact exchange failed", error);
    const status = error instanceof ContactInputError ? error.status : 500;
    const message = error instanceof ContactInputError ? error.message : "Your information could not be shared securely.";
    return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
