import { getTapLexUser } from "@/app/user-auth";
import { ensureDatabaseSchema } from "@/lib/database";
import { getStripe, paymentsConfigured } from "@/lib/stripe";
import { requireDatabase } from "@/lib/runtime";
import { normalizeEmail } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getTapLexUser();
  if (!user) return Response.json({ error: "Sign in to manage payouts." }, { status: 401 });
  await ensureDatabaseSchema();
  const profile = await payoutProfile(user.email);
  if (!profile) return Response.json({ error: "Profile not found." }, { status: 404 });
  if (!profile.stripe_connected_account_id || !paymentsConfigured()) return Response.json({ status: "not_connected" });
  try {
    const account = await getStripe().v2.core.accounts.retrieve(profile.stripe_connected_account_id, { include: ["configuration.recipient"] });
    const status = payoutStatus(account);
    await saveStatus(profile.id, status);
    return Response.json({ status });
  } catch {
    return Response.json({ status: profile.stripe_payouts_status || "pending" });
  }
}

export async function POST(request: Request) {
  const user = await getTapLexUser();
  if (!user) return Response.json({ error: "Sign in to connect payouts." }, { status: 401 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Cross-site payout request rejected." }, { status: 403 });
  if (!paymentsConfigured()) return Response.json({ error: "TapLex payout onboarding is not active yet." }, { status: 503 });
  return createPayoutOnboarding(user, request);
}

export async function createPayoutOnboarding(user: { email: string }, request: Request) {
  await ensureDatabaseSchema();
  const profile = await payoutProfile(user.email);
  if (!profile) return Response.json({ error: "Profile not found." }, { status: 404 });
  try {
    const stripe = getStripe();
    let accountId = profile.stripe_connected_account_id;
    if (!accountId) {
      const account = await stripe.v2.core.accounts.create({
        contact_email: normalizeEmail(user.email),
        display_name: profile.display_name,
        dashboard: "full",
        defaults: { responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } },
        configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
        metadata: { taplexProfileId: profile.id, taplexHandle: profile.handle },
      });
      accountId = account.id;
      await requireDatabase().prepare("UPDATE profiles SET stripe_connected_account_id=?,stripe_payouts_status='pending',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(accountId, profile.id).run();
    }
    const publicOrigin = new URL(request.url).protocol === "https:" ? new URL(request.url).origin : "https://taplex.co";
    const accountLink = await stripe.v2.core.accountLinks.create({
        account: accountId,
        use_case: { type: "account_onboarding", account_onboarding: { configurations: ["recipient"], collection_options: { fields: "eventually_due", future_requirements: "include" }, refresh_url: `${publicOrigin}/api/profile/store-payouts/refresh`, return_url: `${publicOrigin}/dashboard/payments?stripe=returned` } },
    });
    return Response.json({ url: accountLink.url });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Stripe payout onboarding could not be started." }, { status: 400 });
  }
}

async function payoutProfile(ownerEmail: string) {
  return requireDatabase().prepare(`SELECT id,handle,display_name,stripe_connected_account_id,stripe_payouts_status FROM profiles WHERE owner_email=? LIMIT 1`).bind(normalizeEmail(ownerEmail)).first<{id:string;handle:string;display_name:string;stripe_connected_account_id:string|null;stripe_payouts_status:string}>();
}

function payoutStatus(account: any) {
  const transferStatus = account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status;
  const payoutsStatus = account.configuration?.recipient?.capabilities?.stripe_balance?.payouts?.status;
  return transferStatus === "active" && (!payoutsStatus || payoutsStatus === "active") ? "active" : "pending";
}

async function saveStatus(profileId: string, status: string) {
  await requireDatabase().prepare("UPDATE profiles SET stripe_payouts_status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(status, profileId).run();
}
