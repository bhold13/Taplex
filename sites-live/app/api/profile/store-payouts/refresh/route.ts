import { getTapLexUser } from "@/app/user-auth";
import { createPayoutOnboarding } from "@/app/api/profile/store-payouts/route";

export async function GET(request: Request) {
  const user = await getTapLexUser();
  if (!user) return Response.redirect(new URL("/login?return_to=%2Fdashboard", request.url), 303);
  const response = await createPayoutOnboarding(user, request);
  const data = await response.json() as { url?: string };
  return data.url ? Response.redirect(data.url, 303) : Response.redirect(new URL("/dashboard/payments?stripe=error", request.url), 303);
}
