import type Stripe from "stripe";
import { requireDatabase, runtimeEnv } from "@/lib/runtime";
import { getStripe } from "@/lib/stripe";
import { ensureDatabaseSchema } from "@/lib/database";
import { expirePaidProBySubscription, unlockPaidPro } from "@/lib/profiles";
import { recordStoreEvent } from "@/lib/profile-store";
import { recordVerifiedNfcPurchase } from "@/lib/nfc-analytics";
import { confirmAssetBooking, expireBookingBySession } from "@/lib/assets";
import { processMembershipWebhook } from "@/lib/membership-commerce";

type WebhookCartItem = { id: string; quantity: number; variant?: string };

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const signature = request.headers.get("stripe-signature");
  const webhookSecret = runtimeEnv.STRIPE_WEBHOOK_SECRET?.trim();
  if (!signature || !webhookSecret?.startsWith("whsec_")) return new Response("Webhook unavailable", { status: 503 });

  const payload = await request.text();
  let event: Stripe.Event;
  try {
    event = await getStripe().webhooks.constructEventAsync(
      payload,
      signature,
      webhookSecret,
      300,
      (await import("stripe")).default.createSubtleCryptoProvider(),
    );
  } catch {
    return new Response("Invalid signature", { status: 400 });
  }

  await ensureDatabaseSchema();
  // Membership fulfillment is atomic and idempotent. Process before the legacy
  // claim so a transient failure remains retryable on Stripe's next delivery.
  try { if(await processMembershipWebhook(event))return Response.json({received:true}); }
  catch(error){console.error("Membership webhook retry required",error);return new Response("Membership processing temporarily unavailable",{status:500});}
  const claimed=await requireDatabase().prepare("INSERT OR IGNORE INTO stripe_webhook_events(id,event_type) VALUES(?,?)").bind(event.id,event.type).run();
  if((claimed.meta.changes??0)<1)return Response.json({received:true,duplicate:true});

  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const session = event.data.object;
    if (session.payment_status === "paid" || event.type === "checkout.session.async_payment_succeeded") {
      if (session.metadata?.source === "taplex-asset-booking") {
        await confirmAssetBooking(session.id);
      } else if (session.metadata?.source === "taplex-pro") {
        await recordPaidProSubscription(session);
      } else {
        await recordPaidOrder(session);
      }
    }
  }
  if(event.type==="checkout.session.expired"&&event.data.object.metadata?.source==="taplex-asset-booking")await expireBookingBySession(event.data.object.id);
  if (event.type === "customer.subscription.updated") {
    await syncSubscription(event.data.object);
  }
  if (event.type === "customer.subscription.deleted") {
    await cancelSubscription(event.data.object);
  }

  return Response.json({ received: true });
}

async function recordPaidProSubscription(session: Stripe.Checkout.Session) {
  const ownerEmail = session.metadata?.ownerEmail?.trim().toLowerCase();
  const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
  if (!ownerEmail || !subscriptionId) return;

  let subscription: Stripe.Subscription | null = null;
  try {
    subscription = await getStripe().subscriptions.retrieve(subscriptionId);
  } catch {
    subscription = null;
  }

  await unlockPaidPro({
    ownerEmail,
    stripeCustomerId: typeof session.customer === "string" ? session.customer : session.customer?.id ?? null,
    stripeSubscriptionId: subscriptionId,
    expiresAt: subscriptionPeriodEnd(subscription) ?? fallbackProExpiry(session.metadata?.proPlan),
  });
}

async function syncSubscription(subscription: Stripe.Subscription) {
  const subscriptionId = subscription.id;
  const ownerEmail = subscription.metadata?.ownerEmail?.trim().toLowerCase();
  if (!subscriptionId) return;

  if (["active", "trialing", "past_due"].includes(subscription.status)) {
    if (!ownerEmail) return;
    await unlockPaidPro({
      ownerEmail,
      stripeCustomerId: typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id ?? null,
      stripeSubscriptionId: subscriptionId,
      expiresAt: subscriptionPeriodEnd(subscription) ?? fallbackProExpiry(subscription.metadata?.proPlan),
    });
    return;
  }

  if (["canceled", "unpaid", "incomplete_expired"].includes(subscription.status)) {
    await expirePaidProBySubscription(subscriptionId);
  }
}

async function cancelSubscription(subscription: Stripe.Subscription) {
  if (subscription.id) await expirePaidProBySubscription(subscription.id);
}

function subscriptionPeriodEnd(subscription: Stripe.Subscription | null) {
  const currentPeriodEnd = (subscription as unknown as { current_period_end?: number } | null)?.current_period_end;
  return typeof currentPeriodEnd === "number" ? new Date(currentPeriodEnd * 1000).toISOString() : null;
}

function fallbackProExpiry(plan: unknown) {
  const days = plan === "yearly" ? 366 : 31;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

async function recordPaidOrder(session: Stripe.Checkout.Session) {
  await ensureDatabaseSchema();
  const cartJson = session.metadata?.cart ?? "[]";
  let cart: WebhookCartItem[];
  try {
    const parsed = JSON.parse(cartJson) as unknown;
    if (!Array.isArray(parsed)) return;
    cart = parsed.filter((item): item is WebhookCartItem => {
      if (!item || typeof item !== "object") return false;
      const value = item as Partial<WebhookCartItem>;
      return typeof value.id === "string" && /^[0-9a-f-]{36}$/.test(value.id) && Number.isInteger(value.quantity) && Number(value.quantity) > 0;
    });
  } catch {
    return;
  }

  const db = requireDatabase();
  const inserted = await db.prepare(`
    INSERT OR IGNORE INTO orders
      (id, checkout_session_id, status, amount_total, currency, customer_email, cart_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  `).bind(
    crypto.randomUUID(),
    session.id,
    session.payment_status,
    session.amount_total ?? 0,
    session.currency ?? "usd",
    session.customer_details?.email ?? null,
    cartJson,
  ).run();

  if ((inserted.meta.changes ?? 0) < 1 || cart.length < 1) return;

  await db.batch(cart.map((item) => db.prepare(`
    UPDATE products
    SET inventory = CASE WHEN track_inventory = 1 THEN MAX(0, inventory - ?) ELSE inventory END,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).bind(item.quantity, item.id)));

  if (session.metadata?.profileHandle) {
    await recordStoreEvent({
      profileHandle: session.metadata.profileHandle,
      eventType: "conversion",
      revenueCents: session.amount_total ?? 0,
    });
  }
  await recordVerifiedNfcPurchase(session.metadata?.nfcResolverToken, session.id, session.amount_total ?? 0);
  await reserveNfcForPaidOrder({
    orderId: session.id,
    purchaserEmail: session.customer_details?.email ?? null,
    cart,
  });
}

async function reserveNfcForPaidOrder(input: { orderId: string; purchaserEmail: string | null; cart: WebhookCartItem[] }) {
  const db = requireDatabase();
  for (const item of input.cart) {
    const product = await db.prepare("SELECT name,nfc_reserve_required FROM products WHERE id=? LIMIT 1")
      .bind(item.id)
      .first<{ name: string; nfc_reserve_required: number }>();
    if (!product?.nfc_reserve_required) continue;
    const color = wristbandColor(item.variant ?? "") || wristbandColor(product.name);
    const available = await db.prepare(`SELECT u.id
      FROM nfc_units u JOIN nfc_batches b ON b.id=u.batch_id
      WHERE u.status='inventory' AND u.owner_user_id IS NULL
        AND LOWER(b.product_type) LIKE '%wristband%'
        AND (?='' OR LOWER(b.color) LIKE ? OR LOWER(u.serial_number) LIKE ?)
      ORDER BY u.created_at ASC LIMIT ?`)
      .bind(color, `%${color}%`, `%${color}%`, item.quantity)
      .all<{ id: string }>();
    const units = available.results ?? [];
    if (!units.length) continue;
    await db.batch(units.map((unit) => db.prepare(`UPDATE nfc_units SET
      status='unclaimed',order_id=?,purchaser_email=?,updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND status='inventory' AND owner_user_id IS NULL`)
      .bind(input.orderId, input.purchaserEmail, unit.id)));
  }
}

function wristbandColor(value: string) {
  const normalized = value.toLowerCase();
  return ["black", "blue", "gray", "grey", "pink", "purple"].find((color) => normalized.includes(color)) ?? "";
}
