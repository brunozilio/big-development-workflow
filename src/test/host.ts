import { createHash, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { zstdDecompressSync } from "node:zlib";

import { sections } from "./config.ts";

export type Request = {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  base64?: string;
  parts?: unknown[];
  binary?: boolean;
};

export type Answer = { status: number; body?: string; headers?: Record<string, string>; base64?: string };

export type ErrorKind = "auth" | "rate_limited" | "conflict" | "transient" | "permanent" | "decode" | string;

export type Failure = { kind: ErrorKind; message: string; retryAfter?: number };

type Route = { method: string; part: string; answer: Answer | { failed: Failure }; repeat: boolean };

const textOf = (body: unknown): string => (typeof body === "string" ? body : body === undefined ? "" : JSON.stringify(body));

export class FakeHttp {
  private routes: Route[] = [];
  readonly sent: Request[] = [];

  once(method: string, part: string, status: number, body: unknown = "", headers: Record<string, string> = {}): FakeHttp {
    this.routes.push({ method, part, answer: { status, body: textOf(body), headers }, repeat: false });
    return this;
  }

  always(method: string, part: string, status: number, body: unknown = "", headers: Record<string, string> = {}): FakeHttp {
    this.routes.push({ method, part, answer: { status, body: textOf(body), headers }, repeat: true });
    return this;
  }

  respond(method: string, part: string, answer: Answer): FakeHttp {
    this.routes.push({ method, part, answer, repeat: false });
    return this;
  }

  fail(method: string, part: string, failure: Failure): FakeHttp {
    this.routes.push({ method, part, answer: { failed: failure }, repeat: false });
    return this;
  }

  sentTo(method: string, part: string): Request[] {
    return this.sent.filter((request) => methodOf(request) === method && request.url.includes(part));
  }

  handle(request: Request): unknown {
    this.sent.push(request);
    const method = methodOf(request);
    const found = this.routes.findIndex((route) => route.method === method && request.url.includes(route.part));
    if (found === -1) return failed({ kind: "permanent", message: `no fake answer for ${method} ${request.url}` });
    const route = this.routes[found];
    if (!route.repeat) this.routes.splice(found, 1);
    if ("failed" in route.answer) return failed(route.answer.failed);
    const answer = route.answer;
    const body = answer.body ?? "";
    const shown: Record<string, unknown> = { status: answer.status, headers: lowered(answer.headers ?? {}), body };
    if (request.binary) shown.base64 = answer.base64 ?? Buffer.from(body).toString("base64");
    return shown;
  }
}

const methodOf = (request: Request): string => (request.method ?? "GET").toUpperCase();

const lowered = (headers: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));

const classOf = (failure: Failure) =>
  failure.kind === "rate_limited" ? { kind: failure.kind, retry_after: failure.retryAfter ?? 60000 } : { kind: failure.kind };

const failed = (failure: Failure) => ({ failed: { class: classOf(failure), message: failure.message } });

function bytesOf(data: string, encoding: string): Buffer {
  switch (encoding ?? "") {
    case "":
    case "text":
      return Buffer.from(data ?? "", "utf8");
    case "base64":
      return Buffer.from(data ?? "", "base64");
    case "base64url":
      return Buffer.from((data ?? "").replace(/=+$/, ""), "base64url");
    case "hex":
      return Buffer.from(data ?? "", "hex");
    default:
      throw new Error(`no encoding is called ${encoding}`);
  }
}

function shownAs(bytes: Buffer, encoding: string): string {
  switch (encoding ?? "") {
    case "":
    case "hex":
      return bytes.toString("hex");
    case "text":
      return bytes.toString("utf8");
    case "base64":
      return bytes.toString("base64");
    case "base64url":
      return bytes.toString("base64url");
    case "latin1":
      return bytes.toString("latin1");
    default:
      throw new Error(`no encoding is called ${encoding}`);
  }
}

const input = (args: Record<string, any>, name: string) => bytesOf(args[name], args[`${name}Encoding`]);

function privateKey(encoded: string) {
  try {
    return createPrivateKey({ key: Buffer.from(encoded ?? "", "base64"), format: "der", type: "pkcs8" });
  } catch (error) {
    throw new Error(`the private key is not a P-256 key: ${error}`);
  }
}

function publicOf(encoded: string) {
  const jwk = createPublicKey(privateKey(encoded)).export({ format: "jwk" });
  return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
}

function generated() {
  const { privateKey: made } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const encoded = made.export({ format: "der", type: "pkcs8" }).toString("base64");
  return { private: encoded, public: publicOf(encoded) };
}

const signed = (args: Record<string, any>) =>
  shownAs(sign("sha256", input(args, "data"), { key: privateKey(args.private), dsaEncoding: "ieee-p1363" }), args.output);

export type Mcp = (function_: string, args: Record<string, any>) => unknown;

export type Options = {
  config?: Record<string, unknown>;
  http?: FakeHttp;
  now?: number;
  mcp?: Mcp;
  oauth?: Mcp;
  socket?: Mcp;
};

export class Host {
  readonly logs: string[] = [];
  readonly memory = new Map<string, unknown>();
  readonly http: FakeHttp;
  now: number;

  constructor(private options: Options) {
    this.http = options.http ?? new FakeHttp();
    this.now = options.now ?? 1000;
  }

  call(name: string, args: any): unknown {
    if (name === "http") return this.http.handle(args);
    if (name.startsWith("mcp.")) return this.delegated(this.options.mcp, name, args);
    if (name.startsWith("oauth.")) return this.delegated(this.options.oauth, name, args);
    if (name.startsWith("socket.")) return this.delegated(this.options.socket, name, args);
    return this.local(name, args ?? {});
  }

  private delegated(handler: Mcp | undefined, name: string, args: any): unknown {
    if (handler === undefined) throw new Error(`the test offers no ${name}`);
    return handler(name, args ?? {});
  }

  private local(name: string, args: Record<string, any>): unknown {
    switch (name) {
      case "log":
        this.logs.push(String(args));
        return null;
      case "crypto.sha256":
        return shownAs(createHash("sha256").update(input(args, "data")).digest(), args.output);
      case "crypto.hmac":
        return shownAs(createHmac("sha256", input(args, "key")).update(input(args, "data")).digest(), args.output);
      case "crypto.random":
        return shownAs(randomBytes(Math.min(Number(args.bytes ?? 32), 1024)), args.output);
      case "crypto.ecdsa.generate":
        return generated();
      case "crypto.ecdsa.public":
        return publicOf(args.private);
      case "crypto.ecdsa.sign":
        return signed(args);
      case "encoding.convert":
        return shownAs(bytesOf(args.data, args.from), args.to);
      case "encoding.inflate":
        return shownAs(zstdDecompressSync(bytesOf(args.data, args.from).subarray(Number(args.skip ?? 0))), args.to);
      case "clock.now":
        return this.now;
      case "clock.millis":
        return this.now * 1000;
      case "memory.get":
        return this.memory.get(String(args.name)) ?? null;
      case "memory.set":
        this.memory.set(String(args.name), args.value);
        return null;
      default:
        throw new Error(`the test host offers no ${name}`);
    }
  }
}

function space(host: Host, name: string): any {
  const run = (...args: unknown[]) => host.call(name, args.length > 1 ? args : args[0]);
  return new Proxy(run, { get: (target, key) => (typeof key === "string" ? space(host, `${name}.${key}`) : (target as any)[key]) });
}

export function contextOf(host: Host, data: Record<string, unknown>): any {
  const base: Record<string, unknown> = {
    ...data,
    call: (name: string, value: unknown) => host.call(name, value),
    log: (text: unknown) => host.call("log", String(text)),
  };
  return new Proxy(base, { get: (target, key) => (key in target ? target[key as string] : space(host, String(key))) });
}

export const BRAND = { NAME: "Big", COMMAND: "big" };

export function configured(module: Record<string, any>, given: Record<string, unknown>): Record<string, unknown> {
  const schema: Record<string, { default?: unknown }> = module.config ?? {};
  const applied: Record<string, unknown> = { ...given };
  for (const [name, field] of Object.entries(schema)) {
    if (applied[name] === undefined && field.default !== undefined) applied[name] = field.default;
  }
  return applied;
}

export { sections };
