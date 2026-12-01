import type { Comment, Person } from "../ui/development/types.ts";
import { said } from "./words.ts";

export type Node = Record<string, unknown> & { kind: string };
export type Call = { action: string; args?: Record<string, unknown>; body?: string };

export const contact = (found: Person) => ({
  id: found.id,
  kind: found.agent ? "agent" : "person",
  name: found.name,
  about: null,
  avatar: null,
  agent: found.agent === true,
  ...(found.you ? { you: true } : {}),
});

export const branch = (text: string) => ({ text, chip: "info", mono: true });

const BADGES = {
  approved: { text: said("blocks.reviewApprove"), tone: "success", icon: "check" },
  changes: { text: said("blocks.requestChanges"), tone: "warning" },
};

export function commentNode(one: Comment): Node {
  return {
    kind: "person",
    person: contact(one.author),
    ...(one.at ? { at: one.at } : {}),
    ...(one.kind === "comment" ? {} : { badge: BADGES[one.kind] }),
    nodes: one.body ? [{ kind: "markdown", text: one.body }] : [],
  };
}

export const linked = (url: string | null | undefined, name: string) => (url ? { link: { label: said("blocks.findingsOpenIn", { name }), url } } : {});

export function native(draw: () => Node[]): { native?: { nodes: Node[] } } {
  try {
    return { native: { nodes: draw() } };
  } catch {
    return {};
  }
}

export const drawn = (action: string, args: Record<string, unknown>) => ({ native: { action, args } });
