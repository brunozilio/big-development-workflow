import { type Failure, FakeHttp, Host, type Options, BRAND, configured, contextOf, sections } from "./host.ts";

export { FakeHttp, type Failure };

export type Creds = { connection: string; token: string; settings: Record<string, unknown> };

export const creds = (token: string, settings: Record<string, unknown> = {}): Creds => ({ connection: "c1", token, settings });

export type Language = "en" | "es" | "pt";

export class ConnectorError extends Error {
  constructor(readonly kind: string, message: string, readonly retryAfter?: number) {
    super(message);
  }
}

function normalized(error: unknown): ConnectorError {
  if (error instanceof ConnectorError) return error;
  const found = error as { class?: { kind?: string; retry_after?: number }; message?: string };
  const message = String(found?.message ?? error);
  return new ConnectorError(found?.class?.kind ?? "permanent", message, found?.class?.retry_after);
}

export type Loaded = {
  name: string;
  module: Record<string, any>;
  host: Host;
  http: FakeHttp;
  ctx: any;
  provider(): any;
  action(name: string): any;
  presentation(language?: Language): any;
  alternatives(language?: Language): any[];
  call(action: string, args?: Record<string, unknown>, given?: { creds?: Creds; key?: string }): Promise<any>;
  accounts(given?: Creds): Promise<any[]>;
  invoke(name: string, input: Record<string, unknown>): Promise<any>;
};

async function guarded<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw normalized(error);
  }
}

export async function connector(name: string, options: Options & { creds?: Creds } = {}): Promise<Loaded> {
  const module = await import(`../connectors/${name}/index.ts`);
  const host = new Host(options);
  const config = configured(module, { ...(sections[name] ?? {}), ...(options.config ?? {}) });
  const ctx = contextOf(host, { config, connectors: sections.connectors, brand: BRAND });
  const fallback = options.creds ?? creds("token");
  const loaded: Loaded = {
    name,
    module,
    host,
    http: host.http,
    ctx,
    provider: () => module.provider({}, ctx),
    action: (wanted) => loaded.provider().actions.find((action: any) => action.name === wanted),
    presentation: (language = "en") => module.presentation?.({ language }, ctx),
    alternatives: (language = "en") => module.alternatives?.({ language }, ctx) ?? [],
    call: (action, args = {}, given = {}) =>
      guarded(() => module.call({ action, args, creds: given.creds ?? fallback, idempotencyKey: given.key ?? "k" }, ctx)),
    accounts: (given) => guarded(() => module.accounts({ creds: given ?? fallback }, ctx)),
    invoke: (function_, input) => guarded(() => module[function_](input, ctx)),
  };
  return loaded;
}

export async function failure(promise: Promise<unknown>): Promise<ConnectorError> {
  try {
    const value = await promise;
    throw new Error(`expected a failure, got ${JSON.stringify(value)}`);
  } catch (error) {
    if (error instanceof ConnectorError) return error;
    throw error;
  }
}

const ofKind = (kind: string, value: unknown): boolean => {
  switch (kind) {
    case "string":
      return typeof value === "string";
    case "integer":
      return Number.isInteger(value);
    case "number":
      return typeof value === "number";
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return value !== null && typeof value === "object" && !Array.isArray(value);
    default:
      return true;
  }
};

export function conforms(schema: any, value: any): string | null {
  const kind = String(schema?.type ?? "");
  if (!ofKind(kind, value)) return `expected ${kind}, got ${JSON.stringify(value)}`;
  const required: string[] = Array.isArray(schema?.required) ? schema.required : [];
  for (const [name, property] of Object.entries<any>(schema?.properties ?? {})) {
    const field = value?.[name];
    if ((field === null || field === undefined) && !required.includes(name)) continue;
    const wanted = String(property?.type ?? "");
    if (!ofKind(wanted, field)) return `\`${name}\` should be ${wanted}, got ${JSON.stringify(field)}`;
  }
  return null;
}

export async function checkedCall(loaded: Loaded, action: string, args: Record<string, unknown> = {}, given: { creds?: Creds; key?: string } = {}) {
  const answer = await loaded.call(action, args, given);
  const spec = loaded.action(action);
  if (spec === undefined) throw new Error(`no ${action}`);
  const problem = conforms(spec.output_schema, answer);
  if (problem !== null) throw new Error(`${action}: ${problem}`);
  return answer;
}
