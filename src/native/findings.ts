import type { Finding, FindingChoice, FindingKind, IgnoreReason, Iso } from "../ui/development/types.ts";
import { type Node } from "./parts.ts";
import { said, words } from "./words.ts";

const TONES = [{ tone: "neutral" }, { tone: "neutral" }, { tone: "info" }, { tone: "warning" }, { tone: "danger" }, { tone: "danger", strong: true }];
const SEVERITY = TONES.map((look, at) => ({ label: said(`blocks.findingsSev${at}`), ...look }));
const level = (severity: number) => SEVERITY[Math.max(0, Math.min(5, Math.round(severity)))];

const KINDS: [FindingKind, string][] = [["static", "Static"], ["dependency", "Dependency"], ["dynamic", "Dynamic"], ["manual", "Manual"]];

const option = (value: string, label: string, icon: string, choice: FindingChoice, reason: IgnoreReason | null) => ({ value, label: said(label), icon, send: { choice, reason } });

const PICKS = [
  option("fix", "blocks.findingsChoiceFix", "sCode", "fix", null),
  option("task", "blocks.findingsChoiceTask", "sTicket", "task", null),
  option("ignore:false_positive", "blocks.findingsChoiceFalsePositive", "skip", "ignore", "false_positive"),
  option("ignore:accepted_risk", "blocks.findingsChoiceAcceptedRisk", "skip", "ignore", "accepted_risk"),
];

const COUNT = "\u0000";
const counted = (key: string) => {
  const text = said(key, { n: COUNT });
  return words(text.en.replace(COUNT, "{n}"), text.pt.replace(COUNT, "{n}"), text.es.replace(COUNT, "{n}"));
};

const TALLY = [
  { values: ["fix"], text: counted("blocks.findingsCountFix") },
  { values: ["task"], text: counted("blocks.findingsCountTask") },
  { values: ["ignore:false_positive", "ignore:accepted_risk"], text: counted("blocks.findingsCountIgnore") },
];

const pickOf = (choice: FindingChoice, reason: IgnoreReason | null) => (choice === "ignore" ? `ignore:${reason ?? "accepted_risk"}` : choice);

function outcome(one: Finding) {
  if (one.held) return { text: said("blocks.findingsHeld", { pr: one.held.key }), icon: "pr", url: one.held.url ?? undefined };
  const given = one.decision;
  if (!given) return undefined;
  if (given.choice === "fix") return { text: given.pr ? said("blocks.findingsFixing", { pr: given.pr.key }) : said("blocks.findingsChoiceFix"), icon: "pr", url: given.pr?.url ?? undefined };
  if (given.choice === "task") return { text: given.task ? said("blocks.findingsTask", { key: given.task.key }) : said("blocks.findingsChoiceTask"), icon: "sTicket", url: given.task?.url ?? undefined };
  return { text: said(given.reason === "false_positive" ? "blocks.findingsChoiceFalsePositive" : "blocks.findingsChoiceAcceptedRisk"), icon: "skip" };
}

const where = (one: Finding) => (one.file ? (one.line ? `${one.file}:${one.line}` : one.file) : [one.component, one.version].filter(Boolean).join(" "));

function detail(one: Finding) {
  const facts = [
    ...(one.cwe ? [{ label: "CWE", text: `${one.cwe.id} · ${one.cwe.name}` }] : []),
    ...(one.cve ? [{ label: "CVE", text: one.cve.cvss === null ? one.cve.id : `${one.cve.id} · CVSS ${one.cve.cvss}` }] : []),
    ...(where(one) ? [{ label: said("blocks.findingsWhere"), text: where(one), mono: true }] : []),
    ...(one.fixedIn ? [{ label: said("blocks.findingsFixedIn"), text: one.fixedIn, mono: true }] : []),
  ];
  return { text: one.description, facts, ...(one.url ? { link: { label: said("blocks.findingsSeeFinding"), url: one.url } } : {}) };
}

function row(one: Finding, editable: boolean) {
  const { label, ...look } = level(one.severity);
  const asks = editable && !one.held;
  const value = one.decision ? pickOf(one.decision.choice, one.decision.reason) : pickOf(one.suggested ?? "task", null);
  const score = one.cve ? (one.cve.cvss === null ? one.cve.id : `${one.cve.id} · CVSS ${one.cve.cvss}`) : one.cwe ? one.cwe.id : "";
  return {
    id: one.id,
    title: one.title,
    pill: { text: label, ...look },
    badges: [...(one.new ? [{ text: said("blocks.findingsNew"), tone: "success" }] : []), ...(one.policy ? [{ text: said("blocks.findingsPolicy") }] : [])],
    text: score,
    mono: one.kind === "dependency" && one.fixedIn ? `${one.version} → ${one.fixedIn}` : where(one),
    detail: detail(one),
    ...(asks ? { choice: { label: said("blocks.findingsChoose", { title: one.title }), value, options: PICKS } } : { outcome: outcome(one) }),
  };
}

type Options = { project: string; scannedAt: Iso | null; url: string | null; triage: string | null; findings: Finding[]; editable: boolean };

export function findingsNodes({ project, scannedAt, url, triage, findings, editable }: Options): Node[] {
  const source: Node = { kind: "source", title: project, ...(scannedAt ? { at: scannedAt } : {}), ...(url ? { link: { label: said("blocks.findingsOpenIn", { name: project }), url } } : {}) };
  if (findings.length === 0) return [source, { kind: "empty", tone: "success", icon: "hSecurityCheck", title: said("blocks.findingsNoneTitle"), text: said("blocks.findingsNoneText") }];
  const sorted = [...findings].sort((a, b) => b.severity - a.severity);
  const count = (of: number) => findings.filter((one) => (of === 0 ? Math.round(one.severity) <= 1 : Math.round(one.severity) === of)).length;
  const sections = KINDS.flatMap(([kind, name]): Node[] => {
    const listed = sorted.filter((one) => one.kind === kind);
    if (listed.length === 0) return [];
    const rows = listed.map((one) => row(one, editable));
    return [{ kind: "section", title: said(`blocks.findingsKind${name}`), note: said("blocks.findingsOpenCount", { n: listed.length }), ...(editable ? { all: { label: said("blocks.findingsSetAll"), name: "decisions" } } : {}), nodes: [{ kind: "rows", name: "decisions", rows }] }];
  });
  const closing: Node[] = editable
    ? [{ kind: "submit", label: said("blocks.findingsConfirm"), action: triage ?? "findings.triage", variant: "primary", icon: "check", fields: { decisions: "decisions" }, tally: { name: "decisions", parts: TALLY } }]
    : [];
  return [
    source,
    { kind: "tiles", items: [5, 4, 3, 2, 0].map((of) => ({ ...level(of), count: count(of) })) },
    ...(editable ? [{ kind: "banner", tone: "info", icon: "info", text: said("blocks.findingsTriageHint") }] : []),
    ...sections,
    ...closing,
  ];
}
