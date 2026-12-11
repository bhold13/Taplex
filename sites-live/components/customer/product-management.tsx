"use client";

import { FormEvent, useEffect, useRef, useState, type ReactNode } from "react";
import { optimizeImageUpload } from "@/lib/client-image";
import { readApiResponse } from "@/lib/client-response";
import type { TapLexStoreProduct } from "@/lib/profile-model";

type Product = TapLexStoreProduct & { active: boolean; archived: boolean; sortOrder: number; updatedAt: string };
type Analytics = { views: number; clicks: number; conversions: number; revenueCents: number };
type PayoutStatus = "loading" | "not_connected" | "pending" | "active" | "error";
type Order = { id: string; status: string; amountTotal: number; currency: string; customerEmail: string; items: { productId: string; quantity: number; variant: string; fulfillment: "shipping" | "pickup" | "digital" }[]; createdAt: string };
type Draft = {
  name: string; description: string; category: string; price: string; inventory: string;
  variants: string; imageAlt: string; productType: "physical" | "digital";
  trackInventory: boolean; active: boolean; requiresShipping: boolean; pickupAvailable: boolean; taxable: boolean; nfcReserveRequired: boolean;
};

const emptyDraft: Draft = {
  name: "", description: "", category: "TapLex Gear", price: "50.00", inventory: "0",
  variants: "", imageAlt: "", productType: "physical", trackInventory: false,
  active: true, requiresShipping: true, pickupAvailable: true, taxable: true, nfcReserveRequired: false,
};

export default function ProductManagement() {
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [analytics, setAnalytics] = useState<Analytics>({ views: 0, clicks: 0, conversions: 0, revenueCents: 0 });
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "idle" | "saving" | "error">("loading");
  const [message, setMessage] = useState("");
  const [payoutStatus, setPayoutStatus] = useState<PayoutStatus>("loading");
  const imageInput = useRef<HTMLInputElement>(null);

  useEffect(() => { void refresh(); void refreshPayouts(); }, []);

  async function refreshPayouts() {
    try { const response = await fetch("/api/profile/store-payouts", { cache: "no-store" }); const data = await readApiResponse<{status?: PayoutStatus}>(response); setPayoutStatus(response.ok ? data.status || "not_connected" : "error"); }
    catch { setPayoutStatus("error"); }
  }

  async function connectPayouts() {
    setPayoutStatus("loading"); setMessage("Opening secure Stripe payout setup…");
    try { const response = await fetch("/api/profile/store-payouts", { method: "POST" }); const data = await readApiResponse<{url?: string}>(response); if (!response.ok || !data.url) throw new Error(data.error || "Payout setup could not be opened."); window.location.href = data.url; }
    catch (error) { setPayoutStatus("error"); setMessage(error instanceof Error ? error.message : "Payout setup could not be opened."); }
  }

  async function refresh() {
    setState("loading");
    try {
      const response = await fetch("/api/profile/store-products", { cache: "no-store" });
      const data = await readApiResponse<{ products?: Product[]; orders?: Order[]; analytics?: Analytics }>(response);
      if (!response.ok) throw new Error(data.error ?? "Your store could not be loaded.");
      setProducts(data.products ?? []);
      setOrders(data.orders ?? []);
      setAnalytics(data.analytics ?? { views: 0, clicks: 0, conversions: 0, revenueCents: 0 });
      setState("idle");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Your store could not be loaded.");
    }
  }

  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState("saving");
    setMessage("");
    try {
      const form = new FormData();
      if (editingId) form.set("productId", editingId);
      for (const [key, value] of Object.entries(draft)) form.set(key, String(value));
      form.set("sortOrder", String(products.find((product) => product.id === editingId)?.sortOrder ?? products.length));
      const sourceImages = Array.from(imageInput.current?.files ?? []).slice(0, 6);
      if (sourceImages.length) {
        setMessage(`Optimizing ${sourceImages.length} product photo${sourceImages.length === 1 ? "" : "s"}…`);
        for (const sourceImage of sourceImages) { const image = await optimizeImageUpload(sourceImage); form.append("images", image, image.name); }
      }
      const response = await fetch("/api/profile/store-products", { method: editingId ? "PUT" : "POST", body: form });
      const data = await readApiResponse<{ product?: Product }>(response);
      if (!response.ok || !data.product) throw new Error(data.error ?? "Product could not be saved.");
      setProducts((current) => editingId ? current.map((product) => product.id === editingId ? data.product! : product) : [...current, data.product!]);
      setDraft(emptyDraft);
      setEditingId(null);
      if (imageInput.current) imageInput.current.value = "";
      setState("idle");
      setMessage("Product saved. It will appear on your profile when active and in stock.");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Product could not be saved.");
    }
  }

  function editProduct(product: Product) {
    setEditingId(product.id);
    setDraft({
      name: product.name, description: product.description, category: product.category,
      price: (product.priceCents / 100).toFixed(2), inventory: String(product.inventory),
      variants: product.variants.join(", "), imageAlt: product.imageAlt, productType: product.productType,
      trackInventory: product.trackInventory, active: product.active, requiresShipping: product.requiresShipping, pickupAvailable: product.pickupAvailable,
      taxable: product.taxable, nfcReserveRequired: product.nfcReserveRequired,
    });
    window.setTimeout(() => document.getElementById("store-product-form")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  }

  async function act(productId: string, action: "archive" | "restore" | "move", direction?: "up" | "down") {
    setState("saving");
    try {
      const response = await fetch("/api/profile/store-products", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, action, direction }),
      });
      const data = await readApiResponse<{ products?: Product[] }>(response);
      if (!response.ok || !data.products) throw new Error(data.error ?? "Product could not be updated.");
      setProducts(data.products);
      setState("idle");
      setMessage(action === "archive" ? "Product archived." : action === "restore" ? "Product restored." : "Product order updated.");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Product could not be updated.");
    }
  }

  const conversionRate = analytics.clicks ? `${((analytics.conversions / analytics.clicks) * 100).toFixed(1)}%` : "0%";

  return <div className="store-manager" id="store">
    <section className="editor-panel store-manager-hero"><div><small>PROFILE COMMERCE</small><h2>TapLex Store</h2><p>Add physical or digital products, collect secure Stripe payments, and keep shoppers inside your profile until checkout.</p></div><span>PRO FEATURE</span></section>

    <section className={`editor-panel store-payout-card ${payoutStatus}`}><div><small>SELLER PAYOUTS</small><h2>{payoutStatus === "active" ? "Payouts connected" : payoutStatus === "pending" ? "Finish payout setup" : "Connect your payouts"}</h2><p>{payoutStatus === "active" ? "Sales from your profile can be routed securely to your connected Stripe balance and bank payout account." : "Complete Stripe’s secure identity and bank onboarding before accepting sales. TapLex never stores your bank information."}</p></div><button type="button" onClick={() => void connectPayouts()} disabled={payoutStatus === "loading"}>{payoutStatus === "loading" ? "Checking…" : payoutStatus === "active" ? "Manage payout account" : payoutStatus === "pending" ? "Continue with Stripe" : "Connect with Stripe"}</button></section>

    <section className="store-analytics" aria-label="Store analytics">
      <Metric label="Views" value={analytics.views.toLocaleString()} />
      <Metric label="Product clicks" value={analytics.clicks.toLocaleString()} />
      <Metric label="Conversions" value={analytics.conversions.toLocaleString()} detail={`${conversionRate} click conversion`} />
      <Metric label="Revenue" value={money(analytics.revenueCents, "usd")} />
    </section>

    <section className="editor-panel store-product-editor" id="store-product-form">
      <div className="editor-panel-heading"><div><h2>{editingId ? "Edit product" : "Add a product"}</h2><p>Use comma-separated entries for color, size, or combined variants.</p></div>{editingId ? <button type="button" className="quiet" onClick={() => { setEditingId(null); setDraft(emptyDraft); }}>Cancel edit</button> : null}</div>
      <form onSubmit={saveProduct}>
        <div className="store-form-grid">
          <Field label="Product name"><input required maxLength={90} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="TapLex NFC Wristband" /></Field>
          <Field label="Category"><input required maxLength={50} value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} /></Field>
          <Field label="Description (optional)" wide><textarea maxLength={800} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} placeholder="Add details only if this product needs them." /></Field>
          <Field label="Price (USD)"><input required type="number" min="1" max="10000" step=".01" value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} /></Field>
          <Field label="Inventory"><input required type="number" min="0" max="100000" step="1" value={draft.inventory} onChange={(event) => setDraft({ ...draft, inventory: event.target.value })} /></Field>
          <Field label="Product type"><select value={draft.productType} onChange={(event) => { const digital = event.target.value === "digital"; setDraft({ ...draft, productType: digital ? "digital" : "physical", requiresShipping: !digital, pickupAvailable: !digital, nfcReserveRequired: digital ? false : draft.nfcReserveRequired }); }}><option value="physical">Physical product</option><option value="digital">Digital product</option></select></Field>
          <Field label="Color / size variants"><input maxLength={240} value={draft.variants} onChange={(event) => setDraft({ ...draft, variants: event.target.value })} placeholder="Black, Blue, Black / Large" /></Field>
          <Field label="Product photos, up to 6"><input ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp" multiple /></Field>
          <Field label="Image description"><input maxLength={140} value={draft.imageAlt} onChange={(event) => setDraft({ ...draft, imageAlt: event.target.value })} /></Field>
        </div>
        <div className="store-form-toggles">
          <Toggle label="Track inventory" checked={draft.trackInventory} onChange={(checked) => setDraft({ ...draft, trackInventory: checked })} />
          <Toggle label="Visible in store" checked={draft.active} onChange={(checked) => setDraft({ ...draft, active: checked })} />
          <Toggle label="Offer shipping" checked={draft.requiresShipping} disabled={draft.productType === "digital"} onChange={(checked) => setDraft({ ...draft, requiresShipping: checked })} />
          <Toggle label="Offer local pickup" checked={draft.pickupAvailable} disabled={draft.productType === "digital"} onChange={(checked) => setDraft({ ...draft, pickupAvailable: checked })} />
          <Toggle label="Calculate tax" checked={draft.taxable} onChange={(checked) => setDraft({ ...draft, taxable: checked })} />
          <Toggle label="Reserve NFC tag after purchase" checked={draft.nfcReserveRequired} disabled={draft.productType === "digital"} onChange={(checked) => setDraft({ ...draft, nfcReserveRequired: checked })} />
        </div>
        <button className="store-save-product" type="submit" disabled={state === "saving"}>{state === "saving" ? "Saving…" : editingId ? "Save product changes" : "Add product"}</button>
      </form>
      {message ? <p className={`store-manager-message ${state}`} role={state === "error" ? "alert" : "status"}>{message}</p> : null}
    </section>

    <section className="editor-panel store-product-list-panel">
      <div className="editor-panel-heading"><div><h2>Products</h2><p>Edit, archive, restore, and reorder products on your profile.</p></div><span>{products.filter((product) => !product.archived).length} ACTIVE</span></div>
      <div className="store-product-list">
        {products.map((product, index) => <article key={product.id} className={product.archived ? "archived" : ""}>
          <div className="store-list-image">{product.imageUrl ? <img src={product.imageUrl} alt={product.imageAlt || product.name} /> : <span>T</span>}{product.imageUrls.length > 1 ? <small>{product.imageUrls.length} photos</small> : null}</div>
          <div className="store-list-copy"><small>{product.category} · {product.productType}</small><b>{product.name}</b><span>{money(product.priceCents, product.currency)}{product.trackInventory ? ` · ${product.inventory} available` : ""}</span><em>{product.archived ? "Archived" : product.active ? "Live" : "Hidden"}</em></div>
          <div className="store-list-actions"><button type="button" onClick={() => editProduct(product)}>Edit</button><button type="button" disabled={index === 0 || product.archived} onClick={() => void act(product.id, "move", "up")}>↑</button><button type="button" disabled={index === products.length - 1 || product.archived} onClick={() => void act(product.id, "move", "down")}>↓</button><button type="button" className="quiet" onClick={() => void act(product.id, product.archived ? "restore" : "archive")}>{product.archived ? "Restore" : "Archive"}</button></div>
        </article>)}
        {!products.length ? <p className="editor-empty">{state === "loading" ? "Loading your store…" : "No products yet. Add your first product above."}</p> : null}
      </div>
    </section>

    <section className="editor-panel store-orders-panel">
      <div className="editor-panel-heading"><div><h2>Order history</h2><p>Paid Stripe orders containing products from this profile appear here.</p></div><button type="button" className="quiet" onClick={() => void refresh()}>Refresh</button></div>
      <div className="store-order-list">{orders.map((order) => <article key={order.id}><span><small>{date(order.createdAt)}</small><b>{order.customerEmail || "Stripe customer"}</b></span><span><small>{order.items.reduce((sum, item) => sum + item.quantity, 0)} items · {Array.from(new Set(order.items.map((item) => item.fulfillment))).join(" / ")}</small><b>{money(order.amountTotal, order.currency)}</b></span><em>{order.status}</em></article>)}{!orders.length ? <p className="editor-empty">No store orders yet.</p> : null}</div>
    </section>
    <p className="store-manager-footnote">Stripe Checkout handles cards, wallets, discount codes, shipping addresses, tax, and receipts. TapLex automatically reserves an available NFC unit for products marked “Reserve NFC tag” after payment.</p>
  </div>;
}

function Field({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return <label className={wide ? "wide" : ""}><span>{label}</span>{children}</label>;
}
function Metric({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return <article><small>{label}</small><b>{value}</b>{detail ? <span>{detail}</span> : null}</article>;
}
function Toggle({ label, checked, disabled = false, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return <label className={disabled ? "disabled" : ""}><input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} /><span>{label}</span></label>;
}
function money(cents: number, currency: string) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
}
function date(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
