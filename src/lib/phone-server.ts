import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  normalizeIndianMobile,
  REPORT_CATEGORIES,
  type CommunityReputation,
  type DataSourceMode,
} from "./phone-classifier";

const REPORTER_COOKIE_NAME = "phone_rep_id";

const LookupInputSchema = z.object({
  phone: z.string().trim().min(1, "Phone number is required").max(32, "Phone number is too long"),
});

const ReportInputSchema = z
  .object({
    phone: z.string().trim().min(1).max(32),
    verdict: z.enum(["spam", "safe"]),
    category: z.enum(REPORT_CATEGORIES).nullable(),
    turnstileToken: z.string().max(2048).optional(),
    honeypot: z.string().max(200).optional(),
    formElapsedMs: z.number().min(0).max(86_400_000).optional(),
  })
  .refine(
    (v) =>
      (v.verdict === "safe" && v.category === null) ||
      (v.verdict === "spam" && v.category !== null),
    { message: "Spam reports require a category; safe reports must not set a spam category." },
  );

export type LookupPhoneResponse =
  | {
      ok: true;
      mode: DataSourceMode;
      turnstileRequired: boolean;
      reputation: CommunityReputation | null;
    }
  | {
      ok: false;
      error: string;
    };

export type SubmitPhoneReportResponse =
  | {
      ok: true;
      mode: "supabase";
      reputation: CommunityReputation;
    }
  | {
      ok: false;
      mode: DataSourceMode;
      error: string;
      code?: string;
    };

/**
 * Resolves client IP using only deployment-trusted headers:
 * 1. `cf-connecting-ip` (Cloudflare edge, overwritten by Cloudflare before entering Worker)
 * 2. `x-forwarded-for` ONLY when `TRUST_X_FORWARDED_FOR=true`
 * 3. Direct socket peer IP (`getRequestIP({ xForwardedFor: false })`)
 * In production, fails closed (`null`) if no trusted IP can be determined.
 */
async function resolveTrustedClientIp(opts: {
  trustXForwardedFor: boolean;
  isProduction: boolean;
}): Promise<string | null> {
  const { getRequestHeader, getRequestIP } = await import("@tanstack/react-start/server");

  const cfIp = getRequestHeader("cf-connecting-ip");
  if (cfIp) {
    const first = cfIp.split(",")[0]?.trim();
    if (first) return first;
  }

  if (opts.trustXForwardedFor) {
    const fwd = getRequestHeader("x-forwarded-for");
    if (fwd) {
      const first = fwd.split(",")[0]?.trim();
      if (first) return first;
    }
  }

  const socketIp = getRequestIP({ xForwardedFor: false });
  if (socketIp) return socketIp;

  return opts.isProduction ? null : "127.0.0.1";
}

async function resolveOrIssueServerReporterId(opts: {
  secret: string;
  isProduction: boolean;
}): Promise<string> {
  const { getCookie, setCookie } = await import("@tanstack/react-start/server");
  const { signReporterCookieValue, verifyReporterCookieValue } =
    await import("./phone-security.server");

  const existing = await verifyReporterCookieValue(opts.secret, getCookie(REPORTER_COOKIE_NAME));
  if (existing) {
    return existing;
  }

  const freshId = crypto.randomUUID();
  const signed = await signReporterCookieValue(opts.secret, freshId);
  setCookie(REPORTER_COOKIE_NAME, signed, {
    httpOnly: true,
    sameSite: "lax",
    secure: opts.isProduction,
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return freshId;
}

export const getPhoneBackendStatusFn = createServerFn({ method: "GET" }).handler(async () => {
  const { getServerEnvConfig, isLiveSupabaseConfigured } = await import("./phone-security.server");
  const cfg = getServerEnvConfig();
  const live = isLiveSupabaseConfigured(cfg);
  return {
    mode: (live ? "supabase" : "demo") as DataSourceMode,
    turnstileRequired: live && Boolean(cfg.turnstileSecretKey),
  };
});

export const lookupPhoneReputationFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => LookupInputSchema.parse(input))
  .handler(async ({ data }): Promise<LookupPhoneResponse> => {
    const normalized = normalizeIndianMobile(data.phone);
    if (!normalized.valid) {
      return { ok: false, error: normalized.error };
    }

    const {
      checkSharedRateLimit,
      createSupabaseAdminClient,
      fetchPhoneReputationFromSupabase,
      getServerEnvConfig,
      hmacSha256Hex,
      isLiveSupabaseConfigured,
    } = await import("./phone-security.server");

    const cfg = getServerEnvConfig();
    if (!isLiveSupabaseConfigured(cfg)) {
      return {
        ok: true,
        mode: "demo",
        turnstileRequired: false,
        reputation: null,
      };
    }

    const clientIp = await resolveTrustedClientIp({
      trustXForwardedFor: cfg.trustXForwardedFor,
      isProduction: cfg.isProduction,
    });
    if (!clientIp) {
      return { ok: false, error: "Unable to verify client network address." };
    }

    const secret = cfg.phoneHmacSecret!;
    const [phoneHmac, ipHash] = await Promise.all([
      hmacSha256Hex(secret, normalized.e164),
      hmacSha256Hex(secret, `ip:${clientIp}`),
    ]);

    const client = createSupabaseAdminClient(cfg);
    const allowed = await checkSharedRateLimit({
      client,
      bucketKey: `lookup:${ipHash}`,
      maxRequests: 30,
      windowSeconds: 60,
    });
    if (!allowed) {
      return { ok: false, error: "Too many lookup requests. Please wait a minute and try again." };
    }

    const reputation = await fetchPhoneReputationFromSupabase({ client, phoneHmac });

    return {
      ok: true,
      mode: "supabase",
      turnstileRequired: Boolean(cfg.turnstileSecretKey),
      reputation,
    };
  });

export const submitPhoneReportFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => ReportInputSchema.parse(input))
  .handler(async ({ data }): Promise<SubmitPhoneReportResponse> => {
    if (data.honeypot && data.honeypot.trim().length > 0) {
      return { ok: false, mode: "supabase", error: "Submission rejected.", code: "BOT_DETECTED" };
    }
    if (typeof data.formElapsedMs === "number" && data.formElapsedMs < 800) {
      return {
        ok: false,
        mode: "supabase",
        error: "Please wait a moment before submitting your report.",
        code: "TOO_FAST",
      };
    }

    const normalized = normalizeIndianMobile(data.phone);
    if (!normalized.valid) {
      return { ok: false, mode: "supabase", error: normalized.error, code: "INVALID_PHONE" };
    }

    const {
      checkSharedRateLimit,
      createSupabaseAdminClient,
      getServerEnvConfig,
      hmacSha256Hex,
      isLiveSupabaseConfigured,
      submitPhoneReportToSupabase,
      verifyTurnstileToken,
    } = await import("./phone-security.server");

    const cfg = getServerEnvConfig();
    if (!isLiveSupabaseConfigured(cfg)) {
      return {
        ok: false,
        mode: "demo",
        error: "Live Supabase community database is not configured.",
        code: "DEMO_MODE",
      };
    }

    const clientIp = await resolveTrustedClientIp({
      trustXForwardedFor: cfg.trustXForwardedFor,
      isProduction: cfg.isProduction,
    });
    if (!clientIp) {
      return {
        ok: false,
        mode: "supabase",
        error: "Unable to verify client network address.",
        code: "UNTRUSTED_CLIENT_IP",
      };
    }

    const secret = cfg.phoneHmacSecret!;
    const ipHash = await hmacSha256Hex(secret, `ip:${clientIp}`);
    const client = createSupabaseAdminClient(cfg);

    // Shared persistent burst check before external Turnstile call
    const burstAllowed = await checkSharedRateLimit({
      client,
      bucketKey: `report_burst:${ipHash}`,
      maxRequests: 6,
      windowSeconds: 60,
    });
    if (!burstAllowed) {
      return {
        ok: false,
        mode: "supabase",
        error: "Rate limit exceeded. Please wait before submitting another report.",
        code: "RATE_LIMITED",
      };
    }

    // Fail-closed anti-bot check when live community database is active
    if (cfg.turnstileSecretKey) {
      const check = await verifyTurnstileToken({
        secretKey: cfg.turnstileSecretKey,
        token: data.turnstileToken ?? "",
        remoteIp: clientIp,
      });
      if (!check.ok) {
        return {
          ok: false,
          mode: "supabase",
          error: check.error ?? "Anti-bot verification failed.",
          code: "CAPTCHA_FAILED",
        };
      }
    } else if (cfg.isProduction || !cfg.allowUnverifiedDevReports) {
      return {
        ok: false,
        mode: "supabase",
        error:
          "Anti-bot protection (TURNSTILE_SECRET_KEY) must be configured for public reporting.",
        code: "CAPTCHA_NOT_CONFIGURED",
      };
    }

    // Server-controlled signed HttpOnly cookie + IP hash (no client-controlled token trusted)
    const reporterId = await resolveOrIssueServerReporterId({
      secret,
      isProduction: cfg.isProduction,
    });
    const [phoneHmac, reporterHash] = await Promise.all([
      hmacSha256Hex(secret, normalized.e164),
      hmacSha256Hex(secret, `rep:${reporterId}`),
    ]);

    const result = await submitPhoneReportToSupabase({
      client,
      phoneHmac,
      verdict: data.verdict,
      category: data.category,
      reporterHash,
      ipHash,
    });

    if (!result.ok) {
      return {
        ok: false,
        mode: "supabase",
        error: result.message,
        code: result.errorCode,
      };
    }

    return {
      ok: true,
      mode: "supabase",
      reputation: result.reputation,
    };
  });
