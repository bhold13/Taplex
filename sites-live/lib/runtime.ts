import { AsyncLocalStorage } from "node:async_hooks";

export type TapLexRuntimeEnv = {
  ADMIN_EMAIL?: string;
  NTAG424_DEV_META_KEY?: string;
  NTAG424_DEV_FILE_KEY?: string;
  TAPLEX_SECURE_PROVIDER_URL?: string;
  TAPLEX_SECURE_PROVIDER_TOKEN?: string;
  BUCKET?: R2Bucket;
  DB?: D1Database;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APPLE_CLIENT_ID?: string;
  APPLE_TEAM_ID?: string;
  APPLE_KEY_ID?: string;
  APPLE_PRIVATE_KEY?: string;
  RESEND_API_KEY?: string;
  PASSWORD_RESET_FROM_EMAIL?: string;
  TAP_ANALYTICS_SALT?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  TAPLEX_PLATFORM_FEE_BPS?: string;
  NFC_ALLOWED_DESTINATION_HOSTS?: string;
  NFC_MEDIA_ALLOWED_HOSTS?: string;
  EVENT_NFC_ALLOWED_DESTINATION_HOSTS?: string;
  FIREBASE_API_KEY?: string;
  FIREBASE_AUTH_DOMAIN?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_STORAGE_BUCKET?: string;
  FIREBASE_MESSAGING_SENDER_ID?: string;
  FIREBASE_APP_ID?: string;
  FIREBASE_VAPID_KEY?: string;
  PROFILE_REPAIR_EMAIL?: string;
  PROFILE_REPAIR_HANDLE?: string;
  PROFILE_REPAIR_DISPLAY_NAME?: string;
};

export type TapLexWorkerEnv = TapLexRuntimeEnv & CloudflareEnv & {
  ASSETS: Fetcher;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
};

type RequestRuntime = { env: TapLexRuntimeEnv; ctx?: ExecutionContext; schemaPromise?: Promise<void> };
const requestRuntime = new AsyncLocalStorage<RequestRuntime>();
const fallbackEnv: TapLexRuntimeEnv = {};
// Bindings and in-flight I/O belong to the request that created them.
export const runtimeEnv: TapLexRuntimeEnv = new Proxy(fallbackEnv, {
  get(_target, key) { return Reflect.get(requestRuntime.getStore()?.env ?? fallbackEnv, key); },
});

export function runRuntimeRequest<T>(env: TapLexRuntimeEnv, ctx: ExecutionContext, action: () => T): T {
  return requestRuntime.run({ env, ctx }, action);
}

export function currentRuntimeRequest() { return requestRuntime.getStore(); }

export function runInBackground(task: Promise<unknown>) {
  const safe = task.catch((error) => {
    console.error(JSON.stringify({ event: "background.failed", message: error instanceof Error ? error.message : "unknown" }));
  });
  const ctx = requestRuntime.getStore()?.ctx;
  if (ctx) ctx.waitUntil(safe);
  return safe;
}

export function bindRuntimeEnv(nextEnv: TapLexRuntimeEnv) {
  for (const key of Object.keys(fallbackEnv) as Array<keyof TapLexRuntimeEnv>) delete fallbackEnv[key];
  Object.assign(fallbackEnv, nextEnv);
}

export function requireDatabase(): D1Database {
  if (!runtimeEnv.DB) throw new Error("TapLex database is unavailable.");
  return runtimeEnv.DB;
}

export function requireBucket(): R2Bucket {
  if (!runtimeEnv.BUCKET) throw new Error("TapLex product storage is unavailable.");
  return runtimeEnv.BUCKET;
}
