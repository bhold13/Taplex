import { cleanSingleLine, secureRandomToken, sha256Base64Url } from "@/lib/security";

export const NFC_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
export const NFC_PUBLIC_EXPERIENCE_PATTERN = /^[A-Za-z0-9_-]{32}$/;

export const nfcStatuses = [
  "inventory",
  "unclaimed",
  "draft",
  "active",
  "frozen",
  "disabled",
  "transfer_pending",
  "retired",
] as const;
export type NfcStatus = typeof nfcStatuses[number];

export const nfcExperienceTypes = [
  "taplex_profile",
  "music",
  "event",
  "business_page",
  "product_page",
  "menu",
  "booking_page",
  "lead_form",
  "review_page",
  "internal_page",
  "external_url",
  "experience",
  "custom",
] as const;
export type NfcExperienceType = typeof nfcExperienceTypes[number];

export const nfcConversionTypes = [
  "page_view",
  "music_play",
  "stream_click",
  "video_play",
  "contact_save",
  "booking_click",
  "call_click",
  "email_click",
  "form_submit",
  "email_signup",
  "sms_signup",
  "product_click",
  "checkout_start",
  "purchase",
  "tip_click",
  "download",
  "review_click",
  "share_click",
] as const;
export type NfcConversionType = typeof nfcConversionTypes[number];

const CLAIM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function createResolverToken() {
  return secureRandomToken(24);
}

export function createDestinationToken() {
  return secureRandomToken(24);
}

export function createClaimCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const raw = Array.from(bytes, (byte) => CLAIM_ALPHABET[byte % CLAIM_ALPHABET.length]).join("");
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export function normalizeClaimCode(value: unknown) {
  const normalized = String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return /^[A-Z0-9]{12}$/.test(normalized) ? normalized : null;
}

export function cleanCode(value: unknown, maxLength: number) {
  return cleanSingleLine(value, maxLength)
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");
}

export function canonicalOrigin(request?: Request) {
  if (!request) return "https://taplex.co";
  const url = new URL(request.url);
  return url.hostname === "taplex.co" || url.hostname === "www.taplex.co" ? "https://taplex.co" : url.origin;
}

export function permanentResolverUrl(token: string, request?: Request) {
  return `${canonicalOrigin(request)}/t/${token}`;
}

export function safeFilename(value: string) {
  return value.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100);
}

export function allowedHosts(value: string | undefined) {
  return (value ?? "").split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
}

export function hostAllowed(hostname: string, entries: string[]) {
  const host = hostname.toLowerCase();
  return entries.some((entry) => entry.startsWith("*.")
    ? host.endsWith(entry.slice(1)) && host !== entry.slice(2)
    : host === entry);
}

export function validatedNfcDestination(value: unknown, externalHosts: string[], currentResolverPath = "") {
  if (typeof value !== "string") return null;
  const destination = value.trim();
  if (destination.length < 1 || destination.length > 2048 || /[\u0000-\u001f\u007f]/.test(destination)) return null;
  if (/^\/(?!\/)/.test(destination)) {
    let parsed: URL;
    try { parsed = new URL(destination, "https://taplex.co"); } catch { return null; }
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (currentResolverPath && parsed.pathname === currentResolverPath) return null;
    if (/^\/(?:t|e)\//.test(parsed.pathname)) return null;
    if (/^\/(?:api|admin|dashboard|claim|transfer|login|signup|reset-password|forgot-password)(?:\/|$)/.test(parsed.pathname)) return null;
    return path;
  }
  try {
    const url = new URL(destination);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if (!isPublicHostname(url.hostname)) return null;
    return url.toString();
  } catch { return null; }
}

export function isPublicHostname(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (host === "0.0.0.0" || host === "127.0.0.1" || host === "::1" || host === "169.254.169.254") return false;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)?.slice(1).map(Number);
  if (ipv4) {
    if (ipv4.some((part) => part > 255)) return false;
    const [a, b] = ipv4;
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return false;
  }
  if (host.includes(":")) {
    if (/^(?:fc|fd|fe8|fe9|fea|feb)/i.test(host) || host === "::") return false;
  }
  return true;
}

export function validatedHttpsContentUrl(value: unknown, externalHosts: string[], knownHosts: string[] = []) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const input = String(value).trim();
  if (/^\/(?!\/)/.test(input)) return input.slice(0, 2048);
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const hosts = [...externalHosts, ...knownHosts];
    return hostAllowed(url.hostname, hosts) ? url.toString() : null;
  } catch { return null; }
}

export function requestIdentifier(request: Request) {
  return cleanSingleLine(request.headers.get("cf-ray") || request.headers.get("x-request-id"), 120) || crypto.randomUUID();
}

export function safeReferrerHost(value: string | null) {
  if (!value) return "";
  try { return new URL(value).hostname.slice(0, 120); } catch { return ""; }
}

export function parseUserAgent(agentValue: string | null) {
  const agent = (agentValue ?? "").slice(0, 300);
  const deviceClass = /ipad|tablet/i.test(agent) ? "tablet" : /mobile|android|iphone|ipod/i.test(agent) ? "mobile" : agent ? "desktop" : "other";
  const operatingSystem = /iphone|ipad|ipod/i.test(agent) ? "ios" : /android/i.test(agent) ? "android" : /windows/i.test(agent) ? "windows" : /mac os|macintosh/i.test(agent) ? "macos" : /linux/i.test(agent) ? "linux" : "other";
  const browser = /edg\//i.test(agent) ? "edge" : /firefox\//i.test(agent) ? "firefox" : /chrome\//i.test(agent) ? "chrome" : /safari\//i.test(agent) && !/chrome\//i.test(agent) ? "safari" : "other";
  return { agent, deviceClass, operatingSystem, browser };
}

export async function privacyHashes(request: Request, salt: string, scope: string) {
  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const { agent } = parseUserAgent(request.headers.get("user-agent"));
  const day = new Date().toISOString().slice(0, 10);
  const cookie = request.headers.get("cookie")?.match(/(?:^|;\s*)taplex_session=([^;]+)/)?.[1] ?? "";
  const visitorHash = await sha256Base64Url(`${salt}|${scope}|${day}|${ip}|${agent}`);
  const ipHash = await sha256Base64Url(`${salt}|ip|${day}|${ip}`);
  const sessionHash = cookie ? await sha256Base64Url(`${salt}|session|${cookie}`) : visitorHash;
  return { visitorHash, ipHash, sessionHash };
}

export function cleanAnalyticsMetadata(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const input = value as Record<string, unknown>;
  const output: Record<string, string | number | boolean> = {};
  for (const key of ["platform", "productId", "campaign", "cta", "source"] as const) {
    const cleaned = cleanSingleLine(input[key], 100);
    if (cleaned) output[key] = cleaned;
  }
  const amount = Number(input.valueCents);
  if (Number.isInteger(amount) && amount >= 0 && amount <= 100_000_000) output.valueCents = amount;
  if (typeof input.download === "boolean") output.download = input.download;
  return output;
}

export async function resolverHash(token: string) {
  return sha256Base64Url(token);
}
