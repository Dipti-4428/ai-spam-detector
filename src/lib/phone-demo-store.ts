import {
  emptyCategoryBreakdown,
  emptyReputation,
  type CommunityReputation,
  type ReportCategory,
  type ReportVerdict,
} from "./phone-classifier";

const DEMO_REPUTATION_KEY = "phone-detector-demo-reports";
const DEMO_SUBMISSIONS_KEY = "phone-detector-demo-submissions";

type DemoSeedEntry = {
  e164: string;
  reputation: CommunityReputation;
};

// Clearly labelled synthetic demo examples (hashed in browser before storage)
const DEMO_SEEDS: DemoSeedEntry[] = [
  {
    e164: "+919876543210",
    reputation: {
      totalReports: 15,
      spamReports: 14,
      safeReports: 1,
      categories: {
        Scam: 8,
        Fraud: 3,
        Telemarketing: 2,
        Robocall: 1,
        Unknown: 0,
      },
      lastReportedAt: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
    },
  },
  {
    e164: "+919811122233",
    reputation: {
      totalReports: 5,
      spamReports: 4,
      safeReports: 1,
      categories: {
        Scam: 1,
        Fraud: 0,
        Telemarketing: 2,
        Robocall: 1,
        Unknown: 0,
      },
      lastReportedAt: new Date(Date.now() - 1000 * 60 * 60 * 5).toISOString(),
    },
  },
  {
    e164: "+919123456789",
    reputation: {
      totalReports: 5,
      spamReports: 0,
      safeReports: 5,
      categories: emptyCategoryBreakdown(),
      lastReportedAt: new Date(Date.now() - 1000 * 60 * 60 * 12).toISOString(),
    },
  },
];

async function demoHash(e164: string): Promise<string> {
  const bytes = new TextEncoder().encode(`demo-local-only:${e164}`);
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Minimal deterministic fallback for non-secure test contexts without SubtleCrypto
  let hash = 2166136261;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16)}`;
}

async function readDemoMap(): Promise<Record<string, CommunityReputation>> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(DEMO_REPUTATION_KEY);
    if (raw) {
      return JSON.parse(raw) as Record<string, CommunityReputation>;
    }
  } catch {
    // Ignore corrupt localStorage and reseed
  }

  const seeded: Record<string, CommunityReputation> = {};
  for (const seed of DEMO_SEEDS) {
    const key = await demoHash(seed.e164);
    seeded[key] = seed.reputation;
  }
  try {
    window.localStorage.setItem(DEMO_REPUTATION_KEY, JSON.stringify(seeded));
  } catch {
    // Ignore storage quota errors
  }
  return seeded;
}

type DemoSubmissionLog = {
  hashesByDay: Record<string, string[]>;
  timestamps: number[];
};

function readDemoSubmissions(): DemoSubmissionLog {
  if (typeof window === "undefined") return { hashesByDay: {}, timestamps: [] };
  try {
    const raw = window.localStorage.getItem(DEMO_SUBMISSIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DemoSubmissionLog>;
      return {
        hashesByDay: parsed.hashesByDay ?? {},
        timestamps: Array.isArray(parsed.timestamps) ? parsed.timestamps : [],
      };
    }
  } catch {
    // Ignore parse errors
  }
  return { hashesByDay: {}, timestamps: [] };
}

function writeDemoSubmissions(log: DemoSubmissionLog): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DEMO_SUBMISSIONS_KEY, JSON.stringify(log));
  } catch {
    // Ignore storage quota errors
  }
}

export async function lookupDemoReputation(e164: string): Promise<CommunityReputation> {
  const map = await readDemoMap();
  const key = await demoHash(e164);
  return map[key] ?? emptyReputation();
}

export async function submitDemoReport(params: {
  e164: string;
  verdict: ReportVerdict;
  category: ReportCategory | null;
}): Promise<{ ok: true; reputation: CommunityReputation } | { ok: false; error: string }> {
  const key = await demoHash(params.e164);
  const today = new Date().toISOString().slice(0, 10);
  const now = Date.now();
  const log = readDemoSubmissions();

  // Mirror server-side duplicate & rate-limit behavior in demo mode
  const recent10m = log.timestamps.filter((t) => now - t < 10 * 60 * 1000);
  if (recent10m.length >= 5) {
    return {
      ok: false,
      error: "Demo rate limit reached (max 5 reports per 10 minutes). Please wait a few minutes.",
    };
  }

  const todayHashes = log.hashesByDay[today] ?? [];
  if (todayHashes.includes(key)) {
    return {
      ok: false,
      error: "You already submitted a local demo report for this number today.",
    };
  }

  const map = await readDemoMap();
  const current = map[key] ?? emptyReputation();
  const nextCategories = { ...current.categories };
  if (params.verdict === "spam" && params.category) {
    nextCategories[params.category] = (nextCategories[params.category] ?? 0) + 1;
  }

  const updated: CommunityReputation = {
    totalReports: current.totalReports + 1,
    spamReports: current.spamReports + (params.verdict === "spam" ? 1 : 0),
    safeReports: current.safeReports + (params.verdict === "safe" ? 1 : 0),
    categories: nextCategories,
    lastReportedAt: new Date(now).toISOString(),
  };

  map[key] = updated;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(DEMO_REPUTATION_KEY, JSON.stringify(map));
    } catch {
      // Ignore quota errors
    }
  }

  log.hashesByDay[today] = [...todayHashes, key];
  log.timestamps = [...recent10m, now];
  writeDemoSubmissions(log);

  return { ok: true, reputation: updated };
}
