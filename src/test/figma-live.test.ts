import { expect, test } from "bun:test";
import { zstdCompressSync, zstdDecompressSync } from "node:zlib";

import { FakeHttp, checkedCall, connector, creds, failure } from "./connector.ts";

const SESSION = creds(`{"cookies":"figma.session=s1","fuid":"7"}`);
const URL = "https://www.figma.com/design/AbC123/App";

type Field = [name: string, type: string, id: number, array?: boolean];
type Definition = { kind: number; fields: Field[] };

const DEFINITIONS: Record<string, Definition> = {
  MessageType: { kind: 0, fields: [["JOIN_START", "", 0], ["NODE_CHANGES", "", 1], ["JOIN_END", "", 3], ["SIGNAL", "", 4], ["NOTIFY_SHOULD_UPGRADE", "", 8], ["SCENE_GRAPH_QUERY", "", 11], ["SCENE_GRAPH_REPLY", "", 12]] },
  NodeType: { kind: 0, fields: [["CANVAS", "", 1], ["FRAME", "", 2], ["SYMBOL", "", 3], ["INSTANCE", "", 4], ["TEXT", "", 5], ["DOCUMENT", "", 6]] },
  PropField: { kind: 0, fields: [["VISIBLE", "", 0], ["TEXT_DATA", "", 1]] },
  GUID: { kind: 1, fields: [["sessionID", "uint", 1], ["localID", "uint", 2]] },
  ParentIndex: { kind: 1, fields: [["guid", "GUID", 1], ["position", "string", 2]] },
  GUIDPath: { kind: 2, fields: [["guids", "GUID", 1, true]] },
  TextData: { kind: 2, fields: [["characters", "string", 1], ["sizes", "float", 2, true]] },
  SymbolData: { kind: 2, fields: [["symbolID", "GUID", 1], ["symbolOverrides", "NodeChange", 2, true]] },
  ComponentPropRef: { kind: 2, fields: [["defID", "GUID", 1], ["componentPropNodeField", "PropField", 2]] },
  ComponentPropValue: { kind: 2, fields: [["boolValue", "bool", 1], ["textValue", "TextData", 2]] },
  ComponentPropAssignment: { kind: 2, fields: [["defID", "GUID", 1], ["value", "ComponentPropValue", 2]] },
  NodeChange: {
    kind: 2,
    fields: [["guid", "GUID", 1], ["parentIndex", "ParentIndex", 2], ["type", "NodeType", 3], ["name", "string", 4], ["visible", "bool", 5], ["textData", "TextData", 6], ["symbolData", "SymbolData", 7], ["guidPath", "GUIDPath", 8], ["componentPropRefs", "ComponentPropRef", 9, true], ["componentPropAssignments", "ComponentPropAssignment", 10, true], ["overriddenSymbolID", "GUID", 13], ["componentPropDefs", "ComponentPropDef", 14, true], ["opacity", "float", 11], ["hash", "byte", 12, true]],
  },
  ComponentPropDef: { kind: 2, fields: [["id", "GUID", 1], ["parentPropDefId", "GUID", 2]] },
  SceneGraphQuery: { kind: 2, fields: [["startingNode", "GUID", 1], ["depth", "uint", 2]] },
  Message: { kind: 2, fields: [["type", "MessageType", 1], ["sessionID", "uint", 2], ["nodeChanges", "NodeChange", 3, true], ["sceneGraphQueries", "SceneGraphQuery", 4, true]] },
};

const NAMES = Object.keys(DEFINITIONS);
const PRIMITIVES: Record<string, number> = { bool: -1, byte: -2, int: -3, uint: -4, float: -5, string: -6 };

const uint = (value: number): number[] => (value > 127 ? [(value & 127) | 128, ...uint(value >>> 7)] : [value]);
const text = (value: string): number[] => [...Buffer.from(value, "utf8"), 0];
const typeOf = (type: string): number => PRIMITIVES[type] ?? NAMES.indexOf(type);
const zigzag = (value: number): number[] => uint(value < 0 ? ((-value - 1) << 1) | 1 : value << 1);

function schema(): number[] {
  const each = NAMES.flatMap((name) => {
    const { kind, fields } = DEFINITIONS[name];
    const listed = fields.flatMap(([field, type, id, array]) => [...text(field), ...zigzag(kind === 0 ? 0 : typeOf(type)), array ? 1 : 0, ...uint(id)]);
    return [...text(name), kind, ...uint(fields.length), ...listed];
  });
  return [...uint(NAMES.length), ...each];
}

function one(type: string, value: any): number[] {
  if (type === "bool") return [value ? 1 : 0];
  if (type === "byte") return [value];
  if (type === "uint") return uint(value);
  if (type === "float") return value === 0 ? [0] : [127, 0, 0, 0];
  if (type === "string") return text(value);
  const { kind, fields } = DEFINITIONS[type];
  if (kind === 0) return uint(fields.find(([name]) => name === value)?.[2] ?? 0);
  const list = (field: Field) => (field[3] ? [...uint(value[field[0]].length), ...value[field[0]].flatMap((item: any) => one(field[1], item))] : one(field[1], value[field[0]]));
  if (kind === 1) return fields.flatMap(list);
  return [...fields.filter(([name]) => value[name] !== undefined).flatMap((field) => [...uint(field[2]), ...list(field)]), 0];
}

const packed = (bytes: number[]) => zstdCompressSync(Buffer.from(bytes));
const said = (value: any) => ({ base64: packed(one("Message", value)).toString("base64") });
const opening = { base64: Buffer.concat([Buffer.from("fig-wire"), Buffer.from([1, 0, 0, 0]), packed(schema())]).toString("base64") };

const guid = (id: string) => ({ sessionID: Number(id.split(":")[0]), localID: Number(id.split(":")[1]) });
const node = (id: string, parent: string | null, type: string, name: string, more: Record<string, unknown> = {}) => ({
  guid: guid(id),
  ...(parent ? { parentIndex: { guid: guid(parent), position: more.position ?? "!" } } : {}),
  type,
  name,
  opacity: 1,
  hash: [1, 2, 0, 3],
  ...more,
});

const NODES = [
  node("0:0", null, "DOCUMENT", "Document"),
  node("0:1", "0:0", "CANVAS", "Página"),
  node("12:34", "0:1", "FRAME", "Cadastro"),
  node("1:2", "12:34", "INSTANCE", "Campo", { position: "B", symbolData: { symbolID: guid("2:1"), symbolOverrides: [{ guidPath: { guids: [guid("2:2")] }, textData: { characters: "Seu CPF" } }, { guidPath: { guids: [guid("2:3"), guid("3:2")] }, textData: { characters: "por fora" } }] } }),
  node("1:1", "12:34", "TEXT", "Título", { position: "A", textData: { characters: "Atenção: limitação", sizes: [0, 1] } }),
  node("1:3", "12:34", "INSTANCE", "Botão", { position: "C", symbolData: { symbolID: guid("3:1") }, componentPropAssignments: [{ defID: guid("9:1"), value: { textValue: { characters: "Enviar" } } }, { defID: guid("9:2"), value: { boolValue: false } }] }),
  node("1:5", "12:34", "INSTANCE", "Variante", { position: "E", symbolData: { symbolID: guid("4:1") }, overriddenSymbolID: { sessionID: 4294967295, localID: 4294967295 }, componentPropAssignments: [{ defID: guid("8:1"), value: { textValue: { characters: "Pela coleção" } } }] }),
  node("1:6", "12:34", "INSTANCE", "Antiga", { position: "F", symbolData: { symbolID: guid("4:1") }, componentPropAssignments: [{ defID: guid("7:7"), value: { textValue: { characters: "Id antigo" } } }] }),
  node("4:1", "0:1", "SYMBOL", "Variante=A", { componentPropDefs: [{ id: guid("4:9"), parentPropDefId: guid("8:1") }] }),
  node("4:2", "4:1", "TEXT", "rótulo", { textData: { characters: "Padrão" }, componentPropRefs: [{ defID: guid("4:9"), componentPropNodeField: "TEXT_DATA" }] }),
  node("1:4", "12:34", "TEXT", "oculto", { position: "D", visible: false, textData: { characters: "rascunho" } }),
  node("2:1", "0:1", "SYMBOL", "Campo"),
  node("2:2", "2:1", "TEXT", "rótulo", { position: "A", textData: { characters: "Rótulo" } }),
  node("2:3", "2:1", "INSTANCE", "Dica", { position: "B", symbolData: { symbolID: guid("3:1"), symbolOverrides: [{ guidPath: { guids: [guid("3:2")] }, textData: { characters: "por dentro" } }] } }),
  node("3:1", "0:1", "SYMBOL", "Botão"),
  node("3:2", "3:1", "TEXT", "texto", { position: "A", textData: { characters: "Padrão" }, componentPropRefs: [{ defID: guid("9:1"), componentPropNodeField: "TEXT_DATA" }] }),
  node("3:3", "3:1", "TEXT", "ícone", { position: "B", textData: { characters: "seta" }, componentPropRefs: [{ defID: guid("9:2"), componentPropNodeField: "VISIBLE" }] }),
];

const JOINING = [opening, said({ type: "JOIN_START", sessionID: 41 }), said({ type: "SIGNAL" }), said({ type: "JOIN_END" })];

function server(frames: unknown[]) {
  const seen: { opened: any[]; sent: string[]; closed: number } = { opened: [], sent: [], closed: 0 };
  const left = [...frames];
  const socket = (name: string, args: any) => {
    if (name === "socket.open") return seen.opened.push(args), { status: 101, socket: 0 };
    if (name === "socket.send") return seen.sent.push(...args.frames.map((frame: any) => frame.base64)), {};
    if (name === "socket.close") return (seen.closed += 1), {};
    return left.shift() ?? { closed: true };
  };
  return { seen, socket };
}

const PNG = "iVBORw0KGgo=";
const served = () =>
  new FakeHttp().once("GET", "/api/file_metadata/AbC123", 200, { meta: { name: "App" } }).respond("GET", "/file/AbC123/thumbnail", { status: 200, base64: PNG });

async function read(frames: unknown[], url: string, http = served()) {
  const { seen, socket } = server(frames);
  const loaded = await connector("figma", { http, creds: SESSION, socket });
  return { seen, http, answer: checkedCall(loaded, "design.frame", { url }) };
}

const whole = [...JOINING, said({ type: "NODE_CHANGES", nodeChanges: NODES }), said({ type: "SCENE_GRAPH_REPLY" })];

test("a session reads the frame with the texts each instance shows", async () => {
  const { seen, http, answer } = await read(whole, `${URL}?node-id=12-34`);
  const found = await answer;
  expect([found.ref, found.name, found.file]).toEqual(["AbC123:12:34", "Cadastro", "App"]);
  expect(found.image).toBe("https://www.figma.com/file/AbC123/thumbnail?node-id=12-34&in-better-link-exp=true");
  expect(found.picture).toEqual({ media_type: "image/png", data: PNG });
  expect(found.texts).toEqual(["Atenção: limitação", "Seu CPF", "por fora", "seta", "Enviar", "Pela coleção", "Id antigo"]);
  expect(found.outline.split("\n").slice(0, 3)).toEqual(["- Cadastro (frame)", "  - Título (text): Atenção: limitação", "  - Campo (instance)"]);
  expect(seen.opened[0].url).toStartWith("wss://www.figma.com/api/multiplayer/AbC123?role=viewer&");
  expect(seen.opened[0].headers.cookie).toBe("figma.session=s1");
  expect(http.sent.map((request) => request.url)).toEqual(["https://www.figma.com/api/file_metadata/AbC123", found.image]);
  expect(http.sent.every((request) => request.headers?.cookie === "figma.session=s1")).toBe(true);
  expect(seen.closed).toBe(1);
});

test("it sends a single message, and it only asks for the node", async () => {
  const { seen, answer } = await read(whole, `${URL}?node-id=12-34`);
  await answer;
  expect(seen.sent).toHaveLength(1);
  const asked = [...zstdDecompressSync(Buffer.from(seen.sent[0], "base64"))];
  expect(asked).toEqual(one("Message", { type: "SCENE_GRAPH_QUERY", sessionID: 41, sceneGraphQueries: [{ startingNode: guid("12:34"), depth: 64 }] }));
});

test("a link without a node shows the pages", async () => {
  const { answer } = await read(whole, URL);
  const found = await answer;
  expect(found.ref).toBe("AbC123");
  expect(found.outline).toStartWith("- Document (document)\n  - Página (canvas)");
  expect(found.image).toBe("https://www.figma.com/file/AbC123/thumbnail?in-better-link-exp=true");
});

test("what keeps the design from being read is told", async () => {
  const told = async (frames: unknown[], http?: FakeHttp) => {
    const { seen, answer } = await read(frames, `${URL}?node-id=7-7`, http);
    return { ...(await failure(answer)), message: (await failure(answer)).message, closed: seen.closed };
  };
  expect((await told(whole)).message).toContain("has no node 7:7");
  const unpictured = new FakeHttp().once("GET", "/api/file_metadata/AbC123", 200, { meta: { name: "App" } }).respond("GET", "/thumbnail", { status: 404 });
  const { answer } = await read(whole, `${URL}?node-id=12-34`, unpictured);
  expect((await answer).picture).toBeNull();
  expect((await told([opening, said({ type: "NOTIFY_SHOULD_UPGRADE" })])).message).toContain("newer version");
  const cut = await told(JOINING);
  expect([cut.kind, cut.closed]).toEqual(["permanent", 1]);
  const refused = new FakeHttp().once("GET", "/api/file_metadata/AbC123", 403, { error: true });
  expect((await told([], refused)).message).toContain("cannot open the file AbC123");
});
