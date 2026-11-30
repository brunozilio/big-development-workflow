import { stageStep } from "./development/stageStep.ts";

type Host = any;
type Item = any;

export const FROM_TYPE = "application/x-item-from";
export const TRAY = "tray";

const TEXT: Record<string, Record<string, string>> = {
  "pt-BR": {
    build: "Montar pacote",
    fresh: "Pacote",
    hint: "Arraste as tarefas de baixo para cá",
    create: "Criar pacote",
    cancel: "Cancelar",
    back: "Voltar para entregues",
    unlink: "Tirar do pacote",
  },
  en: {
    build: "Build a package",
    fresh: "Package",
    hint: "Drag tasks from below into here",
    create: "Create package",
    cancel: "Cancel",
    back: "Back to delivered",
    unlink: "Remove from the package",
  },
  es: {
    build: "Armar paquete",
    fresh: "Paquete",
    hint: "Arrastra las tareas de abajo hasta aquí",
    create: "Crear paquete",
    cancel: "Cancelar",
    back: "Volver a entregadas",
    unlink: "Quitar del paquete",
  },
};

export function say(language: string, key: string): string {
  const table = TEXT[language] ?? TEXT[String(language).split("-")[0]] ?? TEXT.en;
  return table[key] ?? TEXT.en[key] ?? key;
}

export function isGroup(it: Item): boolean {
  return Boolean(it.groups) || (it.links?.length ?? 0) > 0;
}

export function movable(it: Item, accepting: boolean): boolean {
  return accepting && !isGroup(it) && it.group === "delivered" && !it.archivedAt;
}

export function loose(it: Item, linked: Set<string>): boolean {
  return !isGroup(it) && !linked.has(it.id) && it.group === "delivered" && !it.archivedAt;
}

export function command(it: Item, key: "link" | "unlink", fallback: { link: string; unlink: string } | null): string | null {
  return it.groups?.[key] ?? fallback?.[key] ?? null;
}

export interface Move {
  leave: { item: string; action: string } | null;
  join: { item: string; action: string } | null;
}

export function moveOf(items: Item[], commands: { link: string; unlink: string } | null, target: Item, from: string | null): Move {
  const source = from && from !== TRAY ? items.find((it) => it.id === from) : undefined;
  const unlink = source && source.id !== target.id ? command(source, "unlink", commands) : null;
  const link = command(target, "link", commands);
  return { leave: source && unlink ? { item: source.id, action: unlink } : null, join: link ? { item: target.id, action: link } : null };
}

export default function release(host: Host) {
  const { React } = host;
  const { useEffect, useMemo, useState } = React;
  const { motion, AnimatePresence, Collapse, tween } = host.motion;
  const { Button, IconButton, Icon, Tooltip, cn, toast, OriginKey, LiveDot, Node, OriginCell, stop, SendError } = host.ui;
  const { DRAG_TYPE, membersOf } = host.items;

  const useSay = () => {
    const language = host.useLanguage();
    return (key: string) => say(language, key);
  };

  const send = (item: Item, action: string, payload: unknown) => host.api.input(item.id, item.current ?? "", { action, payload });

  const ready = (id: string, left = 200): Promise<Item> => {
    const found = host.items.get().find((it: Item) => it.id === id);
    if (found?.joinable && found.current) return Promise.resolve(found);
    if (left <= 0) return Promise.reject(new Error("timeout"));
    return new Promise((resolve) => setTimeout(resolve, 300)).then(() => ready(id, left - 1));
  };

  const openOnKey = (e: any, open: () => void) => {
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    open();
  };

  const NONE = { workflow: null, commands: null };

  function useGroupingWorkflow(application: string | null) {
    const [workflow, setWorkflow] = useState(NONE);
    useEffect(() => {
      let live = true;
      host.api
        .groupingWorkflow(application)
        .then((found: any) => live && setWorkflow(found))
        .catch(() => live && setWorkflow(NONE));
      return () => {
        live = false;
      };
    }, [application]);
    return workflow;
  }

  function Trail({ stages }: { stages: any[] }) {
    return (
      <span className="hidden items-center md:flex">
        {stages.map((stage, i) => (
          <span key={stage.id} className="flex items-center">
            {i > 0 && (
              <span className={cn("flex items-center", stage.state === "passed" ? "text-success" : "text-faint")}>
                <span style={{ width: 6 }} className={cn("block h-px", stage.state === "passed" ? "bg-success/50" : "border-t border-dashed border-line-strong")} />
                {stage.gate === "change" && <Icon name="approval" size={11} strokeWidth={1.8} />}
                <span style={{ width: 6 }} className={cn("block h-px", stage.state === "passed" ? "bg-success/50" : "border-t border-dashed border-line-strong")} />
              </span>
            )}
            <Tooltip content={stage.change ? `${stage.label} · ${stage.change.key} ${stage.change.label}` : stage.label}>
              <span className="flex rounded-full" title={stage.label}>
                <Node s={stageStep(stage)} state={stage.state} size={20} />
              </span>
            </Tooltip>
          </span>
        ))}
      </span>
    );
  }

  function Member({ it, from, movable: canMove, onOpen }: { it: Item; from: string; movable: boolean; onOpen: () => void }) {
    const title = host.useTitle();
    const drag = canMove
      ? {
          draggable: true,
          onDragStart: (e: any) => {
            e.dataTransfer.setData(DRAG_TYPE, it.id);
            e.dataTransfer.setData(FROM_TYPE, from);
          },
        }
      : {};
    return (
      <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e: any) => openOnKey(e, onOpen)} {...drag} className={cn("flex min-h-[44px] cursor-pointer items-center gap-3 rounded-control pl-9 pr-2.5 transition-colors hover:bg-hover", canMove && "cursor-grab active:cursor-grabbing")}>
        {it.origin && (
          <OriginCell>
            <OriginKey origin={it.origin} className="min-w-0 shrink" />
          </OriginCell>
        )}
        <span className="truncate text-base text-fg2">{title(it)}</span>
      </div>
    );
  }

  function GroupRow({ it, onOpen, onDropItem }: { it: Item; onOpen: (it: Item) => void; onDropItem: (target: Item, id: string, from: string | null) => void }) {
    const title = host.useTitle();
    const items = host.useItems();
    const members = useMemo(() => membersOf(it, items), [it, items]);
    const [open, setOpen] = useState(false);
    const [over, setOver] = useState(false);
    const accepts = Boolean(it.joinable);
    const drop = (e: any) => {
      setOver(false);
      const id = e.dataTransfer.getData(DRAG_TYPE);
      const from = e.dataTransfer.getData(FROM_TYPE) || null;
      if (id && accepts && from !== it.id) onDropItem(it, id, from);
    };
    const dragOver = (e: any) => {
      if (accepts && e.dataTransfer.types.includes(DRAG_TYPE)) {
        e.preventDefault();
        setOver(true);
      }
    };
    return (
      <div onDragOver={dragOver} onDragLeave={() => setOver(false)} onDrop={drop} className={cn("rounded-card transition-colors", over && "bg-accent-soft")}>
        <div role="button" tabIndex={0} onClick={() => onOpen(it)} onKeyDown={(e: any) => openOnKey(e, () => onOpen(it))} className="group flex min-h-[52px] w-full cursor-pointer items-center gap-3 rounded-control px-2.5 text-left transition-colors hover:bg-hover">
          <OriginCell>
            <Icon name="package" size={15} className="shrink-0 text-muted" />
          </OriginCell>
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-md text-fg">{title(it)}</span>
            <button
              aria-expanded={open}
              onPointerDown={(e: any) => e.stopPropagation()}
              onClick={(e: any) => {
                e.stopPropagation();
                setOpen(!open);
              }}
              className="inline-flex h-6 items-center gap-1 rounded-control-sm bg-inset px-2 text-sm text-fg2 transition-colors hover:bg-active hover:text-fg"
            >
              <Icon name="sTicket" size={13} />
              <span className="tabular-nums">{members.length}</span>
              <motion.span initial={false} animate={{ rotate: open ? 0 : -90 }} transition={tween} className="flex text-faint">
                <Icon name="down" size={12} />
              </motion.span>
            </button>
            {it.live && <LiveDot />}
          </span>
          <span className="ml-auto flex shrink-0 items-center justify-end gap-3" {...stop}>
            {it.trail && <Trail stages={it.trail} />}
          </span>
        </div>
        <Collapse open={open || over}>
          {members.map((member: Item) => (
            <Member key={member.id} it={member} from={it.id} movable={accepts} onOpen={() => onOpen(member)} />
          ))}
        </Collapse>
      </div>
    );
  }

  function Entry({ it, onReturn }: { it: Item; onReturn: () => void }) {
    const t = useSay();
    const title = host.useTitle();
    const start = (e: any) => {
      e.dataTransfer.setData(DRAG_TYPE, it.id);
      e.dataTransfer.setData(FROM_TYPE, TRAY);
    };
    return (
      <li draggable onDragStart={start} className="group flex min-h-[44px] cursor-grab items-center gap-3 rounded-control px-2.5 transition-colors hover:bg-hover active:cursor-grabbing">
        <Icon name="drag" size={14} className="text-faint" />
        {it.origin && <OriginKey origin={it.origin} />}
        <span className="truncate text-base text-fg">{title(it)}</span>
        <IconButton tooltip={t("back")} size="sm" className="ml-auto" onClick={onReturn}>
          <Icon name="close" size={14} />
        </IconButton>
      </li>
    );
  }

  function Tray({ chosen, busy, onAdd, onReturn, onCancel, onCreate }: { chosen: Item[]; busy: boolean; onAdd: (id: string) => void; onReturn: (id: string) => void; onCancel: () => void; onCreate: () => void }) {
    const t = useSay();
    const [over, setOver] = useState(false);
    const dragOver = (e: any) => {
      if (e.dataTransfer.types.includes(DRAG_TYPE)) {
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }
    };
    const drop = (e: any) => {
      e.stopPropagation();
      setOver(false);
      const id = e.dataTransfer.getData(DRAG_TYPE);
      if (id) onAdd(id);
    };
    return (
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0 } }} transition={tween} className="overflow-hidden">
        <div onDragOver={dragOver} onDragLeave={() => setOver(false)} onDrop={drop} style={{ borderStyle: "dashed" }} className={cn("mb-3 rounded-card border p-2 transition-colors", over ? "border-accent bg-accent-soft" : "border-line-strong bg-subtle")}>
          {chosen.length === 0 ? (
            <div style={{ minHeight: 72 }} className="flex items-center justify-center gap-2 text-sm text-muted">
              <Icon name="up" size={15} />
              {t("hint")}
            </div>
          ) : (
            <ul>
              {chosen.map((it) => (
                <Entry key={it.id} it={it} onReturn={() => onReturn(it.id)} />
              ))}
            </ul>
          )}
          <div className="flex items-center justify-end gap-2 px-1 pt-2">
            <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button size="sm" variant="primary" disabled={busy || chosen.length === 0} onClick={onCreate}>
              {t("create")}
            </Button>
          </div>
        </div>
      </motion.div>
    );
  }

  function BuildButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
    const t = useSay();
    const look = on ? "bg-active text-fg" : "text-muted hover:bg-hover hover:text-fg2";
    return (
      <button aria-pressed={on} onClick={onToggle} className={cn("hit-44 inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-sm transition-colors", look)}>
        <Icon name="package" size={14} />
        {t("build")}
      </button>
    );
  }

  function TrayOf({ draft, busyCreate, onAdd, onReturn, onCancel }: { draft: string[] | null; busyCreate: (title: string) => Promise<string | null>; onAdd: (id: string) => void; onReturn: (id: string) => void; onCancel: () => void }) {
    const t = useSay();
    const items = host.useItems();
    const [busy, setBusy] = useState(false);
    const chosen = (draft ?? []).map((id) => items.find((it: Item) => it.id === id)).filter(Boolean);
    const create = () => {
      setBusy(true);
      void busyCreate(t("fresh")).then((failed) => {
        if (failed) toast.error(failed);
        setBusy(false);
      });
    };
    return <AnimatePresence initial={false}>{draft !== null && <Tray chosen={chosen} busy={busy} onAdd={onAdd} onReturn={onReturn} onCancel={onCancel} onCreate={create} />}</AnimatePresence>;
  }

  async function build(workflow: string, commands: any, application: string | null, title: string, ids: string[]) {
    const it = await host.api.createItem({ application, workflow, text: title, model: "auto", effort: "medium", attachments: [] });
    host.items.set((all: Item[]) => (all.some((x) => x.id === it.id) ? all : [it, ...all]));
    const live = await ready(it.id);
    await send(live, (live.groups ?? commands).link, { items: ids });
  }

  function useReleaseBoard(items: Item[], application: string | null) {
    const [draft, setDraft] = useState(null as string[] | null);
    const declared = useGroupingWorkflow(application);
    return useMemo(() => {
      const { workflow, commands } = declared as { workflow: string | null; commands: any };
      if (workflow === null) return {};
      const groups = items.filter((it) => isGroup(it) && !it.archivedAt);
      const linked = new Set<string>(groups.flatMap((it) => it.links ?? []));
      const accepting = Boolean(draft) || groups.some((it) => it.joinable);
      const move = (target: Item, id: string, from: string | null) => {
        if (from === TRAY) setDraft((d: string[] | null) => d && d.filter((x) => x !== id));
        const { leave, join } = moveOf(items, commands, target, from);
        const left = leave ? send({ id: leave.item, current: items.find((it) => it.id === leave.item)?.current }, leave.action, { item: id }) : Promise.resolve();
        void left.then(() => (join ? send(target, join.action, { item: id }) : undefined)).catch(host.report);
      };
      const add = (id: string) => {
        const it = items.find((one) => one.id === id);
        if (it && loose(it, linked)) setDraft((d: string[] | null) => (d && !d.includes(id) ? [...d, id] : d));
      };
      const create = (title: string) =>
        build(workflow, commands, application, title, draft ?? [])
          .then(() => {
            setDraft(null);
            return null;
          })
          .catch((e: unknown) => host.errorText(e));
      return {
        hidden: new Set<string>([...linked, ...(draft ?? [])]),
        draggable: (it: Item) => movable(it, accepting),
        action: <BuildButton on={draft !== null} onToggle={() => setDraft(draft === null ? [] : null)} />,
        top: <TrayOf draft={draft} busyCreate={create} onAdd={add} onReturn={(id) => setDraft((d: string[] | null) => d && d.filter((x) => x !== id))} onCancel={() => setDraft(null)} />,
        row: (it: Item, open: (it: Item) => void) => (isGroup(it) ? <GroupRow it={it} onOpen={open} onDropItem={move} /> : null),
      };
    }, [items, draft, declared, application]);
  }

  function MembersBlock({ block }: { block: any }) {
    const t = useSay();
    const title = host.useTitle();
    const items = host.useItems();
    const { busy, error, send: told } = host.useSend();
    const removable = block.removable === true && block.waiting !== false;
    return (
      <div>
        <ul className="divide-y">
          {(block.items ?? []).map((member: any) => {
            const known = items.find((it: Item) => it.id === member.id);
            return (
              <li key={member.id} className="group flex min-h-[44px] items-center gap-3">
                {known?.origin ? <OriginKey origin={known.origin} /> : member.issue && <span className="min-w-[88px] text-base text-fg2">{member.issue}</span>}
                <span className="truncate text-base text-fg">{known ? title(known) : member.title}</span>
                {removable && (
                  <IconButton tooltip={t("unlink")} size="sm" className="ml-auto" disabled={busy} onClick={() => void told(block.remove, { item: member.id })}>
                    <Icon name="minus" size={14} />
                  </IconButton>
                )}
              </li>
            );
          })}
        </ul>
        <SendError error={error} />
      </div>
    );
  }

  host.block("members", MembersBlock);
  host.board(useReleaseBoard);
}
