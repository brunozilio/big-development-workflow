import { encode, fail } from "sdk/connectors/index.ts";
import { type Received, close, open, receive, send } from "sdk/connectors/socket.ts";
import { type Keep, type Schema, idOf, message, schemaOf, uint } from "./kiwi.ts";
import { base } from "./login.ts";
import type { Guid, NodeChange } from "./scene.ts";

const VERSION = 1_000_000;
const ANSWER_MS = 60_000;
const DEEP = 64;
const PAGES_DEEP = 1;
const WIRE = "6669672d77697265";
const WIRE_HEADER = 12;

const KEEP: Keep = {
  Message: ["type", "sessionID", "nodeChanges"],
  NodeChange: ["guid", "parentIndex", "type", "name", "visible", "textData", "symbolData", "componentPropRefs", "componentPropAssignments", "overrideKey", "overriddenSymbolID", "guidPath", "componentPropDefs"],
  ComponentPropDef: ["id", "parentPropDefId"],
  TextData: ["characters"],
  SymbolData: ["symbolID", "symbolOverrides"],
  ComponentPropRef: ["defID", "componentPropNodeField"],
  ComponentPropAssignment: ["defID", "value"],
  ComponentPropValue: ["boolValue", "textValue", "guidValue"],
};

const inflated = (ctx, base64: string, skip = 0): string =>
  ctx.encoding.inflate({ data: base64, from: "base64", format: "zstd", skip, to: "latin1" });

function framed(ctx, bytes: number[]): { base64: string } {
  const header = 1 | (bytes.length << 3);
  const frame = [0x28, 0xb5, 0x2f, 0xfd, 0x20, bytes.length, header & 255, (header >> 8) & 255, (header >> 16) & 255, ...bytes];
  const hex = frame.map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return { base64: ctx.encoding.convert({ data: hex, from: "hex", to: "base64" }) };
}

function asked(schema: Schema, session: number, node: Guid, depth: number): number[] {
  const query = [...uint(idOf(schema, "SceneGraphQuery", "startingNode")), ...uint(node.sessionID), ...uint(node.localID), ...uint(idOf(schema, "SceneGraphQuery", "depth")), ...uint(depth), 0];
  return [
    ...uint(idOf(schema, "Message", "type")),
    ...uint(idOf(schema, "MessageType", "SCENE_GRAPH_QUERY")),
    ...uint(idOf(schema, "Message", "sessionID")),
    ...uint(session),
    ...uint(idOf(schema, "Message", "sceneGraphQueries")),
    ...uint(1),
    ...query,
    0,
  ];
}

const wire = (ctx, base64: string) => ctx.encoding.convert({ data: base64.slice(0, 12), from: "base64", to: "hex" }).startsWith(WIRE);

type Heard = { schema?: Schema; session: number; nodes: NodeChange[]; asked: boolean; done: boolean };

function heard(ctx, socket: number, received: Received, state: Heard, node: Guid, depth: number) {
  if (received.base64 === undefined) return;
  if (state.schema === undefined) {
    if (wire(ctx, received.base64)) state.schema = schemaOf(inflated(ctx, received.base64, WIRE_HEADER));
    return;
  }
  const found = message(state.schema, inflated(ctx, received.base64), KEEP);
  switch (found.type) {
    case "NOTIFY_SHOULD_UPGRADE":
      return fail("permanent", "Figma asks for a newer version of its editor protocol than this connector speaks");
    case "JOIN_START":
    case "JOIN_START_SKIP_RELOAD":
    case "JOIN_START_JOURNALED":
      state.session = found.sessionID ?? 0;
      return;
    case "JOIN_END":
      if (!state.asked) send(ctx, socket, [framed(ctx, asked(state.schema, state.session, node, depth))]);
      state.asked = true;
      return;
    case "NODE_CHANGES":
      for (const change of found.nodeChanges ?? []) state.nodes.push(change);
      return;
    case "SCENE_GRAPH_REPLY":
      state.done = state.asked;
  }
}

function tracking(ctx): string {
  return ctx.crypto.random({ bytes: 12, output: "base64url" });
}

export function nodesOf(ctx, cookies: string, file: string, node: Guid | null): NodeChange[] {
  const address = `${base(ctx).replace(/^https:/, "wss:")}/api/multiplayer/${encode(file)}`;
  const url = `${address}?role=viewer&tracking_session_id=${tracking(ctx)}&version=${VERSION}&recentReload=0`;
  const socket = open(ctx, url, { origin: base(ctx), cookie: cookies });
  const state: Heard = { session: 0, nodes: [], asked: false, done: false };
  const deadline = Date.now() + ANSWER_MS;
  try {
    while (!state.done) {
      const left = deadline - Date.now();
      if (left <= 0) fail("transient", "Figma did not send the design in time");
      const received = receive(ctx, socket, left);
      if (received.closed) fail("permanent", "Figma closed the file before sending the design; check that this account can open it");
      heard(ctx, socket, received, state, node ?? { sessionID: 0, localID: 0 }, node ? DEEP : PAGES_DEEP);
    }
  } finally {
    close(ctx, socket);
  }
  return state.nodes;
}
