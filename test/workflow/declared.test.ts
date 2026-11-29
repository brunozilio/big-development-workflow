import { describe, expect, test } from "bun:test";

import { Fake, item } from "./fake.ts";
import { type Json, drive, load } from "./harness.ts";

const WORKFLOWS = ["default", "pull-request", "security"];

const RENAMED = `
import { workflow, step } from "sdk";
import { ticket } from "../packages/dev/steps/index.js";
import { issueOf } from "../packages/dev/steps/context.js";
const read = step({ name: "read", async run(ctx, opts) { return ctx.pass({ seen: issueOf(ctx, opts) }); } });
export default workflow({ name: "renomeado", steps: [ticket({ id: "chamado" }), read()] });
`;

describe("what the workflows declare", () => {
  test("the delivery workflow, not the others, declares itself the default", async () => {
    const declared: Json = {};
    for (const name of WORKFLOWS) {
      const described = await (await load(`workflows/${name}.ts`)).describe();
      declared[name] = described.workflows.find((shape: Json) => shape.default === true) !== undefined;
    }
    expect(declared).toEqual({ default: true, "pull-request": false, security: false });
  });

  test("the package workflow, not the others, groups items with the commands it describes", async () => {
    const declared: Json = {};
    for (const name of [...WORKFLOWS, "package"]) {
      const described = await (await load(`workflows/${name}.ts`)).describe();
      declared[name] = described.workflows.find((shape: Json) => shape.groups)?.groups ?? null;
    }
    expect(declared).toEqual({ default: null, "pull-request": null, security: null, package: { link: "link", unlink: "unlink" } });
  });

  test("the ticket step provides the item's issue under any id", async () => {
    const fake = new Fake();
    const { result } = await drive(await load("workflows/renomeado.ts", RENAMED), item(null), (command) => {
      if (command.kind === "call" && command.args.action === "projects") return [{ id: "1", key: "OPS", name: "Operações" }];
      return fake.reply(command);
    });
    expect(result.state).toBe("completed");
    expect(result.result.data?.seen ?? result.result.seen).toBe("T-9");
  });
});
