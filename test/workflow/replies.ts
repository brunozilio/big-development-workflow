import type { Command, Json, Reply } from "./harness.ts";

export type Fixtures = { workflow?: string; item?: Json; rounds?: number; replies: Record<string, Json> };

const isObject = (value: Json): value is Record<string, Json> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function key(command: Command): string {
  if (command.kind === "call") return `${command.args?.capability ?? ""}.${command.args?.action ?? ""}`;
  return command.kind ?? "";
}

const spec = (value: Json): boolean => isObject(value) && Object.keys(value).length > 0 && Object.keys(value).every((name) => name.startsWith("$"));

export function matches(pattern: Json, actual: Json): boolean {
  if (isObject(pattern)) {
    return isObject(actual) && Object.entries(pattern).every(([name, value]) => name in actual && matches(value, actual[name]));
  }
  if (Array.isArray(pattern)) {
    return Array.isArray(actual) && pattern.every((value) => actual.some((found) => matches(value, found)));
  }
  return JSON.stringify(pattern) === JSON.stringify(actual);
}

export function replies(fixtures: Fixtures): Reply {
  const used = new Map<string, number>();
  const resolve = (at: string, entry: Json, command: Command): Json | undefined => {
    if (!spec(entry)) return entry;
    if ("$when" in entry) {
      const index = (entry.$when as Json[]).findIndex((rule) => !("$match" in rule) || matches(rule.$match, command));
      if (index < 0) throw new Error(`no $when rule of \`${at}\` matches the command ${JSON.stringify(command)}`);
      const { $match: _, ...rest } = entry.$when[index];
      return resolve(`${at}/${index}`, rest, command);
    }
    if ("$replies" in entry) {
      const count = used.get(at) ?? 0;
      used.set(at, count + 1);
      const list: Json[] = entry.$replies;
      return resolve(`${at}#${count}`, list[Math.min(count, list.length - 1)], command);
    }
    if ("$reply" in entry) return entry.$reply;
    if ("$error" in entry) return { failed: typeof entry.$error === "string" ? { kind: "permanent", message: entry.$error } : entry.$error };
    if (entry.$unanswered === true) return undefined;
    throw new Error(`\`${at}\`: a fixture object of $ keys holds $when, $replies, $reply, $error or $unanswered`);
  };
  return (command) => {
    const name = key(command);
    const at = [name, command.kind, "*"].find((one) => one in fixtures.replies);
    if (at === undefined) throw new Error(`no fixture for \`${name}\` in the fixtures file`);
    return resolve(at, fixtures.replies[at], command);
  };
}
