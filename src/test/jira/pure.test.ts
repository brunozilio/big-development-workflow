import { expect, test } from "bun:test";

import { adfToMarkdown } from "../../connectors/jira/adf.ts";
import { jqlKey, jqlText } from "../../connectors/jira/api.ts";
import { discovered, foundList, lastPage } from "../../connectors/jira/operations.ts";

const document = (blocks: unknown[]) => ({ type: "doc", version: 1, content: blocks });

const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

test("headings, paragraphs and hard breaks read as markdown", () => {
  const blocks = [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Critérios" }] },
    { type: "paragraph", content: [{ type: "text", text: "one" }, { type: "hardBreak" }, { type: "text", text: "two" }] },
    paragraph("three"),
  ];
  expect(adfToMarkdown(document(blocks))).toBe("## Critérios\n\none\ntwo\n\nthree");
});

test("lists and checklists read as markdown lists", () => {
  const item = (text: string) => ({ type: "listItem", content: [paragraph(text)] });
  const blocks = [
    { type: "bulletList", content: [item("a"), item("b")] },
    { type: "orderedList", content: [item("c"), item("d")] },
    {
      type: "taskList",
      attrs: { localId: "l" },
      content: [
        { type: "taskItem", attrs: { localId: "t1", state: "TODO" }, content: [{ type: "text", text: "escrever testes" }] },
        { type: "taskItem", attrs: { localId: "t2", state: "DONE" }, content: [{ type: "text", text: "revisar" }] },
      ],
    },
  ];
  expect(adfToMarkdown(document(blocks))).toBe("- a\n- b\n\n1. c\n2. d\n\n- [ ] escrever testes\n- [x] revisar");
});

test("code, quotes, rules and marks read as markdown", () => {
  const blocks = [
    { type: "codeBlock", attrs: { language: "rust" }, content: [{ type: "text", text: "fn main() {}" }] },
    { type: "blockquote", content: [paragraph("citado")] },
    { type: "rule" },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "cargo test", marks: [{ type: "code" }] },
        { type: "text", text: " " },
        { type: "text", text: "PR", marks: [{ type: "link", attrs: { href: "https://g/1" } }, { type: "strong" }] },
        { type: "text", text: " " },
        { type: "text", text: "ok", marks: [{ type: "em" }] },
      ],
    },
  ];
  expect(adfToMarkdown(document(blocks))).toBe("```rust\nfn main() {}\n```\n\n> citado\n\n---\n\n`cargo test` **[PR](https://g/1)** *ok*");
});

test("an image embedded in the description stays as a markdown image", () => {
  const blocks = [{ type: "mediaSingle", content: [{ type: "media", attrs: { alt: "tela", id: "abc" } }] }];
  expect(adfToMarkdown(document(blocks))).toBe("![tela]");
  expect(adfToMarkdown({ type: "media", attrs: {} })).toBe("![image]");
});

test("mentions and unknown nodes read as text", () => {
  const blocks = [
    { type: "paragraph", content: [{ type: "mention", attrs: { id: "1", text: "@Ana" } }, { type: "text", text: " veja" }] },
    { type: "panel", attrs: { panelType: "info" }, content: [paragraph("dentro")] },
  ];
  expect(adfToMarkdown(document(blocks))).toBe("@Ana veja\n\ndentro");
  expect(adfToMarkdown(null)).toBe("");
  expect(adfToMarkdown("já em markdown")).toBe("já em markdown");
});

test("an operation is picked from what discover lists", () => {
  const text = "- getJiraProject: one project\n- listJiraProjects: projects visible to you\n  inputs: issueIdOrKey";
  expect(discovered(text, "project", "x")).toBe("listJiraProjects");
  expect(discovered(text, "project", "listJiraProjects")).toBe("getJiraProject");
  expect(discovered("transitionId is required", "transition", "x")).toBeUndefined();
  const nested = { data: { projects: [{ key: "A" }], isLast: true } };
  expect(foundList(nested, ["values", "projects"])).toEqual([{ key: "A" }]);
  expect(lastPage(nested)).toBe(true);
});

test("a JQL text keeps only letters, digits and single spaces and a key is checked", () => {
  expect(jqlText("  login!  falha\tção ")).toBe("login falha ção");
  expect(jqlKey("BIG-1")).toBe("BIG-1");
  expect(() => jqlKey("a b")).toThrow('"a b" is not a project or issue key');
});
