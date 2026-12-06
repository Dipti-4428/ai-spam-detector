import "@tanstack/react-start/server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  emptyCategoryBreakdown,
  emptyReputation,
  type CommunityReputation,
  type ReportCategory,
  type ReportVerdict,
} from "./phone-classifier";

export const MIN_HMAC_SECRET_LENGTH = 32;

export type ServerEnvConfig = {
  supabaseUrl: string | undefined;
  supabaseServiceRoleKey: string | undefined;
  phoneHmacSecret: string | undefined;
  turnstileSecretKey: string | undefined;
  trustXForwardedFor: boolean;
  allowUnverifiedDevReports: boolean;
  isProduction: boolean;
};

function readEnv(key: string): string | undefined {
  if (typeof process !== "undefined" && process.env) {
    const val = process.env[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  const val = metaEnv?.[key];
  if (typeof val === "string" && val.trim().length > 0) {
    return val.trim();
  }
  return undefined;
}

export function getServerEnvConfig(): ServerEnvConfig {
  const nodeEnv = readEnv("NODE_ENV") ?? "development";
  return {
    supabaseUrl: readEnv("SUPABASE_URL"),
    supabaseServiceRoleKey: readEnv("SUPABASE_SERVICE_ROLE_KEY"),
    phoneHmacSecret: readEnv("PHONE_HMAC_SECRET"),
    turnstileSecretKey: readEnv("TURNSTILE_SECRET_KEY"),
    trustXForwardedFor: readEnv("TRUST_X_FORWARDED_FOR") === "true",
    allowUnverifiedDevReports: readEnv("ALLOW_UNVERIFIED_DEV_REPORTS") === "true",
    isProduction: nodeEnv === "production",
  };
}

export function isLiveSupabaseConfigured(cfg: ServerEnvConfig = getServerEnvConfig()): boolean {
  return Boolean(
    cfg.supabaseUrl &&
    cfg.supabaseServiceRoleKey &&
    cfg.phoneHmacSecret &&
    cfg.phoneHmacSecret.length >= MIN_HMAC_SECRET_LENGTH,
  );
}

/**
 * Computes an irreversible HMAC-SHA256 hex digest using Web Crypto (edge & Node compatible).
 */
export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  if (!secret || secret.length < MIN_HMAC_SECRET_LENGTH) {
    throw new Error(`PHONE_HMAC_SECRET must be at least ${MIN_HMAC_SECRET_LENGTH} characters.`);
  }
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function signReporterCookieValue(secret: string, id: string): Promise<string> {
  const mac = await hmacSha256Hex(secret, `cookie:${id}`);
  return `${id}.${mac.slice(0, 32)}`;
}

export async function verifyReporterCookieValue(
  secret: string,
  rawCookie: string | undefined,
): Promise<string | null> {
  if (!rawCookie) return null;
  const parts = rawCookie.split(".");
  if (parts.length !== 2) return null;
  const [id, providedMac] = parts;
  if (
    !id ||
    !providedMac ||
    !/^[a-f0-9-]{16,64}$/i.test(id) ||
    !/^[a-f0-9]{32}$/.test(providedMac)
  ) {
    return null;
  }
  const expectedMac = (await hmacSha256Hex(secret, `cookie:${id}`)).slice(0, 32);
  return constantTimeEqual(providedMac, expectedMac) ? id : null;
}

export async function verifyTurnstileToken(params: {
  secretKey: string;
  token: string;
  remoteIp?: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!params.token || params.token.trim().length === 0) {
    return { ok: false, error: "Please complete the anti-bot verification challenge." };
  }

  const body = new URLSearchParams();
  body.set("secret", params.secretKey);
  body.set("response", params.token.trim());
  if (params.remoteIp && params.remoteIp !== "unknown") {
    body.set("remoteip", params.remoteIp);
  }

  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return { ok: false, error: "Anti-bot verification service unavailable. Try again shortly." };
    }
    const payload = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (!payload.success) {
      return {
        ok: false,
        error: "Anti-bot verification failed or expired. Please retry the challenge.",
      };
    }
    return { ok: true };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    return {
      ok: false,
      error: isTimeout
        ? "Anti-bot verification timed out. Please retry."
        : "Could not verify anti-bot challenge. Please try again.",
    };
  }
}

export function createSupabaseAdminClient(cfg: ServerEnvConfig): SupabaseClient {
  if (!cfg.supabaseUrl || !cfg.supabaseServiceRoleKey) {
    throw new Error("Supabase server credentials are not configured.");
  }
  return createClient(cfg.supabaseUrl, cfg.supabaseServiceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

/**
 * Shared persistent rate limit backed by Postgres (`check_rate_limit_tx`),
 * safe across Cloudflare Workers isolates and serverless cold starts.
 */
export async function checkSharedRateLimit(params: {
  client: SupabaseClient;
  bucketKey: string;
  maxRequests: number;
  windowSeconds: number;
}): Promise<boolean> {
  const { data, error } = await params.client.rpc("check_rate_limit_tx", {
    p_bucket_key: params.bucketKey,
    p_max_requests: params.maxRequests,
    p_window_seconds: params.windowSeconds,
  });

  if (error) {
    // Fail closed if shared rate-limit storage cannot be checked
    throw new Error(`Shared rate limit check failed: ${error.message}`);
  }
  return Boolean(data);
}

type DbReputationRow = {
  phone_hmac: string;
  total_reports: number;
  spam_reports: number;
  safe_reports: number;
  scam_count: number;
  fraud_count: number;
  telemarketing_count: number;
  robocall_count: number;
  unknown_count: number;
  last_reported_at: string | null;
};

export function mapDbRowToReputation(row: DbReputationRow | null): CommunityReputation {
  if (!row) return emptyReputation();
  const categories = emptyCategoryBreakdown();
  categories.Scam = row.scam_count ?? 0;
  categories.Fraud = row.fraud_count ?? 0;
  categories.Telemarketing = row.telemarketing_count ?? 0;
  categories.Robocall = row.robocall_count ?? 0;
  categories.Unknown = row.unknown_count ?? 0;

  return {
    totalReports: row.total_reports ?? 0,
    spamReports: row.spam_reports ?? 0,
    safeReports: row.safe_reports ?? 0,
    categories,
    lastReportedAt: row.last_reported_at ?? null,
  };
}

export async function fetchPhoneReputationFromSupabase(params: {
  client: SupabaseClient;
  phoneHmac: string;
}): Promise<CommunityReputation> {
  const { data, error } = await params.client
    .from("phone_reputation")
    .select(
      "phone_hmac, total_reports, spam_reports, safe_reports, scam_count, fraud_count, telemarketing_count, robocall_count, unknown_count, last_reported_at",
    )
    .eq("phone_hmac", params.phoneHmac)
    .maybeSingle();

  if (error) {
    throw new Error(`Supabase reputation query failed: ${error.message}`);
  }
  return mapDbRowToReputation((data as DbReputationRow | null) ?? null);
}

type RpcSubmitRow = DbReputationRow & {
  ok: boolean;
  error_code: string | null;
};

export async function submitPhoneReportToSupabase(params: {
  client: SupabaseClient;
  phoneHmac: string;
  verdict: ReportVerdict;
  category: ReportCategory | null;
  reporterHash: string;
  ipHash: string;
}): Promise<
  { ok: true; reputation: CommunityReputation } | { ok: false; errorCode: string; message: string }
> {
  const { data, error } = await params.client.rpc("submit_phone_report_tx", {
    p_phone_hmac: params.phoneHmac,
    p_verdict: params.verdict,
    p_category: params.category,
    p_reporter_hash: params.reporterHash,
    p_ip_hash: params.ipHash,
  });

  if (error) {
    throw new Error(`Supabase report RPC failed: ${error.message}`);
  }

  const row = (Array.isArray(data) ? data[0] : data) as RpcSubmitRow | undefined;
  if (!row) {
    throw new Error("Empty response from submit_phone_report_tx");
  }

  if (!row.ok) {
    const code = row.error_code ?? "UNKNOWN_ERROR";
    if (code === "DUPLICATE_REPORT") {
      return {
        ok: false,
        errorCode: code,
        message:
          "A report for this number has already been submitted from your browser or network today.",
      };
    }
    if (code === "RATE_LIMITED_SHORT" || code === "RATE_LIMITED_DAILY") {
      return {
        ok: false,
        errorCode: code,
        message: "Too many reports submitted recently. Please wait before submitting again.",
      };
    }
    return {
      ok: false,
      errorCode: code,
      message: "Your report could not be accepted. Please verify your selection and try again.",
    };
  }

  return {
    ok: true,
    reputation: mapDbRowToReputation(row),
  };
}
