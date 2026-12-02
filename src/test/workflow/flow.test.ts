import { describe, expect, test } from "bun:test";

import { type Command, type Json, agentsNamed, calls, drive, load } from "./harness.ts";

const PNG = "iVBORw0KGgogcmVzdA==";

const LINK = "https://www.figma.com/design/AbC/App?node-id=1-2";

const DELIVERED = `
import { workflow } from "sdk";
import { plan, develop } from "../steps/index.js";
export default workflow({ name: "delivered", steps: [plan(), develop()] });
`;

const PLANNED = `
import { workflow } from "sdk";
import { plan } from "../steps/index.js";
export default workflow({ name: "planned", steps: [plan()] });
`;

function provider(issue: Json, screen: Json) {
  return (command: Command): Json => {
    if (command.kind === "call" && command.args.capability === "tracker" && command.args.action === "issue") return issue;
    if (command.kind === "call" && command.args.capability === "design" && command.args.action === "frame") return screen;
    if (command.kind === "agent") return { text: "feito", session: "s1", output: null };
    return null;
  };
}

const prompt = (command: Command | undefined): string => command?.args?.input?.prompt ?? "";

const images = (command: Command | undefined): Json[] => command?.args?.input?.images ?? [];

describe("the plan and develop steps read what the item links", () => {
  test("the developer sees the designs the plan read", async () => {
    const issue = { ref: "FIRP-1", title: "Tooltip", description: `Tela: ${LINK}` };
    const screen = {
      ref: "AbC:1:2",
      name: "Cadastro",
      file: "App",
      url: LINK,
      texts: ["Informe o CPF"],
      outline: "- Cadastro (frame)",
      image: null,
      picture: { media_type: "image/png", data: PNG },
    };
    const given = { id: "i1", title: "FIRP-1", issue: "FIRP-1" };
    const { asked } = await drive(await load("workflows/delivered.ts", DELIVERED), given, provider(issue, screen));
    const developer = agentsNamed(asked, "developer")[0];
    expect(developer).toBeDefined();
    const text = prompt(developer);
    expect(text).toContain("Implement the item");
    expect(text).toContain("## Design: Cadastro (App)");
    expect(text).toContain("- Informe o CPF");
    expect(images(developer)).toHaveLength(1);
  });

  test("planning reads the issue from the tracker and hands it to the agent", async () => {
    const issue = {
      ref: "FIRP-2532",
      title: "Exportar extrato",
      status: "A fazer",
      url: "https://t/FIRP-2532",
      type: "História",
      description: `Como cliente quero exportar o extrato.\n\nCritérios: CSV e PDF.\n\nProtótipo: ${LINK}.`,
      subtasks: [{ ref: "FIRP-2533", title: "Backend", status: "A fazer" }],
      comments: [{ author: { name: "Ana" }, body: "Só o mês corrente.", at: "2026-11-20" }],
    };
    const screen = {
      ref: "AbC:1:2",
      name: "Extrato",
      file: "App",
      url: LINK,
      texts: ["Exportar extrato"],
      outline: "- Extrato (frame)",
      image: "https://img/1-2.png",
      picture: { media_type: "image/png", data: PNG },
    };
    const given = { id: "i1", title: "FIRP-2532", issue: "FIRP-2532" };
    const { asked } = await drive(await load("workflows/planned.ts", PLANNED), given, provider(issue, screen));
    const planner = asked.find((command) => command.kind === "agent");
    const text = prompt(planner);
    for (const expected of [
      "Issue FIRP-2532: Exportar extrato",
      "Critérios: CSV e PDF.",
      "FIRP-2533 Backend",
      "Só o mês corrente.",
      "already read for you",
      "## Design: Extrato (App)",
      "- Exportar extrato",
      "attached as images",
    ]) {
      expect(text).toContain(expected);
    }
    expect(images(planner).map((image) => image.media_type)).toEqual(["image/png"]);
    expect(calls(asked, "issue").some((command) => command.args.args.issue === "FIRP-2532")).toBe(true);
    expect(calls(asked, "frame").some((command) => command.args.args.url === LINK)).toBe(true);
  });
});

test("planning sees the image attachments on the issue", async () => {
  const issue = {
    ref: "FIRP-9",
    title: "Tooltip",
    description: "Veja a tela.",
    attachments: [{ name: "tela.png", picture: { media_type: "image/png", data: PNG } }, { name: "notas.pdf" }],
  };
  const { asked } = await drive(await load("workflows/planned.ts", PLANNED), { id: "i1", title: "FIRP-9", issue: "FIRP-9" }, provider(issue, {}));
  const planner = asked.find((command) => command.kind === "agent");
  const text = prompt(planner);
  expect(text).toContain("### Attachments");
  expect(text).toContain("- tela.png");
  expect(text).toContain("- notas.pdf");
  expect(text).toContain("attached as images, in this order: tela.png");
  expect(images(planner).map((image) => image.media_type)).toEqual(["image/png"]);
});

describe("the shipped dev workflows", () => {
  test("deliver the pull request kind their package declares", async () => {
    for (const name of ["default", "pull-request", "security"]) {
      const described = await (await load(`workflows/${name}.ts`)).describe();
      const output = described.workflows[0].output;
      expect({ name, kind: output?.kind, via: output?.via }).toEqual({ name, kind: "pr", via: "code" });
      expect({ name, merged: output?.done?.merged }).toEqual({ name, merged: true });
    }
  });
});
