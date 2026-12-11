import { recordStoreEvent } from "@/lib/profile-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const ownOrigin = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if ((origin && origin !== ownOrigin) || request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Cross-site analytics request rejected." }, { status: 403 });
  }
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.startsWith("application/json")) return Response.json({ ok: true });
    const payload = await request.json() as Record<string, unknown>;
    await recordStoreEvent({ ...payload, request });
  } catch {
    // Analytics must never block the profile experience.
  }
  return Response.json({ ok: true });
}
