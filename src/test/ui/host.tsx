import * as React from "react";

type Props = Record<string, any>;

const { createElement: h, useEffect, useRef, useState } = React;

const MOTION_PROPS = ["initial", "animate", "exit", "transition", "layout", "whileHover", "whileTap"];

const plain = (tag: string) => (props: Props) => {
  const rest = Object.fromEntries(Object.entries(props).filter(([name]) => !MOTION_PROPS.includes(name)));
  return h(tag, rest);
};

const motion = new Proxy({}, { get: (_, tag: string) => plain(tag) });

const text = (tag: string) => ({ children, className }: Props) => h(tag, { className }, children);

const ui = {
  Button: ({ children, onClick, disabled, loading, icon, asChild }: Props) => (asChild ? children : h("button", { onClick, disabled: disabled || loading }, icon, children)),
  IconButton: ({ tooltip, onClick, children, disabled }: Props) => h("button", { "aria-label": tooltip, onClick, disabled }, children),
  Icon: ({ name }: Props) => h("i", { "data-icon": name }),
  ChatMarkdown: ({ text: shown }: Props) => h("div", { "data-markdown": "" }, shown),
  isIconName: (name: unknown) => typeof name === "string",
  Tooltip: ({ children }: Props) => children,
  Popover: ({ trigger, children, open }: Props) => h("div", null, trigger, open ? children : null),
  Menu: text("div"),
  MenuTrigger: ({ children }: Props) => children,
  MenuContent: text("div"),
  MenuItem: ({ children, onSelect }: Props) => h("button", { onClick: onSelect }, children),
  cn: (...names: unknown[]) => names.filter(Boolean).join(" "),
  toast: { error: () => undefined },
  Badge: ({ children, icon }: Props) => h("span", null, icon, children),
  Card: text("div"),
  CodeBlock: ({ code }: Props) => h("pre", null, code),
  EmptyState: ({ title, text: body, action }: Props) => h("div", null, h("h2", null, title), h("p", null, body), action),
  ListSkeleton: () => h("div", { "aria-busy": true }),
  ProgressBar: () => h("div", { role: "progressbar" }),
  Spinner: () => h("span", { "aria-busy": true }),
  LogoTile: ({ name }: Props) => h("span", null, name),
  ProviderLogo: () => h("span", null),
  PersonAvatar: () => h("span", null),
  personName: (person: { name: string }) => person.name,
  Checkbox: ({ checked, onCheckedChange, label }: Props) => h("input", { type: "checkbox", "aria-label": label, checked, onChange: () => onCheckedChange(!checked) }),
  Input: (props: Props) => h("input", props),
  SegmentedControl: ({ options, onChange }: Props) => h("div", null, options.map((option: Props) => h("button", { key: option.value, onClick: () => onChange(option.value) }, option.label))),
  Select: ({ options, value, onValueChange, label }: Props) =>
    h("select", { "aria-label": label, value, onChange: (e: any) => onValueChange(e.target.value) }, options.map((option: Props) => h("option", { key: option.value, value: option.value }, option.label))),
  Textarea: (props: Props) => h("textarea", props),
  MarkdownEditor: ({ value, onChange, onSave, saveLabel, label }: Props) => h("div", null, h("textarea", { "aria-label": label, value, onChange: (e: any) => onChange(e.target.value) }), h("button", { onClick: onSave }, saveLabel)),
  MarkdownPreview: ({ text: body, empty }: Props) => h("div", null, body || empty),
  OriginKey: ({ origin }: Props) => h("span", null, origin.key),
  LiveDot: () => h("span", null),
  Node: ({ s }: Props) => h("span", null, s.label),
  OriginCell: text("span"),
  stop: {},
  Commands: ({ commands }: Props) => h("ul", null, commands.map((command: Props) => h("li", { key: command.name }, command.name))),
  CommentItem: ({ c }: Props) => h("p", null, c.body),
  Thread: ({ comments }: Props) => h("div", null, comments.map((c: Props) => h("p", { key: c.id }, c.body))),
  Loading: ({ error }: Props) => (error ? h("p", { role: "alert" }, error) : h("p", null, "…")),
  Muted: text("p"),
  RichText: ({ text: body }: Props) => h("p", null, body),
  SendError: ({ error }: Props) => (error ? h("p", { role: "alert" }, error) : null),
  ChatView: () => h("div", null, "chat"),
  BlockView: ({ block }: Props) => h("pre", { "data-block": block.type }, JSON.stringify(block)),
};

export interface Fake {
  host: any;
  calls: [string, string, Record<string, unknown>][];
  sent: [string, unknown][];
  navigated: string[];
  blocks: Map<string, { view: any; options?: { fills?: boolean } }>;
  screens: any[];
  planSections: any[];
  answer: (connection: string, action: string, args: Record<string, unknown>) => unknown;
  state: Record<string, unknown>;
}

function useLoad<T>(load: (() => Promise<T>) | null, deps: unknown[]) {
  const [result, setResult] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: !!load });
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    const run = latest.current;
    if (!run) return;
    let alive = true;
    run()
      .then((data) => alive && setResult({ data, error: null, loading: false }))
      .catch((e) => alive && setResult({ data: null, error: String(e?.message ?? e), loading: false }));
    return () => {
      alive = false;
    };
  }, deps);
  return result;
}

export function fakeHost(): Fake {
  const fake: Fake = {
    host: null,
    calls: [],
    sent: [],
    navigated: [],
    blocks: new Map(),
    screens: [],
    planSections: [],
    answer: () => ({}),
    state: { applications: [], connections: { connections: [], providers: [] } },
  };
  const send = (action: string, payload: unknown) => {
    fake.sent.push([action, payload]);
    return Promise.resolve();
  };
  fake.host = {
    version: 2,
    React,
    ui,
    motion: {
      motion,
      AnimatePresence: ({ children }: Props) => children ?? null,
      Collapse: ({ open, children }: Props) => (open ? children : null),
      tween: {},
      Reorder: { Group: text("ul"), Item: ({ children }: Props) => h("li", null, children) },
      useDragControls: () => ({ start: () => undefined }),
    },
    language: () => "pt-BR",
    useLanguage: () => "pt-BR",
    time: { ago: () => "há 1 min", now: () => Date.UTC(2026, 10, 29) },
    useStore: (pick: (state: any) => unknown) => pick(fake.state),
    useProviderOf: () => null,
    useBoundLook: () => (capability: string, binding: { value: string; label?: string }) => ({ label: capability, text: binding.label ?? binding.value, source: null }),
    useLoad,
    useBlock: () => ({ item: "i1", step: "s1", version: "v1", send }),
    useViewed: () => {
      const [viewed, setViewed] = useState<string[]>([]);
      return { viewed, toggle: (id: string) => setViewed((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id])), clear: () => setViewed([]) };
    },
    useNavigate: () => (to: string) => fake.navigated.push(to),
    useSend: () => {
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState<string | null>(null);
      return {
        busy,
        error,
        send: (action: string, payload: unknown) => {
          setBusy(true);
          return send(action, payload)
            .catch((e: unknown) => setError(String(e)))
            .finally(() => setBusy(false));
        },
      };
    },
    errorText: (e: any) => String(e?.message ?? e),
    api: {
      call: async (connection: string, action: string, args: Record<string, unknown>) => {
        fake.calls.push([connection, action, args]);
        return fake.answer(connection, action, args);
      },
    },
    block: (type: string, view: any, options?: { fills?: boolean }) => fake.blocks.set(type, { view, options }),
    screen: (screen: any) => fake.screens.push(screen),
    planSection: (section: any) => fake.planSections.push(section),
    board: () => undefined,
  };
  return fake;
}
