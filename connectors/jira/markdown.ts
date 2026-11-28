type Node = Record<string, any>;

const INLINE =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\[[^\]\n]+\]\([^)\s]+\))|((?<![\w*])\*[^\s*](?:[^*\n]*[^\s*])?\*(?![\w*]))|((?<!\w)_[^\s_](?:[^_\n]*[^\s_])?_(?!\w))/;
const RICH_TEXT = "com.atlassian.jira.plugin.system.customfieldtypes:textarea";
const FENCE = /^\s*```\s*([\w+-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const ORDERED = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;

const text = (value: string, marks: Node[] = []): Node => (marks.length > 0 ? { type: "text", text: value, marks } : { type: "text", text: value });

function token(found: string): Node {
  if (found.startsWith("`")) return text(found.slice(1, -1), [{ type: "code" }]);
  if (found.startsWith("**")) return text(found.slice(2, -2), [{ type: "strong" }]);
  if (found.startsWith("~~")) return text(found.slice(2, -2), [{ type: "strike" }]);
  if (found.startsWith("*") || found.startsWith("_")) return text(found.slice(1, -1), [{ type: "em" }]);
  const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(found);
  return link === null ? text(found) : text(link[1], [{ type: "link", attrs: { href: link[2] } }]);
}

function inline(line: string): Node[] {
  const nodes: Node[] = [];
  let rest = line;
  while (rest !== "") {
    const found = INLINE.exec(rest);
    if (found === null) {
      nodes.push(text(rest));
      break;
    }
    if (found.index > 0) nodes.push(text(rest.slice(0, found.index)));
    nodes.push(token(found[0]));
    rest = rest.slice(found.index + found[0].length);
  }
  return nodes;
}

function paragraph(lines: string[]): Node {
  const content = lines.flatMap((line, index) => (index === 0 ? inline(line) : [{ type: "hardBreak" }, ...inline(line)]));
  return { type: "paragraph", content };
}

function listOf(type: string, lines: string[], pattern: RegExp): Node {
  const content = lines.map((line) => ({ type: "listItem", content: [paragraph([pattern.exec(line)?.[1] ?? line])] }));
  return { type, content };
}

function taken(lines: string[], at: number, pattern: RegExp): string[] {
  const found: string[] = [];
  for (let index = at; index < lines.length && pattern.test(lines[index]) && !RULE.test(lines[index]); index++) found.push(lines[index]);
  return found;
}

function fenced(lines: string[], at: number): [Node, number] {
  const language = FENCE.exec(lines[at])?.[1] ?? "";
  let end = at + 1;
  while (end < lines.length && !FENCE.test(lines[end])) end++;
  const code = lines.slice(at + 1, end).join("\n");
  const node: Node = { type: "codeBlock", content: code === "" ? [] : [text(code)] };
  if (language !== "") node.attrs = { language };
  return [node, end + 1];
}

function plain(line: string): boolean {
  return line.trim() !== "" && ![FENCE, HEADING, RULE, BULLET, ORDERED, QUOTE].some((pattern) => pattern.test(line));
}

function blockAt(lines: string[], at: number): [Node | null, number] {
  const line = lines[at];
  if (line.trim() === "") return [null, at + 1];
  if (FENCE.test(line)) return fenced(lines, at);
  const heading = HEADING.exec(line);
  if (heading !== null) return [{ type: "heading", attrs: { level: heading[1].length }, content: inline(heading[2]) }, at + 1];
  if (RULE.test(line)) return [{ type: "rule" }, at + 1];
  for (const [type, pattern] of [["bulletList", BULLET], ["orderedList", ORDERED]] as const) {
    const found = taken(lines, at, pattern);
    if (found.length > 0) return [listOf(type, found, pattern), at + found.length];
  }
  const quoted = taken(lines, at, QUOTE);
  if (quoted.length > 0) return [{ type: "blockquote", content: [paragraph(quoted.map((one) => QUOTE.exec(one)?.[1] ?? one))] }, at + quoted.length];
  let end = at;
  while (end < lines.length && plain(lines[end])) end++;
  return [paragraph(lines.slice(at, end)), end];
}

export function markdownToAdf(markdown: string): Node {
  const lines = (markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const content: Node[] = [];
  let at = 0;
  while (at < lines.length) {
    const [node, next] = blockAt(lines, at);
    if (node !== null) content.push(node);
    at = next;
  }
  return { type: "doc", version: 1, content };
}

export function richText(field: unknown): boolean {
  const custom = (field as Node)?.schema?.custom;
  return custom === RICH_TEXT;
}
