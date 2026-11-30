import { type Action, declaring, looks, object } from "sdk/connectors/contracts.ts";

const { read } = declaring({ "design.frame": looks(true) }, { "design.frame": "Read a design frame by its link." });

export function design(): Action[] {
  const frame = object(
    [["ref", "string"], ["name", "string"]],
    [
      ["file", "string"],
      ["url", "string"],
      ["texts", "array"],
      ["outline", "string"],
      ["image", ["string", "null"]],
      ["picture", ["object", "null"]],
    ],
  );
  return [read("design.frame", object([["url", "string"]]), frame)];
}
