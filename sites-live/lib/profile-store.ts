import { ensureDatabaseSchema } from "@/lib/database";
import { productImageUrl } from "@/lib/catalog";
import { requireDatabase } from "@/lib/runtime";
import { cleanSingleLine, normalizeEmail } from "@/lib/security";

export type StoreProduct = {
  id: string;
  profileId: string | null;
  name: string;
  slug: string;
  description: string;
  category: string;
  priceCents: number;
  currency: string;
  inventory: number;
  trackInventory: boolean;
  active: boolean;
  archived: boolean;
  imageAlt: string;
  imageUrl: string | null;
  imageUrls: string[];
  productType: "physical" | "digital";
  variants: string[];
  requiresShipping: boolean;
  pickupAvailable: boolean;
  taxable: boolean;
  nfcReserveRequired: boolean;
  sortOrder: number;
  updatedAt: string;
};

export type StoreAnalyticsSummary = {
  views: number;
  clicks: number;
  conversions: number;
  revenueCents: number;
};

export type StoreOrder = {
  id: string;
  status: string;
  amountTotal: number;
  currency: string;
  customerEmail: string;
  items: { productId: string; quantity: number; variant: string; fulfillment: "shipping" | "pickup" | "digital" }[];
  createdAt: string;
};

type ProductRow = {
  id: string;
  profile_id: string | null;
  name: string;
  slug: string;
  description: string;
  category: string | null;
  price_cents: number;
  currency: string;
  inventory: number;
  track_inventory: number;
  active: number;
  archived: number;
  image_key: string | null;
  image_alt: string;
  image_keys_json: string | null;
  product_type: string | null;
  variants_json: string | null;
  requires_shipping: number;
  pickup_available: number;
  taxable: number;
  nfc_reserve_required: number;
  sort_order: number;
  updated_at: string;
};

const storeColumns = `id,profile_id,name,slug,description,category,price_cents,currency,inventory,track_inventory,active,archived,image_key,image_alt,product_type,variants_json,requires_shipping,pickup_available,taxable,nfc_reserve_required,sort_order,updated_at,
  (SELECT json_group_array(pi.image_key) FROM product_images pi WHERE pi.product_id=products.id ORDER BY pi.sort_order) image_keys_json`;

export async function listProfileStoreProducts(profileId: string, options: { skipSchemaCheck?: boolean } = {}) {
  if (!options.skipSchemaCheck) await ensureDatabaseSchema();
  const result = await requireDatabase().prepare(`SELECT ${storeColumns}
    FROM products
    WHERE active=1 AND archived=0 AND product_type<>'membership'
      AND profile_id=?
      AND (track_inventory=0 OR inventory>0)
    ORDER BY sort_order ASC,updated_at DESC,name ASC`)
    .bind(profileId)
    .all<ProductRow>();
  return (result.results ?? []).map(storeProductFromRow);
}

export async function listOwnerStoreProducts(ownerEmail: string) {
  await ensureDatabaseSchema();
  const profile = await ownerProfile(ownerEmail);
  if (!profile) return [];
  const result = await requireDatabase().prepare(`SELECT ${storeColumns}
    FROM products WHERE profile_id=? ORDER BY archived ASC,sort_order ASC,updated_at DESC`)
    .bind(profile.id)
    .all<ProductRow>();
  return (result.results ?? []).map(storeProductFromRow);
}

export async function getStoreAnalytics(profileId: string): Promise<StoreAnalyticsSummary> {
  await ensureDatabaseSchema();
  const row = await requireDatabase().prepare(`SELECT
      COALESCE(SUM(CASE WHEN event_type='view' THEN 1 ELSE 0 END),0) views,
      COALESCE(SUM(CASE WHEN event_type='click' THEN 1 ELSE 0 END),0) clicks,
      COALESCE(SUM(CASE WHEN event_type='conversion' THEN 1 ELSE 0 END),0) conversions,
      COALESCE(SUM(revenue_cents),0) revenueCents
    FROM store_events WHERE profile_id=?`)
    .bind(profileId)
    .first<StoreAnalyticsSummary>();
  return row ?? { views: 0, clicks: 0, conversions: 0, revenueCents: 0 };
}

export async function listProfileStoreOrders(profileId: string): Promise<StoreOrder[]> {
  await ensureDatabaseSchema();
  const productResult = await requireDatabase().prepare("SELECT id FROM products WHERE profile_id=?")
    .bind(profileId)
    .all<{ id: string }>();
  const productIds = new Set((productResult.results ?? []).map((product) => product.id));
  if (!productIds.size) return [];

  const orderResult = await requireDatabase().prepare(`SELECT
      id,status,amount_total,currency,customer_email,cart_json,created_at
    FROM orders ORDER BY created_at DESC LIMIT 100`)
    .all<{ id: string; status: string; amount_total: number; currency: string; customer_email: string | null; cart_json: string; created_at: string }>();

  return (orderResult.results ?? []).flatMap((order) => {
    const items = parseOrderItems(order.cart_json).filter((item) => productIds.has(item.productId));
    if (!items.length) return [];
    return [{
      id: order.id,
      status: order.status,
      amountTotal: order.amount_total,
      currency: order.currency,
      customerEmail: order.customer_email ?? "",
      items,
      createdAt: order.created_at,
    }];
  });
}

export async function recordStoreEvent(input: {
  profileHandle?: unknown;
  productId?: unknown;
  eventType?: unknown;
  revenueCents?: unknown;
  request?: Request;
}) {
  await ensureDatabaseSchema();
  const eventType = input.eventType === "click" ? "click" : input.eventType === "conversion" ? "conversion" : "view";
  const handle = cleanSingleLine(input.profileHandle, 60).toLowerCase();
  if (!handle) return;
  const profile = await requireDatabase().prepare("SELECT id FROM profiles WHERE handle=? LIMIT 1").bind(handle).first<{ id: string }>();
  if (!profile) return;
  const productId = typeof input.productId === "string" && /^[0-9a-f-]{36}$/.test(input.productId) ? input.productId : null;
  const revenueCents = Number(input.revenueCents);
  await requireDatabase().prepare(`INSERT INTO store_events
    (id,profile_id,product_id,event_type,revenue_cents,referrer_host,device_class)
    VALUES (?,?,?,?,?,?,?)`).bind(
    crypto.randomUUID(),
    profile.id,
    productId,
    eventType,
    Number.isFinite(revenueCents) && revenueCents > 0 ? Math.round(revenueCents) : 0,
    safeHost(input.request?.headers.get("referer") ?? null),
    deviceClass(input.request?.headers.get("user-agent") ?? ""),
  ).run();
}

export function storeProductFromRow(row: ProductRow): StoreProduct {
  const imageUrls = parseImageKeys(row.image_keys_json).map(productImageUrl).filter((url): url is string => Boolean(url));
  const legacyImageUrl = productImageUrl(row.image_key);
  if (!imageUrls.length && legacyImageUrl) imageUrls.push(legacyImageUrl);
  return {
    id: row.id,
    profileId: row.profile_id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    category: row.category || "TapLex Gear",
    priceCents: row.price_cents,
    currency: row.currency,
    inventory: row.inventory,
    trackInventory: Boolean(row.track_inventory),
    active: Boolean(row.active),
    archived: Boolean(row.archived),
    imageAlt: row.image_alt,
    imageUrl: imageUrls[0] ?? legacyImageUrl,
    imageUrls,
    productType: row.product_type === "digital" ? "digital" : "physical",
    variants: parseVariants(row.variants_json),
    requiresShipping: Boolean(row.requires_shipping),
    pickupAvailable: Boolean(row.pickup_available),
    taxable: Boolean(row.taxable),
    nfcReserveRequired: Boolean(row.nfc_reserve_required),
    sortOrder: row.sort_order,
    updatedAt: row.updated_at,
  };
}

function parseImageKeys(value: string | null) {
  if (!value) return [];
  try { const parsed = JSON.parse(value) as unknown; return Array.isArray(parsed) ? parsed.map(String).filter(Boolean).slice(0, 6) : []; }
  catch { return []; }
}

async function ownerProfile(ownerEmail: string) {
  const email = normalizeEmail(ownerEmail);
  return requireDatabase().prepare(`SELECT id FROM profiles
    WHERE owner_email=? OR (?='bjholden13@gmail.com' AND handle='bholddageneral')
    ORDER BY CASE WHEN handle='bholddageneral' THEN 0 ELSE 1 END LIMIT 1`)
    .bind(email, email)
    .first<{ id: string }>();
}

function parseVariants(value: string | null) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map((item) => String(item).trim()).filter(Boolean).slice(0, 20) : [];
  } catch {
    return [];
  }
}

function parseOrderItems(value: string) {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const record = item as Record<string, unknown>;
      const productId = typeof record.productId === "string" ? record.productId : typeof record.id === "string" ? record.id : "";
      if (!productId) return [];
      return [{
        productId,
        quantity: Math.max(1, Math.min(25, Math.floor(Number(record.quantity) || 1))),
        variant: typeof record.variant === "string" ? cleanSingleLine(record.variant, 80) : "",
        fulfillment: record.fulfillment === "pickup" ? "pickup" as const : record.fulfillment === "digital" ? "digital" as const : "shipping" as const,
      }];
    });
  } catch {
    return [];
  }
}

function safeHost(value: string | null) {
  if (!value) return "";
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, "").slice(0, 120);
  } catch {
    return "";
  }
}

function deviceClass(agent: string) {
  if (/mobile|android|iphone/i.test(agent)) return "mobile";
  if (/ipad|tablet/i.test(agent)) return "tablet";
  if (agent) return "desktop";
  return "other";
}
