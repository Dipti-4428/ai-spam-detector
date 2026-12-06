import { parsePhoneNumberFromString } from "libphonenumber-js";
import type { RiskLevel } from "./spam-classifier";

export const REPORT_CATEGORIES = ["Scam", "Fraud", "Telemarketing", "Robocall", "Unknown"] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number];
export type ReportVerdict = "spam" | "safe";
export type DataSourceMode = "supabase" | "demo";

export type CommunityStatus =
  "NO_REPORTS" | "VERIFIED_SAFE" | "LOW_ACTIVITY" | "SUSPICIOUS" | "HIGH_RISK_SPAM";

export type CategoryBreakdown = Record<ReportCategory, number>;

export type CommunityReputation = {
  totalReports: number;
  spamReports: number;
  safeReports: number;
  categories: CategoryBreakdown;
  lastReportedAt: string | null;
};

export type NormalizedIndianPhone =
  | {
      valid: true;
      e164: string;
      nationalNumber: string;
      display: string;
      maskedDisplay: string;
    }
  | {
      valid: false;
      error: string;
    };

export type PhoneAnalysis = {
  e164: string;
  display: string;
  maskedDisplay: string;
  mode: DataSourceMode;
  communityStatus: CommunityStatus;
  communityLabel: string;
  communityDescription: string;
  riskLevel: RiskLevel | null;
  safetyScore: number | null;
  confidence: number;
  isLikelySpam: boolean;
  heuristicSignals: string[];
  reputation: CommunityReputation;
  topCategory: ReportCategory | null;
  recommendation: string;
};

export function emptyCategoryBreakdown(): CategoryBreakdown {
  return {
    Scam: 0,
    Fraud: 0,
    Telemarketing: 0,
    Robocall: 0,
    Unknown: 0,
  };
}

export function emptyReputation(): CommunityReputation {
  return {
    totalReports: 0,
    spamReports: 0,
    safeReports: 0,
    categories: emptyCategoryBreakdown(),
    lastReportedAt: null,
  };
}

/**
 * Normalizes and validates Indian mobile numbers (+91 followed by 10 digits starting with 6-9).
 */
export function normalizeIndianMobile(rawInput: string): NormalizedIndianPhone {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { valid: false, error: "Please enter an Indian mobile number." };
  }

  const compact = trimmed.replace(/[\s\-().]/g, "");
  if (!/^\+?\d+$/.test(compact)) {
    return {
      valid: false,
      error: "Phone number may only contain digits, spaces, hyphens, parentheses, and a leading +.",
    };
  }

  if (compact.startsWith("+") && !compact.startsWith("+91")) {
    return {
      valid: false,
      error: "Only Indian mobile numbers (+91, starting with 6–9) are currently supported.",
    };
  }

  let candidate = compact;
  if (/^0091[6-9]\d{9}$/.test(compact)) {
    candidate = `+${compact.slice(2)}`;
  } else if (/^91[6-9]\d{9}$/.test(compact)) {
    candidate = `+${compact}`;
  } else if (/^0[6-9]\d{9}$/.test(compact)) {
    candidate = `+91${compact.slice(1)}`;
  } else if (/^[6-9]\d{9}$/.test(compact)) {
    candidate = `+91${compact}`;
  }

  const parsed = parsePhoneNumberFromString(candidate, "IN");
  if (!parsed || !parsed.isValid() || parsed.country !== "IN") {
    return {
      valid: false,
      error:
        "Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9 (e.g., +91 98765 43210).",
    };
  }

  const national = parsed.nationalNumber;
  if (!/^[6-9]\d{9}$/.test(national)) {
    return {
      valid: false,
      error:
        "Only Indian mobile numbers starting with 6, 7, 8, or 9 are supported (landlines/toll-free excluded).",
    };
  }

  const e164 = parsed.number;
  const display = `+91 ${national.slice(0, 5)} ${national.slice(5)}`;
  const maskedDisplay = `+91 ${national.slice(0, 2)}••••${national.slice(6)}`;

  return {
    valid: true,
    e164,
    nationalNumber: national,
    display,
    maskedDisplay,
  };
}

/**
 * Informational pattern observations on the 10-digit Indian mobile subscriber number.
 * Strictly advisory: never independently classifies a number as spam or high risk.
 */
export function analyzePhoneHeuristics(e164: string): string[] {
  const national = e164.replace(/^\+91/, "");
  const signals: string[] = [];

  if (/^(\d)\1{9}$/.test(national)) {
    signals.push("All digits identical (common placeholder or spoofed caller ID pattern)");
  } else if (/(\d)\1{5,}/.test(national)) {
    signals.push("Long repeated digit sequence");
  }

  const uniqueDigits = new Set(national.split("")).size;
  if (uniqueDigits <= 2 && signals.length === 0) {
    signals.push("Very low digit diversity (synthetic or vanity pattern)");
  }

  const ascending = "01234567890123456789";
  const descending = "98765432109876543210";
  if (
    ascending.includes(national.slice(0, 7)) ||
    descending.includes(national.slice(0, 7)) ||
    ascending.includes(national.slice(3)) ||
    descending.includes(national.slice(3))
  ) {
    signals.push("Sequential digit run (commonly used in test or synthetic numbers)");
  }

  if (/^([6-9]\d)\1{4}$/.test(national)) {
    signals.push("Repeating two-digit alternating pattern");
  }

  return signals;
}

/**
 * Classifies community spam risk using exact approved spam-report count thresholds:
 *   0   -> No reports found
 *   1-2 -> Low
 *   3-5 -> Medium
 *   6+  -> High
 * Safe votes never dilute spam-report thresholds.
 */
export function classifyCommunityStatus(reputation: CommunityReputation): {
  status: CommunityStatus;
  label: string;
  description: string;
} {
  const { totalReports, spamReports, safeReports } = reputation;

  if (totalReports === 0) {
    return {
      status: "NO_REPORTS",
      label: "No reports found",
      description:
        "No reports found for this number yet. Absence of reports does not mean the number is verified safe.",
    };
  }

  // Spam count thresholds cannot be diluted by safe votes
  if (spamReports >= 6) {
    return {
      status: "HIGH_RISK_SPAM",
      label: "High — 6+ Spam Reports",
      description: `${spamReports} community spam report${spamReports === 1 ? "" : "s"} recorded (${totalReports} total reports).`,
    };
  }

  if (spamReports >= 3) {
    return {
      status: "SUSPICIOUS",
      label: "Medium — 3–5 Spam Reports",
      description: `${spamReports} community spam reports recorded (${totalReports} total reports). Exercise caution.`,
    };
  }

  if (spamReports >= 1) {
    return {
      status: "LOW_ACTIVITY",
      label: "Low — 1–2 Spam Reports",
      description: `${spamReports} community spam report${spamReports > 1 ? "s" : ""} recorded (${totalReports} total).`,
    };
  }

  // Zero spam reports and at least 3 safe votes
  if (safeReports >= 3) {
    return {
      status: "VERIFIED_SAFE",
      label: "Community Verified Safe",
      description: `${safeReports} community members marked this number as safe with 0 spam reports.`,
    };
  }

  return {
    status: "LOW_ACTIVITY",
    label: "Unverified — Insufficient Safe Votes",
    description: `${safeReports} safe vote${safeReports > 1 ? "s" : ""} recorded so far (at least 3 with 0 spam reports needed for Community Verified Safe status).`,
  };
}

export function getTopCategory(categories: CategoryBreakdown): ReportCategory | null {
  let best: ReportCategory | null = null;
  let bestCount = 0;

  for (const cat of REPORT_CATEGORIES) {
    const count = categories[cat];
    if (count > bestCount) {
      bestCount = count;
      best = cat;
    }
  }
  return best;
}

export function buildPhoneAnalysis(
  normalized: Extract<NormalizedIndianPhone, { valid: true }>,
  reputation: CommunityReputation,
  mode: DataSourceMode,
): PhoneAnalysis {
  // Purely informational; decoupled from risk classification
  const heuristicSignals = analyzePhoneHeuristics(normalized.e164);
  const community = classifyCommunityStatus(reputation);
  const topCategory = getTopCategory(reputation.categories);

  let riskLevel: RiskLevel | null = null;
  let safetyScore: number | null = null;
  let isLikelySpam = false;

  if (community.status === "HIGH_RISK_SPAM") {
    riskLevel = "HIGH";
    isLikelySpam = true;
    safetyScore = Math.max(5, 32 - Math.min(27, reputation.spamReports * 2));
  } else if (community.status === "SUSPICIOUS") {
    riskLevel = "MEDIUM";
    isLikelySpam = true;
    safetyScore = Math.max(25, 52 - reputation.spamReports * 5);
  } else if (community.status === "LOW_ACTIVITY" && reputation.spamReports >= 1) {
    riskLevel = "LOW";
    isLikelySpam = false;
    safetyScore = 68 - reputation.spamReports * 6;
  } else if (community.status === "VERIFIED_SAFE") {
    riskLevel = "LOW";
    isLikelySpam = false;
    safetyScore = Math.min(98, 86 + Math.min(12, reputation.safeReports * 2));
  } else {
    // NO_REPORTS or 1-2 safe-only votes: strictly unverified (never "LOW RISK" or "Safe")
    riskLevel = null;
    isLikelySpam = false;
    safetyScore = null;
  }

  let confidence: number;
  if (reputation.spamReports >= 6 || reputation.safeReports >= 6) {
    confidence = 92;
  } else if (reputation.spamReports >= 3 || reputation.safeReports >= 3) {
    confidence = 78;
  } else if (reputation.totalReports >= 1) {
    confidence = 60;
  } else {
    confidence = 0;
  }

  let recommendation: string;
  if (community.status === "HIGH_RISK_SPAM" || community.status === "SUSPICIOUS") {
    recommendation =
      "Caution advised based on community spam reports. Do not share OTPs, UPI PINs, or bank details. Consider blocking and reporting on Sanchar Saathi / Chakshu.";
  } else if (community.status === "LOW_ACTIVITY" && reputation.spamReports >= 1) {
    recommendation =
      "A small number of spam reports exist for this number. Verify the caller independently before sharing any information.";
  } else if (community.status === "VERIFIED_SAFE") {
    recommendation =
      "Multiple community members marked this number as safe with zero spam reports, though you should still never share OTPs or financial credentials.";
  } else if (heuristicSignals.length > 0) {
    recommendation =
      "No reports found in the community database, though the digit pattern looks unusual. Verify the caller through an official website or app before acting.";
  } else {
    recommendation =
      "No reports found yet—do not assume this number is safe. Stay cautious with unsolicited calls requesting money, KYC updates, or OTPs.";
  }

  return {
    e164: normalized.e164,
    display: normalized.display,
    maskedDisplay: normalized.maskedDisplay,
    mode,
    communityStatus: community.status,
    communityLabel: community.label,
    communityDescription: community.description,
    riskLevel,
    safetyScore,
    confidence,
    isLikelySpam,
    heuristicSignals,
    reputation,
    topCategory,
    recommendation,
  };
}
