import { getTapLexUser } from "@/app/user-auth";
import { ensureDatabaseSchema } from "@/lib/database";
import { deleteStoredImage, storeProductImage } from "@/lib/media";
import { getStoreAnalytics, listOwnerStoreProducts, listProfileStoreOrders, storeProductFromRow } from "@/lib/profile-store";
import { requireDatabase } from "@/lib/runtime";
import { cleanSingleLine, normalizeEmail } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getTapLexUser();
  if (!user) return Response.json({ error: "Sign in to manage products." }, { status: 401 });
  const profile = await profileForOwner(user.email);
  if (!profile || !hasActivePro(profile)) return Response.json({ error: "TapLex Store is available with Pro." }, { status: 403 });
  return Response.json({
    products: await listOwnerStoreProducts(user.email),
    analytics: profile ? await getStoreAnalytics(profile.id) : { views: 0, clicks: 0, conversions: 0, revenueCents: 0 },
    orders: profile ? await listProfileStoreOrders(profile.id) : [],
  });
}

export async function POST(request: Request) {
  const user = await getTapLexUser();
  if (!user) return Response.json({ error: "Sign in to manage products." }, { status: 401 });
  try {
    await ensureDatabaseSchema();
    const profile = await profileForOwner(user.email);
    if (!profile) return Response.json({ error: "Create your profile before adding products." }, { status: 409 });
    if (!hasActivePro(profile)) return Response.json({ error: "TapLex Store is available with Pro." }, { status: 403 });
    const form = await request.formData();
    const input = parseStoreForm(form);
    const id = crypto.randomUUID();
    const imageKeys = await storeProductImages(form);
    await requireDatabase().prepare(`INSERT INTO products
      (id,profile_id,name,slug,description,category,price_cents,currency,inventory,track_inventory,active,archived,image_key,image_alt,product_type,variants_json,requires_shipping,pickup_available,taxable,nfc_reserve_required,sort_order,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`)
      .bind(id, profile.id, input.name, productSlug(input.name, id), input.description, input.category, input.priceCents, "usd", input.inventory, input.trackInventory ? 1 : 0, input.active ? 1 : 0, 0, imageKeys[0] ?? null, input.imageAlt, input.productType, JSON.stringify(input.variants), input.requiresShipping ? 1 : 0, input.pickupAvailable ? 1 : 0, input.taxable ? 1 : 0, input.nfcReserveRequired ? 1 : 0, input.sortOrder).run();
    await saveProductImageRows(id, imageKeys, input.imageAlt);
    return Response.json({ product: await loadStoreProduct(id, profile.id) }, { status: 201 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Product could not be saved." }, { status: 400 });
  }
}

export async function PUT(request: Request) {
  const user = await getTapLexUser();
  if (!user) return Response.json({ error: "Sign in to manage products." }, { status: 401 });
  try {
    await ensureDatabaseSchema();
    const profile = await profileForOwner(user.email);
    if (!profile) return Response.json({ error: "Profile not found." }, { status: 404 });
    if (!hasActivePro(profile)) return Response.json({ error: "TapLex Store is available with Pro." }, { status: 403 });
    const form = await request.formData();
    const productId = String(form.get("productId") ?? "");
    if (!/^[0-9a-f-]{36}$/.test(productId)) return Response.json({ error: "Invalid product." }, { status: 400 });
    const existing = await requireDatabase().prepare("SELECT image_key FROM products WHERE id=? AND profile_id=? LIMIT 1").bind(productId, profile.id).first<{ image_key: string | null }>();
    if (!existing) return Response.json({ error: "Product not found." }, { status: 404 });
    const input = parseStoreForm(form);
    const incomingFiles = form.getAll("images").filter((file): file is File => file instanceof File && file.size > 0);
    const imageKeys = incomingFiles.length ? await storeProductImages(form) : [];
    const imageKey = imageKeys[0] ?? existing.image_key;
    await requireDatabase().prepare(`UPDATE products SET
      name=?,description=?,category=?,price_cents=?,inventory=?,track_inventory=?,active=?,
      image_key=?,image_alt=?,product_type=?,variants_json=?,requires_shipping=?,taxable=?,
      pickup_available=?,nfc_reserve_required=?,sort_order=?,updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND profile_id=?`)
      .bind(input.name, input.description, input.category, input.priceCents, input.inventory, input.trackInventory ? 1 : 0, input.active ? 1 : 0, imageKey, input.imageAlt, input.productType, JSON.stringify(input.variants), input.requiresShipping ? 1 : 0, input.taxable ? 1 : 0, input.pickupAvailable ? 1 : 0, input.nfcReserveRequired ? 1 : 0, input.sortOrder, productId, profile.id).run();
    if (imageKeys.length) {
      const old = await requireDatabase().prepare("SELECT image_key FROM product_images WHERE product_id=?").bind(productId).all<{image_key:string}>();
      await requireDatabase().prepare("DELETE FROM product_images WHERE product_id=?").bind(productId).run();
      await saveProductImageRows(productId, imageKeys, input.imageAlt);
      await Promise.all((old.results ?? []).map((item) => deleteStoredImage(item.image_key).catch(() => undefined)));
    }
    return Response.json({ product: await loadStoreProduct(productId, profile.id) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Product could not be updated." }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const user = await getTapLexUser();
  if (!user) return Response.json({ error: "Sign in to manage products." }, { status: 401 });
  try {
    await ensureDatabaseSchema();
    const profile = await profileForOwner(user.email);
    if (!profile) return Response.json({ error: "Profile not found." }, { status: 404 });
    if (!hasActivePro(profile)) return Response.json({ error: "TapLex Store is available with Pro." }, { status: 403 });
    const payload = await request.json() as Record<string, unknown>;
    const productId = String(payload.productId ?? "");
    const action = String(payload.action ?? "");
    if (!/^[0-9a-f-]{36}$/.test(productId)) return Response.json({ error: "Invalid product." }, { status: 400 });
    if (action === "archive" || action === "restore") {
      await requireDatabase().prepare("UPDATE products SET archived=?,active=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND profile_id=?")
        .bind(action === "archive" ? 1 : 0, action === "archive" ? 0 : 1, productId, profile.id).run();
    } else if (action === "move") {
      const result = await requireDatabase().prepare("SELECT id FROM products WHERE profile_id=? AND archived=0 ORDER BY sort_order ASC,updated_at DESC,name ASC")
        .bind(profile.id).all<{ id: string }>();
      const orderedIds = (result.results ?? []).map((product) => product.id);
      const currentIndex = orderedIds.indexOf(productId);
      const targetIndex = currentIndex + (payload.direction === "down" ? 1 : -1);
      if (currentIndex >= 0 && targetIndex >= 0 && targetIndex < orderedIds.length) {
        [orderedIds[currentIndex], orderedIds[targetIndex]] = [orderedIds[targetIndex], orderedIds[currentIndex]];
        const db = requireDatabase();
        await db.batch(orderedIds.map((id, index) => db.prepare("UPDATE products SET sort_order=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND profile_id=?").bind(index, id, profile.id)));
      }
    } else {
      return Response.json({ error: "Unknown product action." }, { status: 400 });
    }
    return Response.json({ products: await listOwnerStoreProducts(user.email) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Product could not be updated." }, { status: 400 });
  }
}

function parseStoreForm(form: FormData) {
  const name = cleanSingleLine(form.get("name"), 90);
  const description = cleanSingleLine(form.get("description"), 800);
  const category = cleanSingleLine(form.get("category"), 50) || "Store";
  const price = Number(form.get("price"));
  const inventory = Number(form.get("inventory"));
  const variants = cleanSingleLine(form.get("variants"), 240).split(",").map((item) => item.trim()).filter(Boolean).slice(0, 20);
  if (!name) throw new Error("Product name is required.");
  if (!Number.isFinite(price) || price < 1 || price > 10000) throw new Error("Price must be between $1 and $10,000.");
  if (!Number.isInteger(inventory) || inventory < 0 || inventory > 100000) throw new Error("Inventory must be a whole number.");
  const productType = form.get("productType") === "digital" ? "digital" : "physical";
  const requiresShipping = productType === "physical" && form.get("requiresShipping") !== "false";
  const pickupAvailable = productType === "physical" && form.get("pickupAvailable") === "true";
  if (productType === "physical" && !requiresShipping && !pickupAvailable) throw new Error("Offer shipping, local pickup, or both.");
  return {
    name, description, category, priceCents: Math.round(price * 100), inventory,
    trackInventory: form.get("trackInventory") === "true",
    active: form.get("active") !== "false",
    imageAlt: cleanSingleLine(form.get("imageAlt"), 140),
    productType, variants,
    requiresShipping,
    pickupAvailable,
    taxable: form.get("taxable") !== "false",
    nfcReserveRequired: productType === "physical" && form.get("nfcReserveRequired") === "true",
    sortOrder: Number(form.get("sortOrder")) || 0,
  };
}

async function storeProductImages(form: FormData) {
  const files = form.getAll("images").filter((file): file is File => file instanceof File && file.size > 0).slice(0, 6);
  const keys: string[] = [];
  try { for (const file of files) keys.push(await storeProductImage(file)); return keys; }
  catch (error) { await Promise.all(keys.map((key) => deleteStoredImage(key).catch(() => undefined))); throw error; }
}

async function saveProductImageRows(productId: string, keys: string[], altText: string) {
  if (!keys.length) return;
  const db = requireDatabase();
  await db.batch(keys.map((key, index) => db.prepare("INSERT INTO product_images (id,product_id,image_key,alt_text,sort_order) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(), productId, key, altText, index)));
}

async function loadStoreProduct(productId: string, profileId: string) {
  const row = await requireDatabase().prepare(`SELECT id,profile_id,name,slug,description,category,price_cents,currency,inventory,track_inventory,active,archived,image_key,image_alt,product_type,variants_json,requires_shipping,pickup_available,taxable,nfc_reserve_required,sort_order,updated_at,
    (SELECT json_group_array(pi.image_key) FROM product_images pi WHERE pi.product_id=products.id ORDER BY pi.sort_order) image_keys_json
    FROM products WHERE id=? AND profile_id=? LIMIT 1`).bind(productId, profileId).first<any>();
  if (!row) throw new Error("Product could not be loaded after saving.");
  return storeProductFromRow(row);
}

async function profileForOwner(ownerEmail: string) {
  await ensureDatabaseSchema();
  const email = normalizeEmail(ownerEmail);
  return requireDatabase().prepare(`SELECT id,plan,pro_expires_at FROM profiles
    WHERE owner_email=? OR (?='bjholden13@gmail.com' AND handle='bholddageneral')
    ORDER BY CASE WHEN handle='bholddageneral' THEN 0 ELSE 1 END LIMIT 1`)
    .bind(email, email).first<{ id: string; plan: string; pro_expires_at: string | null }>();
}

function hasActivePro(profile: { plan: string; pro_expires_at: string | null }) {
  if (profile.plan !== "pro") return false;
  if (!profile.pro_expires_at) return true;
  const expiresAt = Date.parse(profile.pro_expires_at);
  return Number.isFinite(expiresAt) && expiresAt > Date.now();
}

function productSlug(name: string, id: string) {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "product";
  return `${base}-${id.slice(0, 8)}`;
}
