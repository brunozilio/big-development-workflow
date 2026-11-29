import { readdirSync } from "node:fs";

const big = Bun.argv[2] ?? "big";
const root = new URL("../", import.meta.url).pathname;
const names = readdirSync(new URL("./fixtures/", import.meta.url))
  .filter((file) => file.endsWith(".json"))
  .map((file) => file.replace(/\.json$/, ""));

function stateOf(said: string): string {
  try {
    return JSON.parse(said.slice(said.lastIndexOf("\n{") + 1)).state ?? "unknown";
  } catch {
    return "error";
  }
}

let failed = 0;
for (const name of names) {
  const file = name.split(".")[0];
  const run = Bun.spawnSync([big, "workflow", "run", file, "--fixtures", `test/fixtures/${name}.json`], { cwd: root, stdout: "pipe", stderr: "pipe" });
  const said = `${run.stdout.toString()}${run.stderr.toString()}`.trim();
  const state = stateOf(said);
  console.log(`${run.exitCode === 0 ? "ok" : "FAIL"} ${name}: ${state}`);
  if (run.exitCode !== 0) {
    failed += 1;
    console.log(said.split("\n").slice(-5).join("\n"));
  }
}
process.exit(failed === 0 ? 0 : 1);
