import { expect } from "bun:test";

import { builtin, bundle } from "./content.ts";

export type Json = any;

export type Command = {
  seq: number;
  kind: string;
  args?: Json;
  step?: string;
  branch?: string;
  connection?: string;
  optional?: boolean;
  [key: string]: Json;
};

export type Reply = (command: Command) => Json | undefined;

export type Loaded = {
  path: string;
  host: { activate: Function; describe: Function; view: Function; branch: Function; protocol: number };
  modules: Record<string, Record<string, any>>;
  activate(activation: Json): Promise<Json>;
  describe(): Promise<Json>;
  view(step: string, state: Json): Promise<Json>;
  run(module: string, name: string, ...args: Json[]): Promise<Json>;
};

const TYPESCRIPT = new Bun.Transpiler({ loader: "ts", trimUnusedImports: false });

export const plain = (value: unknown): Json => JSON.parse(JSON.stringify(value === undefined ? null : value) ?? "null");

const settled = async (value: unknown): Promise<Json> => plain(await value);

export async function load(path: string, source?: string): Promise<Loaded> {
  const bundled = `${bundle(path, source ?? builtin(path))}\nexport { __m };\n`;
  const url = URL.createObjectURL(new Blob([TYPESCRIPT.transformSync(bundled)], { type: "text/javascript" }));
  const module = await import(url).finally(() => URL.revokeObjectURL(url));
  const host = module.host;
  return {
    path,
    host,
    modules: module.__m,
    activate: (activation) => settled(host.activate(plain(activation))),
    describe: () => settled(host.describe()),
    view: (step, state) => settled(host.view(plain({ step, state }))),
    run: (wanted, name, ...args) => settled(module.__m[wanted][name](...args.map(plain))),
  };
}

export type Drive = {
  result: Json;
  asked: Command[];
  journal: Json[];
};

export type Options = {
  target?: Json;
  seed?: string;
  rounds?: number;
};

export function activation(item: Json, journal: Json[], options: Options = {}): Json {
  const given: Json = { item, journal, start: 1000, seed: options.seed ?? item?.id ?? null };
  if (options.target !== undefined) given.target = options.target;
  return given;
}

export class Replied {
  constructor(readonly answer: { ok: Json } | { error: Json }) {}
}

function entry(command: Command, value: Json, round: number): Json {
  if (value instanceof Replied) {
    const given: Json = value.answer;
    return "error" in given
      ? { seq: command.seq, kind: command.kind, error: plain(given.error), at: 2000 + round }
      : { seq: command.seq, kind: command.kind, ok: plain(given.ok), at: 2000 + round };
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value) && "failed" in value) {
    return { seq: command.seq, kind: command.kind, error: value.failed, at: 2000 + round };
  }
  return { seq: command.seq, kind: command.kind, ok: value, at: 2000 + round };
}

export async function drive(workflow: Loaded, item: Json, reply: Reply, options: Options = {}): Promise<Drive> {
  const journal: Json[] = [];
  const asked: Command[] = [];
  for (let round = 0; round < (options.rounds ?? 200); round += 1) {
    const result = await workflow.activate(activation(item, journal, options));
    if (result.state !== "running") {
      expect(await workflow.activate(activation(item, journal, options))).toEqual(result);
      return { result, asked, journal };
    }
    const pending: Command[] = result.pending;
    let answered = false;
    for (const command of pending) {
      if (!asked.some((known) => known.seq === command.seq)) asked.push(command);
      const value = reply(command);
      if (value === undefined) continue;
      answered = true;
      journal.push(entry(command, value instanceof Replied ? value : plain(value), round));
    }
    if (!answered) throw new Error(`the fake host answers something each round: ${JSON.stringify(result)}`);
  }
  throw new Error("the workflow never ended");
}

export const ofKind = (asked: Command[], kind: string): Command[] => asked.filter((command) => command.kind === kind);

export const calls = (asked: Command[], action: string): Command[] =>
  asked.filter((command) => command.kind === "call" && command.args?.action === action);

export const agentsNamed = (asked: Command[], name: string): Command[] =>
  ofKind(asked, "agent").filter((command) => command.args?.name === name);

export const has = (value: Json, key: string): boolean =>
  value !== null && typeof value === "object" && !Array.isArray(value) && key in value;
