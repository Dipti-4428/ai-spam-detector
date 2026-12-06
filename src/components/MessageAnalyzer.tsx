import { useState } from "react";
import {
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Trash2,
  Mail,
  Smartphone,
  AlertTriangle,
  Link2,
  MessageCircle,
} from "lucide-react";
import { analyzeMessage, type Analysis } from "@/lib/spam-classifier";
import { RiskBadge } from "./RiskBadge";

export type MsgType = "SMS" | "WhatsApp" | "Email";

const SAMPLES = [
  {
    label: "Prize Scam",
    text: "Congratulations! You have won ₹50,000. Click here to claim your prize now.",
  },
  {
    label: "Bank Phishing",
    text: "Your bank account will be blocked today. Verify your account immediately using this link.",
  },
  {
    label: "College Message",
    text: "Hi, are you coming to college tomorrow? Our practical starts at 10 AM.",
  },
  { label: "Friend Message", text: "Hey, don't forget to bring the project file tomorrow." },
];

const MAX = 2000;

type MessageAnalyzerProps = {
  resultCount: number;
  onAnalyzed: (payload: { message: string; analysis: Analysis; channel: MsgType }) => void;
};

export function MessageAnalyzer({ resultCount, onAnalyzed }: MessageAnalyzerProps) {
  const [text, setText] = useState("");
  const [type, setType] = useState<MsgType>("SMS");
  const [result, setResult] = useState<Analysis | null>(null);
  const [analyzed, setAnalyzed] = useState("");

  const analyze = () => {
    if (!text.trim()) return;
    const r = analyzeMessage(text);
    setResult(r);
    setAnalyzed(text);
    onAnalyzed({ message: text, analysis: r, channel: type });
    setTimeout(
      () =>
        document.getElementById("result")?.scrollIntoView({ behavior: "smooth", block: "start" }),
      50,
    );
  };

  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        {(["SMS", "WhatsApp", "Email"] as MsgType[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setType(t)}
            className={type === t ? "tab tab-active" : "tab"}
          >
            {t === "SMS" ? (
              <Smartphone className="h-4 w-4" />
            ) : t === "WhatsApp" ? (
              <MessageCircle className="h-4 w-4" />
            ) : (
              <Mail className="h-4 w-4" />
            )}{" "}
            {t}
          </button>
        ))}
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, MAX))}
        rows={6}
        placeholder={`Paste a ${type} message here...`}
        className="w-full resize-y rounded-xl border border-input bg-background p-4 text-foreground outline-none focus:ring-2 focus:ring-ring"
      />
      <div className="mt-1 text-right text-xs text-muted-foreground">
        {text.length} / {MAX} characters
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" onClick={analyze} disabled={!text.trim()} className="btn-primary">
          <Sparkles className="h-4 w-4" /> Analyze Message
        </button>
        <button
          type="button"
          onClick={() => {
            setText("");
            setResult(null);
          }}
          className="btn-secondary"
        >
          <Trash2 className="h-4 w-4" /> Clear
        </button>
      </div>
      <p className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Sample messages
      </p>
      <div className="flex flex-wrap gap-2">
        {SAMPLES.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => {
              setText(s.text);
              setResult(null);
            }}
            className="chip"
          >
            {s.label}
          </button>
        ))}
      </div>

      {result && <MessageResultCard key={resultCount} r={result} message={analyzed} type={type} />}
    </>
  );
}

function Preview({ type, message }: { type: MsgType; message: string }) {
  if (type === "Email") {
    return (
      <div className="rounded-xl border border-border bg-background">
        <div className="border-b border-border px-4 py-2 text-xs text-muted-foreground">
          <b className="text-foreground">From:</b> unknown@sender.com ·{" "}
          <b className="text-foreground">Subject:</b> (no subject)
        </div>
        <p className="whitespace-pre-wrap p-4 text-sm text-foreground">{message}</p>
      </div>
    );
  }
  return (
    <div className={`rounded-xl p-4 ${type === "WhatsApp" ? "bg-whatsapp" : "bg-muted"}`}>
      <div className="max-w-[85%] rounded-2xl rounded-tl-sm bg-card px-4 py-2 text-sm text-foreground shadow-sm">
        <p className="whitespace-pre-wrap">{message}</p>
        <p className="mt-1 text-right text-[10px] text-muted-foreground">{type} · now</p>
      </div>
    </div>
  );
}

function MessageResultCard({ r, message, type }: { r: Analysis; message: string; type: MsgType }) {
  const Icon = r.isSpam ? ShieldAlert : ShieldCheck;
  return (
    <section
      id="result"
      className={`result-card mt-6 scroll-mt-20 ${r.isSpam ? "result-spam" : "result-safe"}`}
    >
      <div className="grid gap-6 md:grid-cols-[1fr_auto]">
        <div className="flex items-center gap-4">
          <div
            className={`flex h-16 w-16 items-center justify-center rounded-2xl ${r.isSpam ? "bg-spam text-spam-foreground" : "bg-safe text-safe-foreground"}`}
          >
            <Icon className="h-8 w-8" />
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Classification</p>
            <p className={`text-3xl font-bold ${r.isSpam ? "text-spam" : "text-safe"}`}>
              {r.isSpam ? "🚨 SPAM" : "✓ NOT SPAM"}
            </p>
            <div className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
              Confidence <b className="text-foreground">{r.confidence}%</b> ·{" "}
              <RiskBadge level={r.riskLevel} /> RISK
            </div>
          </div>
        </div>
        <div className="rounded-2xl bg-muted px-6 py-4 text-center">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            AI Safety Score
          </p>
          <p className="text-4xl font-bold text-foreground">
            {r.safetyScore}
            <span className="text-lg text-muted-foreground"> / 100</span>
          </p>
          <p
            className={`text-xs font-bold ${r.riskLevel === "LOW" ? "text-safe" : r.riskLevel === "MEDIUM" ? "text-warn" : "text-spam"}`}
          >
            {r.riskLevel === "LOW" ? "SAFE" : `${r.riskLevel} RISK`}
          </p>
        </div>
      </div>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-muted">
        <div
          className={`bar h-full rounded-full ${r.safetyScore >= 70 ? "bg-safe" : r.safetyScore >= 40 ? "bg-warn" : "bg-spam"}`}
          style={{ width: `${r.safetyScore}%` }}
        />
      </div>

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <div className="space-y-5 text-sm">
          <div>
            <p className="font-semibold text-foreground">Reason</p>
            <p className="mt-1 text-muted-foreground">{r.reason}</p>
            {r.reasons.length > 0 && (
              <ul className="mt-2 space-y-1">
                {r.reasons.map((x) => (
                  <li key={x} className="flex items-center gap-2 text-foreground">
                    <AlertTriangle className="h-3.5 w-3.5 text-warn" />
                    {x}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="font-semibold text-foreground">Detected Keywords</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {r.keywords.length ? (
                r.keywords.map((k) => (
                  <span key={k} className="keyword">
                    {k}
                  </span>
                ))
              ) : (
                <span className="text-muted-foreground">None detected</span>
              )}
            </div>
          </div>
          <div>
            <p className="font-semibold text-foreground">Links</p>
            {r.urls.length === 0 ? (
              <p className="mt-1 text-muted-foreground">No URLs found</p>
            ) : (
              <div className="mt-2 space-y-2">
                {r.suspiciousUrl && (
                  <p className="font-semibold text-spam">⚠️ Suspicious link detected</p>
                )}
                {r.urls.map((u) => (
                  <code
                    key={u}
                    className="flex items-center gap-2 break-all rounded-md bg-muted px-2 py-1 text-xs text-foreground"
                  >
                    <Link2 className="h-3 w-3 shrink-0" />
                    {u}
                  </code>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="space-y-4">
          <p className="text-sm font-semibold text-foreground">{type} Preview</p>
          <Preview type={type} message={message} />
          <div
            className={`rounded-xl p-4 text-sm ${r.isSpam || r.suspiciousUrl ? "bg-spam/10 text-spam" : "bg-safe/10 text-safe"}`}
          >
            <b>Safety recommendation:</b> {r.recommendation}
          </div>
        </div>
      </div>
    </section>
  );
}
