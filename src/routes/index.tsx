import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  ShieldCheck,
  Sparkles,
  Trash2,
  MessageSquare,
  Mail,
  Brain,
  ScanSearch,
  CheckCircle2,
  Smartphone,
  Fish,
  Users,
  AlertTriangle,
  History,
  Lightbulb,
  Landmark,
  Globe,
  Menu,
  X,
  Lock,
  Phone,
} from "lucide-react";
import { type Analysis, type RiskLevel } from "@/lib/spam-classifier";
import {
  type CommunityStatus,
  type DataSourceMode,
  type PhoneAnalysis,
} from "@/lib/phone-classifier";
import { MessageAnalyzer, type MsgType } from "@/components/MessageAnalyzer";
import { PhoneAnalyzer } from "@/components/PhoneAnalyzer";
import { RiskBadge } from "@/components/RiskBadge";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "AI Spam Detector — Message & Phone Scam Checker" },
      {
        name: "description",
        content:
          "Check SMS, WhatsApp, email messages and Indian phone numbers for spam, scams and phishing with an instant AI risk score.",
      },
      { property: "og:title", content: "AI Spam Detector" },
      {
        property: "og:description",
        content:
          "Analyze messages and Indian phone numbers to get a SPAM verdict, safety score and community risk level.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

type AnalyzerMode = "message" | "phone";

type HistoryItem = {
  id: number;
  kind?: "message" | "phone";
  channel?: MsgType | "Phone";
  sourceMode?: DataSourceMode;
  message: string;
  isSpam: boolean;
  communityStatus?: CommunityStatus;
  confidence: number;
  risk: RiskLevel | null;
  date: string;
};

const HKEY = "spam-detector-history";

const NAV = [
  ["home", "Home"],
  ["analyzer", "Analyzer"],
  ["history", "History"],
  ["tips", "Safety Tips"],
];

function Index() {
  const [mode, setMode] = useState<AnalyzerMode>("message");
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    try {
      const h = localStorage.getItem(HKEY);
      if (h) {
        const parsed = JSON.parse(h);
        if (Array.isArray(parsed)) setHistory(parsed as HistoryItem[]);
      }
    } catch {
      // Ignore corrupt localStorage
    }
  }, []);

  const save = (h: HistoryItem[]) => {
    setHistory(h);
    try {
      localStorage.setItem(HKEY, JSON.stringify(h));
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleMessageAnalyzed = ({
    message,
    analysis,
    channel,
  }: {
    message: string;
    analysis: Analysis;
    channel: MsgType;
  }) => {
    const nextItem: HistoryItem = {
      id: Date.now(),
      kind: "message",
      channel,
      message,
      isSpam: analysis.isSpam,
      confidence: analysis.confidence,
      risk: analysis.riskLevel,
      date: new Date().toLocaleString(),
    };
    save([nextItem, ...history].slice(0, 100));
  };

  const handlePhoneChecked = (analysis: PhoneAnalysis) => {
    // Store only masked phone number in local history so raw numbers are never persisted
    const nextItem: HistoryItem = {
      id: Date.now(),
      kind: "phone",
      channel: "Phone",
      sourceMode: analysis.mode,
      message: analysis.maskedDisplay,
      isSpam: analysis.isLikelySpam,
      communityStatus: analysis.communityStatus,
      confidence: analysis.confidence,
      risk: analysis.riskLevel,
      date: new Date().toLocaleString(),
    };
    save([nextItem, ...history].slice(0, 100));
  };

  const total = history.length;
  const spam = history.filter((h) => h.isSpam).length;
  const safe = history.filter(
    (h) =>
      !h.isSpam &&
      h.risk !== null &&
      h.communityStatus !== "NO_REPORTS" &&
      !(h.kind === "phone" && h.communityStatus === "LOW_ACTIVITY"),
  ).length;
  const rate = total ? Math.round((spam / total) * 100) : 0;

  return (
    <div className="min-h-screen bg-background">
      <nav className="sticky top-0 z-20 border-b border-border bg-card/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <a href="#home" className="flex items-center gap-2 font-bold text-foreground">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-brand text-primary-foreground">
              <ShieldCheck className="h-4 w-4" />
            </span>
            AI Spam Detector
          </a>
          <div className="hidden gap-1 sm:flex">
            {NAV.map(([id, l]) => (
              <a key={id} href={`#${id}`} className="nav-link">
                {l}
              </a>
            ))}
          </div>
          <button
            type="button"
            className="sm:hidden"
            aria-label="Menu"
            onClick={() => setMenu(!menu)}
          >
            {menu ? <X /> : <Menu />}
          </button>
        </div>
        {menu && (
          <div className="flex flex-col border-t border-border px-4 py-2 sm:hidden">
            {NAV.map(([id, l]) => (
              <a key={id} href={`#${id}`} onClick={() => setMenu(false)} className="nav-link">
                {l}
              </a>
            ))}
          </div>
        )}
      </nav>

      <main className="mx-auto max-w-5xl px-4">
        <header id="home" className="scroll-mt-20 py-12 text-center sm:py-16">
          <span className="chip-static mx-auto mb-4 w-fit">
            <Sparkles className="h-4 w-4 text-primary" /> NLP &amp; Community Threat Check
          </span>
          <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-5xl">
            AI Spam <span className="text-gradient-brand">Message &amp; Phone Detector</span>
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-muted-foreground">
            Detect spam, scams, phishing in SMS, WhatsApp, and email messages, or check Indian
            mobile numbers with community reputation.
          </p>
        </header>

        <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Total Analyzed" value={total} />
          <Stat label="Spam Detected" value={spam} tone="text-spam" />
          <Stat label="Safe / Verified" value={safe} tone="text-safe" />
          <Stat label="Spam Rate" value={`${rate}%`} tone="text-primary" />
        </section>

        <section id="analyzer" className="card mt-8 scroll-mt-20">
          <div className="mb-5 flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="section-title mb-0">
              {mode === "message" ? (
                <>
                  <ScanSearch className="h-5 w-5 text-primary" /> Message Analyzer
                </>
              ) : (
                <>
                  <Phone className="h-5 w-5 text-primary" /> Phone Number Checker
                </>
              )}
            </h2>
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Analyzer mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "message"}
                onClick={() => setMode("message")}
                className={mode === "message" ? "tab tab-active" : "tab"}
              >
                <MessageSquare className="h-4 w-4" /> Message Analyzer
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "phone"}
                onClick={() => setMode("phone")}
                className={mode === "phone" ? "tab tab-active" : "tab"}
              >
                <Phone className="h-4 w-4" /> Phone Number Checker
              </button>
            </div>
          </div>

          {/* Keep both mounted so typed text/phone inputs & results persist across tab switches */}
          <div className={mode === "message" ? "" : "hidden"}>
            <MessageAnalyzer resultCount={total} onAnalyzed={handleMessageAnalyzed} />
          </div>
          <div className={mode === "phone" ? "" : "hidden"}>
            <PhoneAnalyzer onChecked={handlePhoneChecked} />
          </div>
        </section>

        <section id="history" className="mt-12 scroll-mt-20">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="section-title mb-0">
              <History className="h-5 w-5 text-primary" /> Analysis History
            </h2>
            {history.length > 0 && (
              <button
                type="button"
                onClick={() => save([])}
                className="btn-secondary py-1.5 text-xs"
              >
                <Trash2 className="h-3.5 w-3.5" /> Clear History
              </button>
            )}
          </div>
          {history.length === 0 ? (
            <div className="card text-center text-sm text-muted-foreground">
              No messages or numbers analyzed yet.
            </div>
          ) : (
            <div className="card overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="p-3">Type</th>
                    <th className="p-3">Input</th>
                    <th className="p-3">Result</th>
                    <th className="p-3">Confidence</th>
                    <th className="p-3">Risk</th>
                    <th className="p-3">Date/Time</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => {
                    const isPhone = h.kind === "phone";
                    const verdictLabel = isPhone
                      ? h.communityStatus === "NO_REPORTS"
                        ? "NO REPORTS FOUND"
                        : h.communityStatus === "VERIFIED_SAFE"
                          ? "VERIFIED SAFE"
                          : h.communityStatus === "HIGH_RISK_SPAM"
                            ? "HIGH SPAM RISK"
                            : h.communityStatus === "SUSPICIOUS"
                              ? "MEDIUM RISK"
                              : h.risk === "LOW"
                                ? "LOW REPORTS"
                                : "UNVERIFIED"
                      : h.isSpam
                        ? "SPAM"
                        : "NOT SPAM";
                    const verdictTone = isPhone
                      ? h.communityStatus === "HIGH_RISK_SPAM"
                        ? "text-spam"
                        : h.communityStatus === "SUSPICIOUS"
                          ? "text-warn"
                          : h.communityStatus === "VERIFIED_SAFE"
                            ? "text-safe"
                            : "text-muted-foreground"
                      : h.isSpam
                        ? "text-spam"
                        : "text-safe";

                    return (
                      <tr key={h.id} className="border-b border-border last:border-0">
                        <td className="p-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="badge badge-info">
                              {h.channel ?? (isPhone ? "Phone" : "Message")}
                            </span>
                            {isPhone && h.sourceMode && (
                              <span
                                className={`badge ${
                                  h.sourceMode === "supabase" ? "badge-low" : "badge-medium"
                                }`}
                              >
                                {h.sourceMode === "supabase" ? "Live" : "Demo"}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="max-w-[220px] truncate p-3 text-foreground">
                          {isPhone ? h.message : `"${h.message}"`}
                        </td>
                        <td className={`p-3 font-semibold ${verdictTone}`}>{verdictLabel}</td>
                        <td className="p-3">{h.confidence}%</td>
                        <td className="p-3">
                          <RiskBadge level={h.risk} />
                        </td>
                        <td className="whitespace-nowrap p-3 text-xs text-muted-foreground">
                          {h.date}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section id="tips" className="mt-12 scroll-mt-20">
          <h2 className="section-title">
            <Lightbulb className="h-5 w-5 text-primary" /> Stay Safe From Spam &amp; Scams
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[
              "Never share your OTP or password.",
              "Don't click unknown links.",
              "Verify unexpected prize or lottery messages.",
              "Don't send money because of an urgent message.",
              "Check the sender or phone number before responding.",
              "Use official websites or apps for verification.",
            ].map((t) => (
              <div key={t} className="card flex items-start gap-3 text-sm text-foreground">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                {t}
              </div>
            ))}
          </div>
        </section>

        <section className="mt-12">
          <h2 className="section-title">
            <Brain className="h-5 w-5 text-primary" /> How It Works
          </h2>
          <div className="grid gap-4 sm:grid-cols-4">
            {(
              [
                [MessageSquare, "Enter Message or Number"],
                [Brain, "AI & Pattern Analysis"],
                [ScanSearch, "Threats & Reports Checked"],
                [CheckCircle2, "Risk & Classification Generated"],
              ] as const
            ).map(([I, t], i) => (
              <div key={t} className="card text-center">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-brand text-primary-foreground">
                  <I className="h-5 w-5" />
                </div>
                <p className="mt-3 text-xs font-semibold text-muted-foreground">Step {i + 1}</p>
                <p className="mt-1 text-sm font-medium text-foreground">{t}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-12">
          <h2 className="section-title">
            <Globe className="h-5 w-5 text-primary" /> Real-World Applications
          </h2>
          <div className="flex flex-wrap gap-3">
            {(
              [
                [Smartphone, "SMS spam filtering"],
                [Phone, "Phone scam lookup"],
                [Mail, "Email spam detection"],
                [Fish, "Phishing detection"],
                [AlertTriangle, "Scam prevention"],
                [Users, "Community spam reporting"],
                [Landmark, "Banking security"],
              ] as const
            ).map(([I, t]) => (
              <span key={t} className="chip-static">
                <I className="h-4 w-4 text-primary" />
                {t}
              </span>
            ))}
          </div>
        </section>
      </main>

      <footer className="mt-16 border-t border-border py-8 text-center">
        <p className="text-sm font-semibold text-foreground">
          AI Spam Detector — Message &amp; Phone Protection
        </p>
        <p className="mx-auto mt-2 max-w-lg px-4 text-xs text-muted-foreground">
          This tool provides an automated risk assessment and community-sourced signals, and should
          not be treated as a guaranteed security verdict.
        </p>
      </footer>
    </div>
  );
}

function Stat({
  label,
  value,
  tone = "text-foreground",
}: {
  label: string;
  value: number | string;
  tone?: string;
}) {
  return (
    <div className="card">
      <p className={`text-3xl font-bold ${tone}`}>{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{label}</p>
    </div>
  );
}
