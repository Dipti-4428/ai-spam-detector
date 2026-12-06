import type { RiskLevel } from "@/lib/spam-classifier";

export function RiskBadge({ level }: { level: RiskLevel | null }) {
  if (!level) {
    return <span className="badge badge-neutral">UNVERIFIED</span>;
  }
  const cls = level === "HIGH" ? "badge-high" : level === "MEDIUM" ? "badge-medium" : "badge-low";
  return <span className={`badge ${cls}`}>{level}</span>;
}
