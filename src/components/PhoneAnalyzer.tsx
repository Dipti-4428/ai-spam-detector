import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  HelpCircle,
  Info,
  Loader2,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import {
  buildPhoneAnalysis,
  normalizeIndianMobile,
  REPORT_CATEGORIES,
  type CommunityStatus,
  type PhoneAnalysis,
  type ReportCategory,
  type ReportVerdict,
} from "@/lib/phone-classifier";
import { lookupDemoReputation, submitDemoReport } from "@/lib/phone-demo-store";
import {
  getPhoneBackendStatusFn,
  lookupPhoneReputationFn,
  submitPhoneReportFn,
} from "@/lib/phone-server";
import { RiskBadge } from "./RiskBadge";

const PHONE_SAMPLES = [
  { label: "Demo High (6+)", value: "98765 43210" },
  { label: "Demo Medium (3–5)", value: "98111 22233" },
  { label: "Demo Verified Safe", value: "91234 56789" },
  { label: "No Reports Number", value: "97000 11223" },
  { label: "Pattern Observation", value: "99999 99999" },
];

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
      theme?: "light" | "dark" | "auto";
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

function TurnstileWidget({
  siteKey,
  resetSignal,
  onToken,
}: {
  siteKey: string;
  resetSignal: number;
  onToken: (token: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    let active = true;
    const renderWidget = () => {
      if (!active || !containerRef.current || !window.turnstile) return;
      if (widgetIdRef.current) {
        window.turnstile.remove(widgetIdRef.current);
      }
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        theme: "auto",
        callback: (token) => onTokenRef.current(token),
        "expired-callback": () => onTokenRef.current(""),
        "error-callback": () => onTokenRef.current(""),
      });
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      const scriptId = "cf-turnstile-script";
      let script = document.getElementById(scriptId) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement("script");
        script.id = scriptId;
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", renderWidget);
      return () => {
        active = false;
        script?.removeEventListener("load", renderWidget);
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
      };
    }

    return () => {
      active = false;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [siteKey]);

  useEffect(() => {
    if (resetSignal > 0 && widgetIdRef.current && window.turnstile) {
      window.turnstile.reset(widgetIdRef.current);
      onToken("");
    }
  }, [resetSignal, onToken]);

  return <div ref={containerRef} className="min-h-[65px]" />;
}

type PhoneAnalyzerProps = {
  onChecked: (analysis: PhoneAnalysis) => void;
};

export function PhoneAnalyzer({ onChecked }: PhoneAnalyzerProps) {
  const [phoneInput, setPhoneInput] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<PhoneAnalysis | null>(null);

  const backendStatusQuery = useQuery({
    queryKey: ["phone-backend-status"],
    queryFn: () => getPhoneBackendStatusFn(),
    staleTime: 60_000,
    retry: 1,
  });

  const turnstileSiteKey = import.meta.env["VITE_TURNSTILE_SITE_KEY"] as string | undefined;

  const lookupMutation = useMutation({
    mutationFn: async (rawPhone: string): Promise<PhoneAnalysis> => {
      const normalized = normalizeIndianMobile(rawPhone);
      if (!normalized.valid) {
        throw new Error(normalized.error);
      }

      const serverResp = await lookupPhoneReputationFn({ data: { phone: normalized.e164 } });
      if (!serverResp.ok) {
        throw new Error(serverResp.error);
      }

      if (serverResp.mode === "supabase" && serverResp.reputation) {
        return buildPhoneAnalysis(normalized, serverResp.reputation, "supabase");
      }

      const demoReputation = await lookupDemoReputation(normalized.e164);
      return buildPhoneAnalysis(normalized, demoReputation, "demo");
    },
    onSuccess: (data) => {
      setValidationError(null);
      setAnalysis(data);
      onChecked(data);
      setTimeout(
        () =>
          document
            .getElementById("phone-result")
            ?.scrollIntoView({ behavior: "smooth", block: "start" }),
        50,
      );
    },
    onError: (err) => {
      setValidationError(err instanceof Error ? err.message : "Could not check phone number.");
    },
  });

  const handleCheck = () => {
    const normalized = normalizeIndianMobile(phoneInput);
    if (!normalized.valid) {
      setValidationError(normalized.error);
      return;
    }
    setValidationError(null);
    lookupMutation.mutate(phoneInput);
  };

  const resolvedMode = analysis?.mode ?? backendStatusQuery.data?.mode ?? null;
  const turnstileRequired = backendStatusQuery.data?.turnstileRequired ?? false;

  return (
    <>
      {resolvedMode === null && backendStatusQuery.isPending ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/60 px-3.5 py-2.5 text-xs text-foreground">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
            <span>Checking connection...</span>
          </div>
          <span className="badge badge-neutral">CHECKING</span>
        </div>
      ) : resolvedMode === null && backendStatusQuery.isError ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/60 px-3.5 py-2.5 text-xs text-foreground">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span>Could not verify backend connection status. Please retry or check a number.</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => backendStatusQuery.refetch()}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium hover:bg-muted"
            >
              <RefreshCw className="h-3 w-3" /> Retry
            </button>
            <span className="badge badge-neutral">STATUS UNKNOWN</span>
          </div>
        </div>
      ) : (
        <div
          className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            resolvedMode === "supabase"
              ? "border-safe/30 bg-safe/10 text-foreground"
              : "border-warn/40 bg-warn/10 text-foreground"
          }`}
        >
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 shrink-0 text-primary" />
            {resolvedMode === "supabase" ? (
              <span>
                <b>Live Community Database Connected</b> · Phone numbers are HMAC-hashed server-side
                before lookup or storage.
              </span>
            ) : (
              <span>
                <b>Demo Mode (Local Browser Storage)</b> · Supabase credentials are not configured.
                Reports are saved locally in your browser only and are <b>not</b> stored in the
                community database.
              </span>
            )}
          </div>
          <span className={`badge ${resolvedMode === "supabase" ? "badge-low" : "badge-medium"}`}>
            {resolvedMode === "supabase" ? "LIVE DB" : "DEMO ONLY"}
          </span>
        </div>
      )}

      <label
        htmlFor="indian-phone-input"
        className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted-foreground"
      >
        Indian Mobile Number (+91)
      </label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex flex-1 items-center overflow-hidden rounded-xl border border-input bg-background focus-within:ring-2 focus-within:ring-ring">
          <span className="flex items-center gap-1.5 border-r border-border bg-muted px-3.5 py-3 text-sm font-semibold text-foreground">
            <Phone className="h-4 w-4 text-primary" /> +91
          </span>
          <input
            id="indian-phone-input"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phoneInput}
            onChange={(e) => {
              setPhoneInput(e.target.value.slice(0, 24));
              if (validationError) setValidationError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleCheck();
            }}
            placeholder="98765 43210 or +91 98765 43210"
            className="w-full bg-transparent px-4 py-3 text-sm text-foreground outline-none"
          />
        </div>
        <button
          type="button"
          onClick={handleCheck}
          disabled={!phoneInput.trim() || lookupMutation.isPending}
          className="btn-primary justify-center"
        >
          <Search className="h-4 w-4" />
          {lookupMutation.isPending ? "Checking..." : "Check Number"}
        </button>
        <button
          type="button"
          onClick={() => {
            setPhoneInput("");
            setValidationError(null);
            setAnalysis(null);
          }}
          className="btn-secondary justify-center"
        >
          <Trash2 className="h-4 w-4" /> Clear
        </button>
      </div>

      <p className="mt-1.5 text-xs text-muted-foreground">
        Supports 10-digit Indian mobile numbers starting with 6, 7, 8, or 9. Raw numbers are never
        stored in the database.
      </p>

      {validationError && (
        <div
          role="alert"
          className="mt-3 flex items-center gap-2 rounded-xl border border-spam/30 bg-spam/10 px-4 py-2.5 text-xs font-medium text-spam"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      <p className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Sample Indian numbers
      </p>
      <div className="flex flex-wrap gap-2">
        {PHONE_SAMPLES.map((sample) => (
          <button
            key={sample.label}
            type="button"
            onClick={() => {
              setPhoneInput(sample.value);
              setValidationError(null);
              setAnalysis(null);
            }}
            className="chip"
          >
            {sample.label}
          </button>
        ))}
      </div>

      {analysis && (
        <PhoneResultCard
          analysis={analysis}
          turnstileRequired={turnstileRequired}
          turnstileSiteKey={turnstileSiteKey}
          onReputationUpdated={(updated) => setAnalysis(updated)}
        />
      )}
    </>
  );
}

function statusVisual(analysis: PhoneAnalysis) {
  const { communityStatus, reputation } = analysis;
  switch (communityStatus) {
    case "HIGH_RISK_SPAM":
      return {
        cardClass: "result-spam",
        iconBg: "bg-spam text-spam-foreground",
        titleClass: "text-spam",
        title: "🚨 HIGH SPAM RISK",
        badgeClass: "badge-high",
        Icon: ShieldAlert,
      };
    case "SUSPICIOUS":
      return {
        cardClass: "result-spam",
        iconBg: "bg-warn text-primary-foreground",
        titleClass: "text-warn",
        title: "⚠️ MEDIUM SPAM RISK",
        badgeClass: "badge-medium",
        Icon: ShieldAlert,
      };
    case "LOW_ACTIVITY":
      if (reputation.spamReports >= 1) {
        return {
          cardClass: "result-neutral",
          iconBg: "bg-warn/80 text-primary-foreground",
          titleClass: "text-warn",
          title: "LOW SPAM REPORTS",
          badgeClass: "badge-medium",
          Icon: HelpCircle,
        };
      }
      return {
        cardClass: "result-neutral",
        iconBg: "bg-muted text-foreground",
        titleClass: "text-foreground",
        title: "UNVERIFIED",
        badgeClass: "badge-neutral",
        Icon: HelpCircle,
      };
    case "VERIFIED_SAFE":
      return {
        cardClass: "result-safe",
        iconBg: "bg-safe text-safe-foreground",
        titleClass: "text-safe",
        title: "✓ VERIFIED SAFE",
        badgeClass: "badge-low",
        Icon: ShieldCheck,
      };
    case "NO_REPORTS":
    default:
      return {
        cardClass: "result-neutral",
        iconBg: "bg-muted text-foreground",
        titleClass: "text-foreground",
        title: "NO REPORTS FOUND",
        badgeClass: "badge-neutral",
        Icon: HelpCircle,
      };
  }
}

function PhoneResultCard({
  analysis,
  turnstileRequired,
  turnstileSiteKey,
  onReputationUpdated,
}: {
  analysis: PhoneAnalysis;
  turnstileRequired: boolean;
  turnstileSiteKey: string | undefined;
  onReputationUpdated: (next: PhoneAnalysis) => void;
}) {
  const [verdict, setVerdict] = useState<ReportVerdict>("spam");
  const [category, setCategory] = useState<ReportCategory>("Scam");
  const [honeypot, setHoneypot] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [demoHumanConfirmed, setDemoHumanConfirmed] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [reportError, setReportError] = useState<string | null>(null);
  const formOpenedAtRef = useRef<number>(Date.now());

  useEffect(() => {
    formOpenedAtRef.current = Date.now();
    setReportError(null);
    setDemoHumanConfirmed(false);
  }, [analysis.e164]);

  const visual = statusVisual(analysis);
  const Icon = visual.Icon;

  const reportMutation = useMutation({
    mutationFn: async (): Promise<PhoneAnalysis> => {
      const normalized = normalizeIndianMobile(analysis.e164);
      if (!normalized.valid) {
        throw new Error(normalized.error);
      }

      const selectedCategory = verdict === "spam" ? category : null;

      if (analysis.mode === "demo") {
        if (honeypot.trim().length > 0) {
          throw new Error("Submission rejected.");
        }
        if (!demoHumanConfirmed) {
          throw new Error("Please confirm the human verification checkbox before submitting.");
        }
        const res = await submitDemoReport({
          e164: normalized.e164,
          verdict,
          category: selectedCategory,
        });
        if (!res.ok) {
          throw new Error(res.error);
        }
        return buildPhoneAnalysis(normalized, res.reputation, "demo");
      }

      const res = await submitPhoneReportFn({
        data: {
          phone: normalized.e164,
          verdict,
          category: selectedCategory,
          turnstileToken,
          honeypot,
          formElapsedMs: Date.now() - formOpenedAtRef.current,
        },
      });

      if (!res.ok) {
        throw new Error(res.error);
      }

      return buildPhoneAnalysis(normalized, res.reputation, "supabase");
    },
    onSuccess: (updated) => {
      setReportError(null);
      setDemoHumanConfirmed(false);
      setResetSignal((n) => n + 1);
      onReputationUpdated(updated);
      toast.success(
        updated.mode === "demo"
          ? "Report saved to local browser demo storage (not sent to community database)."
          : "Thank you! Your anonymous report was added to the community database.",
      );
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : "Could not submit report.";
      setReportError(msg);
      setResetSignal((n) => n + 1);
      toast.error(msg);
    },
  });

  const needsTurnstileWidget = analysis.mode === "supabase" && turnstileRequired;
  const missingTurnstileSiteKey = needsTurnstileWidget && !turnstileSiteKey;
  const maxCategoryCount = Math.max(
    1,
    ...REPORT_CATEGORIES.map((c) => analysis.reputation.categories[c]),
  );

  const isUnverified = analysis.riskLevel === null;

  return (
    <section id="phone-result" className={`result-card mt-6 scroll-mt-20 ${visual.cardClass}`}>
      <div className="grid gap-6 md:grid-cols-[1fr_auto]">
        <div className="flex items-center gap-4">
          <div
            className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl ${visual.iconBg}`}
          >
            <Icon className="h-8 w-8" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">
                {analysis.display}
              </p>
              <span
                className={`badge ${analysis.mode === "supabase" ? "badge-low" : "badge-medium"}`}
              >
                {analysis.mode === "supabase" ? "Live DB" : "Demo Local Storage"}
              </span>
            </div>
            <p className={`text-2xl font-bold sm:text-3xl ${visual.titleClass}`}>{visual.title}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span>
                Community Confidence <b className="text-foreground">{analysis.confidence}%</b>
              </span>
              <span>·</span>
              {analysis.riskLevel ? (
                <>
                  <RiskBadge level={analysis.riskLevel} /> <span>RISK</span>
                </>
              ) : (
                <RiskBadge level={null} />
              )}
              <span className={`badge ${visual.badgeClass}`}>{analysis.communityLabel}</span>
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-muted px-6 py-4 text-center">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Community Safety Score
          </p>
          {analysis.safetyScore !== null ? (
            <>
              <p className="text-4xl font-bold text-foreground">
                {analysis.safetyScore}
                <span className="text-lg text-muted-foreground"> / 100</span>
              </p>
              <p
                className={`text-xs font-bold ${
                  analysis.communityStatus === "VERIFIED_SAFE"
                    ? "text-safe"
                    : analysis.riskLevel === "HIGH"
                      ? "text-spam"
                      : "text-warn"
                }`}
              >
                {analysis.communityStatus === "VERIFIED_SAFE"
                  ? "VERIFIED SAFE"
                  : `${analysis.riskLevel} RISK`}
              </p>
            </>
          ) : (
            <>
              <p className="text-4xl font-bold text-muted-foreground">—</p>
              <p className="text-xs font-bold text-muted-foreground">
                {analysis.communityStatus === "NO_REPORTS" ? "NO REPORTS FOUND" : "UNVERIFIED"}
              </p>
            </>
          )}
        </div>
      </div>

      <div className="mt-4 h-2 overflow-hidden rounded-full bg-muted">
        <div
          className={`bar h-full rounded-full ${
            isUnverified || analysis.safetyScore === null
              ? "bg-muted-foreground/30"
              : analysis.safetyScore >= 70 && analysis.communityStatus === "VERIFIED_SAFE"
                ? "bg-safe"
                : analysis.safetyScore >= 40
                  ? "bg-warn"
                  : "bg-spam"
          }`}
          style={{ width: `${analysis.safetyScore ?? 0}%` }}
        />
      </div>

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <div className="space-y-5 text-sm">
          <div>
            <p className="flex items-center gap-2 font-semibold text-foreground">
              <Users className="h-4 w-4 text-primary" /> Community Report Level
            </p>
            <p className="mt-1 text-muted-foreground">{analysis.communityDescription}</p>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-border bg-background p-2.5">
                <p className="text-lg font-bold text-foreground">
                  {analysis.reputation.totalReports}
                </p>
                <p className="text-[11px] text-muted-foreground">Total Reports</p>
              </div>
              <div className="rounded-xl border border-border bg-background p-2.5">
                <p className="text-lg font-bold text-spam">{analysis.reputation.spamReports}</p>
                <p className="text-[11px] text-muted-foreground">Spam Reports</p>
              </div>
              <div className="rounded-xl border border-border bg-background p-2.5">
                <p className="text-lg font-bold text-safe">{analysis.reputation.safeReports}</p>
                <p className="text-[11px] text-muted-foreground">Safe Votes</p>
              </div>
            </div>
          </div>

          <div>
            <p className="font-semibold text-foreground">Reported Categories</p>
            <div className="mt-2 space-y-2">
              {REPORT_CATEGORIES.map((cat) => {
                const count = analysis.reputation.categories[cat];
                const pct =
                  analysis.reputation.spamReports > 0
                    ? Math.round((count / maxCategoryCount) * 100)
                    : 0;
                return (
                  <div key={cat} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">{cat}</span>
                      <span className="text-muted-foreground">
                        {count} report{count === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <p className="font-semibold text-foreground">Pattern Observations (Informational)</p>
            <p className="text-xs text-muted-foreground">
              Digit patterns are advisory only and never classify a number as spam on their own.
            </p>
            {analysis.heuristicSignals.length === 0 ? (
              <p className="mt-1 text-muted-foreground">
                No unusual structural patterns observed in the digits.
              </p>
            ) : (
              <ul className="mt-2 space-y-1">
                {analysis.heuristicSignals.map((sig) => (
                  <li key={sig} className="flex items-center gap-2 text-foreground">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warn" />
                    {sig}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-background p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Sparkles className="h-4 w-4 text-primary" /> Contribute Anonymous Report
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              No account needed. Only an irreversible HMAC hash of the number is stored.
            </p>

            {/* Hidden anti-bot honeypot field */}
            <div className="sr-only" aria-hidden="true">
              <label htmlFor="report-company-field">Company</label>
              <input
                id="report-company-field"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
              />
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setVerdict("spam")}
                className={verdict === "spam" ? "tab tab-active" : "tab"}
              >
                <ShieldAlert className="h-4 w-4 text-spam" /> Report as Spam
              </button>
              <button
                type="button"
                onClick={() => setVerdict("safe")}
                className={verdict === "safe" ? "tab tab-active" : "tab"}
              >
                <CheckCircle2 className="h-4 w-4 text-safe" /> Mark as Safe
              </button>
            </div>

            {verdict === "spam" && (
              <div className="mt-3">
                <p className="mb-1.5 text-xs font-semibold text-foreground">Select Category</p>
                <div className="flex flex-wrap gap-1.5">
                  {REPORT_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                        category === cat
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-muted text-foreground hover:border-primary/50"
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4">
              {needsTurnstileWidget && turnstileSiteKey && (
                <TurnstileWidget
                  siteKey={turnstileSiteKey}
                  resetSignal={resetSignal}
                  onToken={setTurnstileToken}
                />
              )}

              {missingTurnstileSiteKey && (
                <div className="rounded-lg border border-spam/30 bg-spam/10 p-2.5 text-xs text-spam">
                  Anti-bot protection is required by the server, but{" "}
                  <code>VITE_TURNSTILE_SITE_KEY</code> is not set.
                </div>
              )}

              {analysis.mode === "demo" && (
                <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-muted/60 p-2.5 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={demoHumanConfirmed}
                    onChange={(e) => setDemoHumanConfirmed(e.target.checked)}
                    className="mt-0.5 rounded border-input"
                  />
                  <span>
                    I am human (Demo anti-bot check) — save locally in browser demo storage only.
                  </span>
                </label>
              )}
            </div>

            {reportError && <p className="mt-2 text-xs font-medium text-spam">{reportError}</p>}

            <button
              type="button"
              onClick={() => reportMutation.mutate()}
              disabled={
                reportMutation.isPending ||
                missingTurnstileSiteKey ||
                (needsTurnstileWidget && !turnstileToken) ||
                (analysis.mode === "demo" && !demoHumanConfirmed)
              }
              className="btn-primary mt-4 w-full justify-center"
            >
              {reportMutation.isPending
                ? "Submitting..."
                : verdict === "spam"
                  ? `Submit ${category} Report`
                  : "Submit Safe Vote"}
            </button>
          </div>

          <div
            className={`rounded-xl p-4 text-sm ${
              analysis.isLikelySpam
                ? "bg-spam/10 text-spam"
                : analysis.communityStatus === "VERIFIED_SAFE"
                  ? "bg-safe/10 text-safe"
                  : "bg-muted text-foreground"
            }`}
          >
            <div className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <b>Safety recommendation:</b> {analysis.recommendation}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
