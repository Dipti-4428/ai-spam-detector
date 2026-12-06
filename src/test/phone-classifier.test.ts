import { describe, expect, it } from "vitest";
import {
  analyzePhoneHeuristics,
  buildPhoneAnalysis,
  emptyCategoryBreakdown,
  emptyReputation,
  normalizeIndianMobile,
  REPORT_CATEGORIES,
  type CommunityReputation,
} from "@/lib/phone-classifier";
import { analyzeMessage } from "@/lib/spam-classifier";

describe("normalizeIndianMobile", () => {
  it("normalizes common Indian mobile formats to E.164", () => {
    for (const input of [
      "9876543210",
      "09876543210",
      "919876543210",
      "+91 98765 43210",
      "+91-98765-43210",
      "00919876543210",
    ]) {
      const res = normalizeIndianMobile(input);
      expect(res.valid).toBe(true);
      if (res.valid) {
        expect(res.e164).toBe("+919876543210");
        expect(res.display).toBe("+91 98765 43210");
        expect(res.maskedDisplay).toBe("+91 98••••3210");
      }
    }
  });

  it("rejects non-Indian, landline, or invalid numbers", () => {
    expect(normalizeIndianMobile("").valid).toBe(false);
    expect(normalizeIndianMobile("+1 415 555 2671").valid).toBe(false);
    expect(normalizeIndianMobile("5123456789").valid).toBe(false);
    expect(normalizeIndianMobile("01123456789").valid).toBe(false);
    expect(normalizeIndianMobile("98765").valid).toBe(false);
    expect(normalizeIndianMobile("98765abc10").valid).toBe(false);
  });
});

describe("phone heuristics decoupling & community status thresholds", () => {
  const sample = normalizeIndianMobile("9700011223");
  const repeated = normalizeIndianMobile("9999999999");
  if (!sample.valid || !repeated.valid) throw new Error("Expected valid samples");

  it("keeps pattern heuristics strictly informational without setting spam or risk", () => {
    expect(analyzePhoneHeuristics("+919999999999").length).toBeGreaterThan(0);
    expect(analyzePhoneHeuristics("+919876543210").length).toBeGreaterThan(0);
    expect(analyzePhoneHeuristics("+919700011223").length).toBe(0);

    const analysis = buildPhoneAnalysis(repeated, emptyReputation(), "demo");
    expect(analysis.heuristicSignals.length).toBeGreaterThan(0);
    expect(analysis.communityStatus).toBe("NO_REPORTS");
    expect(analysis.communityLabel).toBe("No reports found");
    expect(analysis.isLikelySpam).toBe(false);
    expect(analysis.riskLevel).toBeNull();
    expect(analysis.safetyScore).toBeNull();
  });

  it("distinguishes 0 reports (No reports found) from VERIFIED_SAFE", () => {
    const noRep = buildPhoneAnalysis(sample, emptyReputation(), "demo");
    expect(noRep.communityStatus).toBe("NO_REPORTS");
    expect(noRep.communityLabel).toBe("No reports found");
    expect(noRep.riskLevel).toBeNull();
    expect(noRep.safetyScore).toBeNull();
    expect(noRep.isLikelySpam).toBe(false);

    const twoSafe: CommunityReputation = {
      ...emptyReputation(),
      totalReports: 2,
      safeReports: 2,
    };
    const tooFewSafe = buildPhoneAnalysis(sample, twoSafe, "supabase");
    expect(tooFewSafe.communityStatus).toBe("LOW_ACTIVITY");
    expect(tooFewSafe.riskLevel).toBeNull();
    expect(tooFewSafe.safetyScore).toBeNull();

    const threeSafe: CommunityReputation = {
      ...emptyReputation(),
      totalReports: 3,
      safeReports: 3,
    };
    const verified = buildPhoneAnalysis(sample, threeSafe, "supabase");
    expect(verified.communityStatus).toBe("VERIFIED_SAFE");
    expect(verified.riskLevel).toBe("LOW");
    expect(verified.safetyScore).toBeGreaterThanOrEqual(86);
  });

  it("enforces exact spam thresholds (1-2 Low, 3-5 Medium, 6+ High) without safe-vote dilution", () => {
    expect(REPORT_CATEGORIES).toEqual(["Scam", "Fraud", "Telemarketing", "Robocall", "Unknown"]);

    // 1-2 spam reports -> Low (even with 20 safe votes)
    const lowDiluted: CommunityReputation = {
      totalReports: 22,
      spamReports: 2,
      safeReports: 20,
      categories: { ...emptyCategoryBreakdown(), Telemarketing: 2 },
      lastReportedAt: null,
    };
    const lowAnalysis = buildPhoneAnalysis(sample, lowDiluted, "supabase");
    expect(lowAnalysis.communityStatus).toBe("LOW_ACTIVITY");
    expect(lowAnalysis.riskLevel).toBe("LOW");
    expect(lowAnalysis.isLikelySpam).toBe(false);

    // 3-5 spam reports -> Medium (even with 30 safe votes)
    const medDiluted: CommunityReputation = {
      totalReports: 33,
      spamReports: 3,
      safeReports: 30,
      categories: { ...emptyCategoryBreakdown(), Scam: 3 },
      lastReportedAt: null,
    };
    const medAnalysis = buildPhoneAnalysis(sample, medDiluted, "supabase");
    expect(medAnalysis.communityStatus).toBe("SUSPICIOUS");
    expect(medAnalysis.riskLevel).toBe("MEDIUM");
    expect(medAnalysis.isLikelySpam).toBe(true);

    // 6+ spam reports -> High (even with 50 safe votes)
    const highDiluted: CommunityReputation = {
      totalReports: 56,
      spamReports: 6,
      safeReports: 50,
      categories: { ...emptyCategoryBreakdown(), Fraud: 4, Robocall: 2 },
      lastReportedAt: null,
    };
    const highAnalysis = buildPhoneAnalysis(sample, highDiluted, "supabase");
    expect(highAnalysis.communityStatus).toBe("HIGH_RISK_SPAM");
    expect(highAnalysis.riskLevel).toBe("HIGH");
    expect(highAnalysis.isLikelySpam).toBe(true);
    expect(highAnalysis.topCategory).toBe("Fraud");
  });
});

describe("existing message spam classifier regression", () => {
  it("preserves spam and safe classification behavior", () => {
    const spam = analyzeMessage(
      "Congratulations! You have won ₹50,000. Click here to claim your prize now.",
    );
    expect(spam.isSpam).toBe(true);

    const safe = analyzeMessage(
      "Hi, are you coming to college tomorrow? Our practical starts at 10 AM.",
    );
    expect(safe.isSpam).toBe(false);

    const bankNotice = analyzeMessage(
      "Your OTP for login is 123456. Never share your OTP with anyone.",
    );
    expect(bankNotice.isSpam).toBe(false);
  });
});
