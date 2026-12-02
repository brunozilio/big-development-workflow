export type Guid = { sessionID: number; localID: number };

type Assignment = { defID?: Guid; value?: { boolValue?: boolean; textValue?: { characters?: string }; guidValue?: Guid } };

type Reference = { defID?: Guid; componentPropNodeField?: string };

export type NodeChange = {
  guid?: Guid;
  parentIndex?: { guid: Guid; position: string };
  type?: string;
  name?: string;
  visible?: boolean;
  textData?: { characters?: string };
  symbolData?: { symbolID?: Guid; symbolOverrides?: NodeChange[] };
  componentPropRefs?: Reference[];
  componentPropAssignments?: Assignment[];
  overrideKey?: Guid;
  overriddenSymbolID?: Guid;
  guidPath?: { guids?: Guid[] };
  componentPropDefs?: { id?: Guid; parentPropDefId?: Guid }[];
};

export type Shown = { name: string; type: string; visible: boolean; characters?: string; children: Shown[] };

type Override = { path: string[]; change: NodeChange };

type Scope = { overrides: Override[]; props: Map<string, Assignment["value"]>; parents: Map<string, string>; texts: Assignment["value"][] };

const MOST_NODES = 20_000;
const NESTED = 24;
const TYPES: Record<string, string> = { SYMBOL: "COMPONENT", ROUNDED_RECTANGLE: "RECTANGLE" };

const NONE = 4294967295;

export const keyOf = (guid: Guid) => `${guid.sessionID}:${guid.localID}`;

const real = (guid: Guid | undefined): Guid | undefined => (guid === undefined || guid.sessionID === NONE ? undefined : guid);

export function guidOf(id: string): Guid | null {
  const found = /(\d+):(\d+)$/.exec(id);
  return found ? { sessionID: Number(found[1]), localID: Number(found[2]) } : null;
}

function latest(changes: NodeChange[]): Map<string, NodeChange> {
  const nodes = new Map<string, NodeChange>();
  for (const change of changes) {
    if (change.guid === undefined) continue;
    const key = keyOf(change.guid);
    nodes.set(key, { ...nodes.get(key), ...change });
  }
  return nodes;
}

function ordered(nodes: Map<string, NodeChange>): Map<string, NodeChange[]> {
  const children = new Map<string, NodeChange[]>();
  for (const node of nodes.values()) {
    if (node.parentIndex?.guid === undefined) continue;
    const parent = keyOf(node.parentIndex.guid);
    children.set(parent, [...(children.get(parent) ?? []), node]);
  }
  const position = (node: NodeChange) => node.parentIndex?.position ?? "";
  for (const list of children.values()) list.sort((left, right) => (position(left) < position(right) ? -1 : position(left) > position(right) ? 1 : 0));
  return children;
}

const overridesOf = (changes: NodeChange[] | undefined): Override[] =>
  (changes ?? []).map((change) => ({ path: (change.guidPath?.guids ?? []).map(keyOf), change })).filter(({ path }) => path.length > 0);

function propsOf(node: NodeChange): Scope["props"] {
  const given = (node.componentPropAssignments ?? []).filter((one) => one.defID !== undefined && one.value !== undefined);
  return new Map(given.map((one) => [keyOf(one.defID as Guid), one.value]));
}

function overridden(node: NodeChange, key: string, scope: Scope): NodeChange {
  let found = node;
  for (const { path, change } of scope.overrides) {
    if (path.length === 1 && path[0] === key) found = { ...found, ...change, guid: node.guid, type: node.type, name: change.name ?? node.name };
  }
  for (const reference of node.componentPropRefs ?? []) {
    const own = reference.defID ? keyOf(reference.defID) : "";
    const parent = scope.parents.get(own);
    const named = scope.props.get(own) ?? (parent === undefined ? undefined : scope.props.get(parent));
    const lone = reference.componentPropNodeField === "TEXT_DATA" && scope.texts.length === 1 ? scope.texts[0] : undefined;
    const given = named ?? lone;
    if (given === undefined) continue;
    if (reference.componentPropNodeField === "VISIBLE" && typeof given?.boolValue === "boolean") found = { ...found, visible: given.boolValue };
    if (reference.componentPropNodeField === "TEXT_DATA" && typeof given?.textValue?.characters === "string") found = { ...found, textData: given.textValue };
    if (reference.componentPropNodeField === "OVERRIDDEN_SYMBOL_ID" && given?.guidValue) found = { ...found, overriddenSymbolID: given.guidValue };
  }
  return found;
}

function parentsOf(symbol: NodeChange | undefined): Map<string, string> {
  const defined = (symbol?.componentPropDefs ?? []).filter((one) => one.id !== undefined && one.parentPropDefId !== undefined);
  return new Map(defined.map((one) => [keyOf(one.id as Guid), keyOf(one.parentPropDefId as Guid)]));
}

function within(node: NodeChange, key: string, scope: Scope, symbol: NodeChange | undefined): Scope {
  const outer = scope.overrides.filter(({ path }) => path.length > 1 && path[0] === key).map(({ path, change }) => ({ path: path.slice(1), change }));
  const props = propsOf(node);
  const parents = parentsOf(symbol);
  const known = new Set([...parents.keys(), ...parents.values()]);
  const texts = [...props.entries()].filter(([id, value]) => !known.has(id) && typeof value?.textValue?.characters === "string").map(([, value]) => value);
  return { overrides: [...overridesOf(node.symbolData?.symbolOverrides), ...outer], props, parents, texts };
}

class Scene {
  left = MOST_NODES;
  constructor(
    private children: Map<string, NodeChange[]>,
    private nodes: Map<string, NodeChange>,
  ) {}

  shown(node: NodeChange, scope: Scope, nested: number): Shown {
    this.left -= 1;
    const key = keyOf((node.overrideKey ?? node.guid) as Guid);
    const found = overridden(node, key, scope);
    const instance = found.type === "INSTANCE";
    const symbol = real(found.overriddenSymbolID) ?? real(found.symbolData?.symbolID);
    const source = instance ? symbol : node.guid;
    const inner = instance ? within(found, key, scope, symbol && this.nodes.get(keyOf(symbol))) : scope;
    const hidden = found.visible === false || (instance && nested >= NESTED);
    const listed = hidden || source === undefined ? [] : (this.children.get(keyOf(source)) ?? []);
    const children: Shown[] = [];
    for (const child of listed) if (this.left > 0) children.push(this.shown(child, inner, instance ? nested + 1 : nested));
    const type = String(found.type ?? "");
    const shown: Shown = { name: found.name ?? "", type: TYPES[type] ?? type, visible: found.visible !== false, children };
    if (type === "TEXT") shown.characters = found.textData?.characters ?? "";
    return shown;
  }
}

const INTERNAL = "Internal Only Canvas";

export function scene(changes: NodeChange[], node: Guid | null): Shown | null {
  const nodes = latest(changes);
  const root = nodes.get(node ? keyOf(node) : "0:0");
  if (root === undefined) return null;
  const children = ordered(nodes);
  if (node === null) children.set("0:0", (children.get("0:0") ?? []).filter((page) => page.name !== INTERNAL || page.visible !== false));
  return new Scene(children, nodes).shown(root, { overrides: [], props: new Map(), parents: new Map(), texts: [] }, 0);
}
