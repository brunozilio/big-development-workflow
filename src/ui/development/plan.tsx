import { host } from "./host.ts";
import { translate } from "./text.ts";

const React: typeof import("react") = host.React;
const { ChatMarkdown, Icon, cn } = host.ui;

type Section = { heading: string; body: string; items: string[] };

export type PlanKind = "story" | "criteria" | "subtasks" | "context" | "steps" | "files" | "risks" | "checks" | "assumptions";

export const KINDS: [PlanKind, RegExp][] = [
  ["story", /^(descri[çc][ãa]o|descripci[óo]n|description|hist[óo]ria|user story)/i],
  ["criteria", /^(crit[ée]rios de aceite|criterios de aceptaci[óo]n|acceptance criteria)/i],
  ["subtasks", /^(subtarefas|subtareas|subtasks)/i],
  ["context", /^(contexto|context|problema|problem|objetivo|goal|resumo|resumen|summary)/i],
  ["steps", /^(abordagem|enfoque|approach|passos|pasos|steps|implementa|plano de implementa|plan de implementa)/i],
  ["files", /^(arquivos|archivos|archivos cr[íi]ticos|critical files|files)/i],
  ["risks", /^(riscos|riesgos|risks)/i],
  ["checks", /^(verifica|verification|testes|pruebas|tests|como verificar|c[óo]mo verificar|how to verify)/i],
  ["assumptions", /^(premissas|suposi[çc][õo]es|supuestos|assumptions)/i],
];

const ICONS: Record<PlanKind, string> = { story: "user", criteria: "checkCircle", subtasks: "list", context: "info", steps: "list", files: "file", risks: "alert", checks: "checkCircle", assumptions: "info" };

const bullet = /^\s{0,3}(?:[-*+]|\d+[.)])\s+(.*)$/

function listItems(body: string): string[] {
  const items: string[] = []
  let loose = false
  for (const line of body.split('\n')) {
    const hit = bullet.exec(line)
    if (hit) items.push(hit[1].trim())
    else if (line.trim() && items.length > 0 && /^\s+/.test(line)) items[items.length - 1] += `\n${line.trim()}`
    else if (line.trim()) loose = true
  }
  return loose ? [] : items
}

export interface Subtask {
  title: string
  details: string
}

export function subtasksOf(body: string): Subtask[] {
  const titled = body.split(/^###\s+/m).map((part) => part.trim()).filter(Boolean)
  if (titled.length > 0 && /^###\s+/m.test(body)) {
    return titled.map((part) => {
      const [first, ...rest] = part.split('\n')
      return { title: first.trim(), details: rest.join('\n').trim() }
    })
  }
  return listItems(body).map((item) => {
    const [first, ...rest] = item.split('\n')
    return { title: first.replace(/\*\*/g, '').trim(), details: rest.join('\n').trim() }
  })
}

export function stressed(criterion: string): string {
  return criterion.replace(/(^|[,;.]\s*)(dado que|dado|quando|então|e|given|when|then|and|cuando|entonces|y)(?=\s)/gi, (_, lead: string, word: string) => `${lead}**${word.charAt(0).toUpperCase()}${word.slice(1)}**`)
}

const capital = (word: string) => `**${word.charAt(0).toUpperCase()}${word.slice(1)}**`

export function storied(story: string): string {
  const lead = story.replace(/^(\s*)(como|as an|as a)(?=\s)/i, (_, space: string, word: string) => `${space}${capital(word)}`)
  const want = /(,?\s*)(eu quero|i want|quiero)(?=\s)/i.exec(lead)
  if (!want) return lead
  const cut = want.index + want[0].length
  const head = `${lead.slice(0, want.index)}${want[1]}${capital(want[2])}`
  const tail = lead.slice(cut).replace(/(\s)(para que|para|so that)(?=\s)/i, (_, space: string, word: string) => `${space}${capital(word)}`)
  return `${head}${tail}`
}

export function fileEntry(item: string): { path: string; note: string } {
  const hit = /^\*{0,2}`?([^`\s*]+)`?\*{0,2}:?(?:\s+(?:[—–-]\s+)?(.*))?$/s.exec(item.trim())
  if (!hit) return { path: item.trim(), note: '' }
  return { path: hit[1], note: (hit[2] ?? '').trim() }
}

function Md({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("prose-chat min-w-0 [&>*:last-child]:mb-0", className)}>
      <ChatMarkdown text={text} />
    </div>
  );
}

function Steps({ items }: { items: string[] }) {
  return (
    <ol className="space-y-3">
      {items.map((item, i) => (
        <li key={i} className="flex gap-3">
          <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-subtle text-sm font-medium tabular-nums text-fg2 shadow-[0_0_0_1px_rgb(var(--border))]">{i + 1}</span>
          <Md text={item} className="flex-1" />
        </li>
      ))}
    </ol>
  )
}

function Files({ items }: { items: string[] }) {
  return (
    <ul className="divide-y overflow-hidden rounded-control bg-subtle shadow-[0_0_0_1px_rgb(var(--border))]">
      {items.map((item, i) => {
        const { path, note } = fileEntry(item)
        return (
          <li key={i} className="flex min-w-0 items-baseline gap-2.5 px-3 py-2">
            <Icon name="file" size={14} className="shrink-0 translate-y-0.5 text-muted" />
            <code className="truncate font-mono text-sm text-fg" title={path}>{path}</code>
            {note && <span className="min-w-0 truncate text-sm text-muted" title={note}>{note}</span>}
          </li>
        )
      })}
    </ul>
  )
}

function Marked({ items, icon, tone }: { items: string[]; icon: string; tone: string }) {
  return (
    <ul className="space-y-2">
      {items.map((item, i) => (
        <li key={i} className="flex gap-2.5">
          <Icon name={icon} size={15} className={cn('mt-[5px] shrink-0', tone)} />
          <Md text={item} className="flex-1" />
        </li>
      ))}
    </ul>
  )
}

function Subtasks({ body }: { body: string }) {
  return (
    <ol className="space-y-2.5">
      {subtasksOf(body).map((task, i) => (
        <li key={i} className="flex gap-3 rounded-control bg-subtle px-3 py-2.5 shadow-[0_0_0_1px_rgb(var(--border))]">
          <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-surface text-sm font-medium tabular-nums text-fg2 shadow-card">{i + 1}</span>
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold text-fg">{task.title}</p>
            {task.details && <Md text={task.details} className="mt-0.5 text-muted" />}
          </div>
        </li>
      ))}
    </ol>
  )
}

const VIEWS: Record<PlanKind, (section: Section) => React.ReactNode> = {
  story: ({ body }) => <Md text={storied(body)} />,
  criteria: ({ items, body }) => (items.length > 0 ? <Marked items={items.map(stressed)} icon="check" tone="text-success-fg" /> : <Md text={body} />),
  subtasks: ({ body }) => <Subtasks body={body} />,
  context: ({ body }) => <Md text={body} />,
  steps: ({ items, body }) => (items.length > 0 ? <Steps items={items} /> : <Md text={body} />),
  files: ({ items, body }) => (items.length > 0 ? <Files items={items} /> : <Md text={body} />),
  risks: ({ items, body }) => (items.length > 0 ? <Marked items={items} icon="alert" tone="text-warning-fg" /> : <Md text={body} />),
  checks: ({ items, body }) => (items.length > 0 ? <Marked items={items} icon="check" tone="text-success-fg" /> : <Md text={body} />),
  assumptions: ({ body }) => <Md text={body} />,
};

export function registerPlan(): void {
  if (!host.planSection) return;
  for (const [kind] of KINDS) {
    host.planSection({
      id: kind,
      matches: (text: string) => kindOf(text) === kind,
      nested: kind === "subtasks",
      icon: ICONS[kind],
      label: (language: string) => translate(language, `plan.${kind}`),
      view: ({ section }: { section: Section }) => <>{VIEWS[kind](section)}</>,
    });
  }
}

export function kindOf(heading: string): PlanKind | null {
  return KINDS.find(([, re]) => re.test(heading))?.[0] ?? null;
}
