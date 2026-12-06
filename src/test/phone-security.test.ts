import { describe, expect, it, vi } from "vitest";
import {
  checkSharedRateLimit,
  hmacSha256Hex,
  isLiveSupabaseConfigured,
  mapDbRowToReputation,
  MIN_HMAC_SECRET_LENGTH,
  signReporterCookieValue,
  verifyReporterCookieValue,
} from "@/lib/phone-security.server";

describe("phone security helpers", () => {
  const validSecret = "test-hmac-secret-at-least-32-chars-long";

  it("produces deterministic, irreversible 64-char hex HMAC digests", async () => {
    const h1 = await hmacSha256Hex(validSecret, "+919876543210");
    const h2 = await hmacSha256Hex(validSecret, "+919876543210");
    const h3 = await hmacSha256Hex(validSecret, "+919876543211");

    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).not.toContain("9876543210");
  });

  it("requires at least 32 characters for PHONE_HMAC_SECRET", async () => {
    expect(MIN_HMAC_SECRET_LENGTH).toBe(32);
    await expect(
      hmacSha256Hex("31-chars-long-secret-0123456789", "+919876543210"),
    ).rejects.toThrow();

    expect(
      isLiveSupabaseConfigured({
        supabaseUrl: "https://demo.supabase.co",
        supabaseServiceRoleKey: "service-role-key",
        phoneHmacSecret: "under-32-characters-secret",
        turnstileSecretKey: undefined,
        trustXForwardedFor: false,
        allowUnverifiedDevReports: false,
        isProduction: false,
      }),
    ).toBe(false);

    expect(
      isLiveSupabaseConfigured({
        supabaseUrl: "https://demo.supabase.co",
        supabaseServiceRoleKey: "service-role-key",
        phoneHmacSecret: validSecret,
        turnstileSecretKey: undefined,
        trustXForwardedFor: false,
        allowUnverifiedDevReports: false,
        isProduction: false,
      }),
    ).toBe(true);
  });

  it("signs and verifies server-controlled HttpOnly reporter cookies", async () => {
    const id = "11111111-2222-4333-8444-555555555555";
    const signed = await signReporterCookieValue(validSecret, id);

    expect(await verifyReporterCookieValue(validSecret, signed)).toBe(id);
    expect(
      await verifyReporterCookieValue(validSecret, `${id}.00000000000000000000000000000000`),
    ).toBeNull();
    expect(await verifyReporterCookieValue(validSecret, "tampered")).toBeNull();
    expect(await verifyReporterCookieValue(validSecret, undefined)).toBeNull();
  });

  it("delegates shared rate limiting to Postgres RPC and fails closed on error", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "db unavailable" } });

    const mockClient = { rpc } as unknown as Parameters<typeof checkSharedRateLimit>[0]["client"];

    await expect(
      checkSharedRateLimit({
        client: mockClient,
        bucketKey: "lookup:abc",
        maxRequests: 30,
        windowSeconds: 60,
      }),
    ).resolves.toBe(true);

    await expect(
      checkSharedRateLimit({
        client: mockClient,
        bucketKey: "lookup:abc",
        maxRequests: 30,
        windowSeconds: 60,
      }),
    ).resolves.toBe(false);

    await expect(
      checkSharedRateLimit({
        client: mockClient,
        bucketKey: "lookup:abc",
        maxRequests: 30,
        windowSeconds: 60,
      }),
    ).rejects.toThrow("Shared rate limit check failed");
  });

  it("maps database reputation row cleanly", () => {
    const mapped = mapDbRowToReputation({
      phone_hmac: "abc",
      total_reports: 6,
      spam_reports: 5,
      safe_reports: 1,
      scam_count: 2,
      fraud_count: 1,
      telemarketing_count: 1,
      robocall_count: 1,
      unknown_count: 0,
      last_reported_at: "2026-01-01T00:00:00Z",
    });

    expect(mapped.totalReports).toBe(6);
    expect(mapped.categories.Scam).toBe(2);
    expect(mapped.categories.Fraud).toBe(1);
    expect(mapped.categories.Unknown).toBe(0);
  });
});
