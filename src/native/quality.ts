import type { Iso, QualityIssue, QualityReport } from "../ui/development/types.ts";
import { type Node } from "./parts.ts";
import { said } from "./words.ts";

const GRADES: Record<string, string> = { A: "success", B: "success", C: "warning", D: "danger", E: "danger" };
const grade = (text: string) => ({ text, tone: GRADES[text] ?? "neutral", strong: text === "E" });

const TYPES: Record<QualityIssue["type"], unknown> = {
  bug: { text: said("blocks.qualityTypeBug"), tone: "warning" },
  vulnerability: { text: said("blocks.qualityTypeVulnerability"), tone: "danger" },
  hotspot: { text: said("blocks.qualityTypeHotspot"), tone: "danger" },
  code_smell: { text: said("blocks.qualityTypeCodeSmell") },
};

const percent = (value: number | null) => (value === null ? "—" : `${Math.round(value * 10) / 10}%`);

const issue = (one: QualityIssue) => ({ id: one.key, pill: TYPES[one.type], title: one.message, mono: one.file ? (one.line ? `${one.file}:${one.line}` : one.file) : "", ...(one.url ? { url: one.url } : {}) });

type Options = { project: string; branch: string; analyzedAt: Iso | null; url: string | null; report: QualityReport };

export function qualityNodes({ project, branch, analyzedAt, url, report }: Options): Node[] {
  const failed = report.conditions.filter((one) => !one.passed).length;
  const total = report.conditions.length;
  const passed = report.gate === "passed";
  const { ratings, counts } = report;
  const conditions = report.conditions.map((one) => ({
    id: one.metric,
    state: one.passed ? "passed" : "failed",
    title: one.label || one.metric,
    value: one.value,
    ...(one.passed ? {} : { valueTone: "danger" }),
    note: said("blocks.qualityLimit", { value: one.threshold }),
  }));
  const issues: Node[] = report.issues.length === 0 ? [] : [{
    kind: "section",
    title: said("blocks.qualityIssues"),
    note: said("blocks.qualityIssuesCount", { n: report.issues.length, total: report.total }),
    ...(url ? { link: { label: said("blocks.qualitySeeAll"), url } } : {}),
    nodes: [{ kind: "rows", rows: report.issues.map(issue) }],
  }];
  return [
    { kind: "source", title: [project, branch].filter(Boolean).join(" · "), ...(analyzedAt ? { at: analyzedAt } : {}), ...(url ? { link: { label: said("blocks.findingsOpenIn", { name: project }), url } } : {}) },
    { kind: "banner", tone: passed ? "success" : "danger", icon: passed ? "check" : "close", title: said(passed ? "blocks.qualityPassed" : "blocks.qualityFailed"), text: passed ? said("blocks.qualityAllPassed", { total }) : said("blocks.qualityFailedCount", { n: failed, total }) },
    { kind: "measures", items: [
      { mark: grade(ratings.reliability), label: said("blocks.qualityReliability"), detail: said("blocks.qualityBugs", { n: counts.bugs }) },
      { mark: grade(ratings.security), label: said("blocks.qualitySecurity"), detail: said("blocks.qualityVulns", { n: counts.vulnerabilities }) },
      { mark: grade(ratings.maintainability), label: said("blocks.qualityMaintainability"), detail: said("blocks.qualitySmells", { n: counts.smells }) },
      { value: percent(report.coverage), label: said("blocks.qualityCoverage") },
      { value: percent(report.duplication), label: said("blocks.qualityDuplication") },
      { value: `${counts.hotspotsReviewed}/${counts.hotspots}`, label: said("blocks.qualityHotspots") },
    ] },
    { kind: "section", title: said("blocks.qualityConditions"), nodes: [{ kind: "rows", rows: conditions }] },
    ...issues,
  ];
}
