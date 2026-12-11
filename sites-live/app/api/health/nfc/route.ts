import { authorizeAdminApi } from "@/lib/admin";
import { nfcHealthCheck } from "@/lib/nfc-health";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await authorizeAdminApi(request);
  if (!auth.ok) return auth.response;
  try {
    const health = await nfcHealthCheck();
    return Response.json(health, { status: health.status === "ok" ? 200 : 503, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ status: "unavailable", application: "running", database: "unreachable" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
