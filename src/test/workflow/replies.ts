import { type Command, type Json, type Reply, Replied } from "./harness.ts";

export type Fixtures = { workflow?: string; item?: Json; rounds?: number; replies?: Record<string, Json>; [key: string]: Json };

export type Answer = { ok: Json } | { error: Json } | { unanswered: true };

const isObject = (value: Json): value is Record<string, Json> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const has = (value: Json, name: string): boolean => isObject(value) && Object.hasOwn(value, name);

const text = (value: Json): string => (typeof value === "string" ? value : "");

export function key(command: Command): string {
  if (command.kind === "call") return `${text(command.args?.capability)}.${text(command.args?.action)}`;
  return text(command.kind);
}

const spec = (value: Json): boolean => isObject(value) && Object.keys(value).length > 0 && Object.keys(value).every((name) => name.startsWith("$"));

export function matches(pattern: Json, actual: Json): boolean {
  if (isObject(pattern)) {
    return isObject(actual) && Object.entries(pattern).every(([name, value]) => has(actual, name) && matches(value, actual[name]));
  }
  if (Array.isArray(pattern)) {
    return Array.isArray(actual) && pattern.every((value) => actual.some((found) => matches(value, found)));
  }
  return JSON.stringify(pattern) === JSON.stringify(actual);
}

export function mapOf(fixtures: Fixtures): Record<string, Json> {
  return isObject(fixtures.replies) ? fixtures.replies : fixtures;
}

export function answers(fixtures: Fixtures): (command: Command) => Answer {
  const map = mapOf(fixtures);
  const used = new Map<string, number>();
  const rule = (at: string, rules: Json, command: Command): Answer => {
    if (!Array.isArray(rules)) throw new Error(`\`${at}\`: $when is a list of rules`);
    for (const [index, one] of rules.entries()) {
      if (!isObject(one)) throw new Error(`\`${at}\`: each $when rule is an object`);
      const { $match: pattern, ...rest } = one;
      if (!has(one, "$match") || matches(pattern, command)) return resolve(`${at}/${index}`, rest, command);
    }
    throw new Error(`no $when rule of \`${at}\` matches the command ${JSON.stringify(command)}`);
  };
  const resolve = (at: string, entry: Json, command: Command): Answer => {
    if (!spec(entry)) return { ok: entry };
    if (has(entry, "$when")) return rule(at, entry.$when, command);
    if (has(entry, "$replies")) {
      const list = entry.$replies;
      if (!Array.isArray(list) || list.length === 0) throw new Error(`\`${at}\`: $replies is a non-empty list`);
      const count = used.get(at) ?? 0;
      used.set(at, count + 1);
      return resolve(`${at}#${count}`, list[Math.min(count, list.length - 1)], command);
    }
    if (has(entry, "$reply")) return { ok: entry.$reply };
    if (has(entry, "$error")) return { error: typeof entry.$error === "string" ? { kind: "permanent", message: entry.$error } : entry.$error };
    if (entry.$unanswered === true) return { unanswered: true };
    throw new Error(`\`${at}\`: a fixture object of $ keys holds $when, $replies, $reply, $error or $unanswered`);
  };
  return (command) => {
    const name = key(command);
    const at = [name, text(command.kind), "*"].find((one) => Object.hasOwn(map, one));
    if (at === undefined) throw new Error(`no fixture for \`${name}\` in the fixtures file`);
    return resolve(at, map[at], command);
  };
}

export function replies(fixtures: Fixtures): Reply {
  const answer = answers(fixtures);
  return (command) => {
    const given = answer(command);
    if ("unanswered" in given) return undefined;
    return "error" in given ? new Replied({ error: given.error }) : new Replied({ ok: given.ok });
  };
}
