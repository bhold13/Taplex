import { inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { products } from "@/db/schema";
import { getStripe, paymentsConfigured } from "@/lib/stripe";
import { ensureDatabaseSchema } from "@/lib/database";
import { productImageUrl, OFFICIAL_TAPLEX_PRODUCT_IDS } from "@/lib/catalog";
import { requireDatabase, runtimeEnv } from "@/lib/runtime";
import { verifiedNfcAttributionToken } from "@/lib/nfc-analytics";

type CartItemInput = { productId?: unknown; quantity?: unknown; variant?: unknown; fulfillment?: unknown };

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const ownOrigin = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if ((origin && origin !== ownOrigin) || request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Cross-site checkout request rejected." }, { status: 403 });
  }

  if (!paymentsConfigured()) {
    return Response.json({ error: "Secure card checkout is being connected. Please use the Instagram order option for now." }, { status: 503 });
  }

  try {
    await ensureDatabaseSchema();
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.startsWith("application/json")) return Response.json({ error: "Invalid checkout request." }, { status: 415 });

    const payload = await request.json() as { items?: CartItemInput[]; profileHandle?: unknown; nfcResolverToken?: unknown };
    const profileHandle = typeof payload.profileHandle === "string" && /^[a-z0-9_-]{2,30}$/i.test(payload.profileHandle) ? payload.profileHandle.toLowerCase() : "";
    const nfcResolverToken = await verifiedNfcAttributionToken(payload.nfcResolverToken);
    if (!Array.isArray(payload.items) || payload.items.length < 1 || payload.items.length > 8) {
      return Response.json({ error: "Choose between 1 and 8 products." }, { status: 400 });
    }

    const merged = new Map<string, { quantity: number; variant: string; fulfillment: "shipping" | "pickup" | "digital" }>();
    for (const item of payload.items) {
      const productId = typeof item.productId === "string" ? item.productId : "";
      const quantity = Number(item.quantity);
      if (!/^[0-9a-f-]{36}$/.test(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
        return Response.json({ error: "Invalid cart item." }, { status: 400 });
      }
      const variant = typeof item.variant === "string" ? item.variant.trim().slice(0, 80) : "";
      const fulfillment = item.fulfillment === "pickup" ? "pickup" : item.fulfillment === "digital" ? "digital" : "shipping";
      const current = merged.get(productId);
      merged.set(productId, { quantity: (current?.quantity ?? 0) + quantity, variant: current?.variant || variant, fulfillment: current?.fulfillment || fulfillment });
    }

    const ids = [...merged.keys()];
    const rows = await getDb().select().from(products).where(inArray(products.id, ids));
    const catalog = new Map(rows.map((product) => [product.id, product]));
    if (catalog.size !== ids.length) return Response.json({ error: "A selected product is no longer available." }, { status: 409 });

    const cart = ids.map((id) => {
      const product = catalog.get(id)!;
      if (product.productType === "membership") throw new Error("Use the membership package checkout.");
      if (!profileHandle && product.storeScope !== "taplex" && !OFFICIAL_TAPLEX_PRODUCT_IDS.includes(product.id)) throw new Error("This product is only available in its owner's store.");
      const { quantity, variant: requestedVariant, fulfillment: requestedFulfillment } = merged.get(id)!;
      const variants = parseVariants(product.variantsJson);
      const variant = requestedVariant || variants[0] || "";
      if (variant && variants.length && !variants.includes(variant)) throw new Error(`${product.name} has an invalid option.`);
      if (!product.active || product.archived || (product.trackInventory && product.inventory < quantity)) {
        throw new Error(`${product.name} does not have enough inventory.`);
      }
      const fulfillment = product.productType === "digital" ? "digital" : requestedFulfillment === "pickup" && product.pickupAvailable ? "pickup" : product.requiresShipping ? "shipping" : product.pickupAvailable ? "pickup" : null;
      if (!fulfillment) throw new Error(`${product.name} does not have a delivery or pickup option available.`);
      return { id, quantity, variant, fulfillment, product };
    });

    const metadataCart = JSON.stringify(cart.map(({ id, quantity, variant, fulfillment }) => ({ id, quantity, variant, fulfillment })));
    if (metadataCart.length > 500) return Response.json({ error: "Cart is too large." }, { status: 400 });
    const successPath = profileHandle ? `/p/${profileHandle}?store=success&session_id={CHECKOUT_SESSION_ID}` : "/order/success?session_id={CHECKOUT_SESSION_ID}";
    const cancelPath = profileHandle ? `/p/${profileHandle}#store` : "/order";
    const seller = profileHandle ? await requireDatabase().prepare("SELECT id,owner_email,stripe_connected_account_id,stripe_payouts_status FROM profiles WHERE handle=? AND published=1 LIMIT 1").bind(profileHandle).first<{id:string;owner_email:string;stripe_connected_account_id:string|null;stripe_payouts_status:string}>() : null;
    if (profileHandle && (!seller || cart.some(({ product }) => product.profileId !== seller.id))) return Response.json({ error: "This seller’s checkout could not be verified." }, { status: 409 });
    const platformOwner = seller?.owner_email.toLowerCase() === "bjholden13@gmail.com";
    if (seller && !platformOwner && (!seller.stripe_connected_account_id || seller.stripe_payouts_status !== "active")) return Response.json({ error: "This seller is still connecting payouts. Please check back soon." }, { status: 409 });
    const subtotal = cart.reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0);
    const feeBps = Math.max(0, Math.min(3000, Number(runtimeEnv.TAPLEX_PLATFORM_FEE_BPS) || 0));
    const applicationFeeAmount = seller?.stripe_connected_account_id ? Math.round(subtotal * feeBps / 10000) : 0;

    const stripe = getStripe();
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      submit_type: "pay",
      customer_creation: "always",
      billing_address_collection: "auto",
      shipping_address_collection: cart.some(({ fulfillment }) => fulfillment === "shipping") ? { allowed_countries: ["US"] } : undefined,
      automatic_tax: { enabled: cart.some(({ product }) => product.taxable) },
      phone_number_collection: { enabled: true },
      allow_promotion_codes: true,
      success_url: `${ownOrigin}${successPath}`,
      cancel_url: `${ownOrigin}${cancelPath}`,
      metadata: { cart: metadataCart, source: profileHandle ? "taplex-profile-store" : "taplex-store", profileHandle, nfcResolverToken: nfcResolverToken ?? "" },
      payment_intent_data: {
        metadata: { cart: metadataCart, source: profileHandle ? "taplex-profile-store" : "taplex-store", profileHandle, nfcResolverToken: nfcResolverToken ?? "" },
        transfer_data: seller?.stripe_connected_account_id ? { destination: seller.stripe_connected_account_id } : undefined,
        application_fee_amount: applicationFeeAmount || undefined,
      },
      line_items: cart.map(({ product, quantity, variant }) => ({
        quantity,
        price_data: {
          currency: product.currency,
          unit_amount: product.priceCents,
          product_data: {
            name: variant ? `${product.name} — ${variant}` : product.name,
            description: product.description.slice(0, 200) || undefined,
            images: productImageUrl(product.imageKey) ? [`${ownOrigin}${productImageUrl(product.imageKey)}`] : undefined,
            metadata: { productId: product.id, profileHandle, variant },
          },
        },
      })),
    });

    if (!session.url) throw new Error("Stripe did not return a checkout page.");
    return Response.json({ url: session.url });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Checkout could not be started.";
    const safeMessage = message.includes("inventory") || message.includes("available") ? message : "Secure checkout could not be started. Please try again.";
    return Response.json({ error: safeMessage }, { status: 400 });
  }
}

function parseVariants(value: string) {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map((item) => String(item).trim()).filter(Boolean).slice(0, 20) : [];
  } catch {
    return [];
  }
}
