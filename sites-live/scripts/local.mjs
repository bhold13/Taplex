import { spawn } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
process.env.WRANGLER_LOG_PATH ??= path.join(root, ".wrangler/wrangler.log");
const [command, ...args] = process.argv.slice(2);

async function run(tool, toolArgs) {
  const child = spawn(process.execPath, [tool, ...toolArgs], {
    cwd: root, env: process.env, stdio: "inherit",
  });
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve(signal ? 1 : code ?? 1));
  });
  if (code !== 0) process.exit(code);
}

async function validate() {
  const manifest = JSON.parse(await readFile("dist/.openai/hosting.json", "utf8"));
  const source = JSON.parse(await readFile(".openai/hosting.json", "utf8"));
  if (manifest.project_id !== source.project_id) throw new Error("Built Site identity does not match source.");
  const worker = await import(pathToFileURL(path.join(root, "dist/server/index.js")).href);
  if (typeof worker.default?.fetch !== "function") throw new Error("Missing Worker default.fetch export.");
  console.log("Validated Worker artifact and Site identity.");
}

switch (command) {
  case "dev":
    await run("node_modules/vite/bin/vite.js", ["--host", "127.0.0.1", ...args]);
    break;
  case "build":
    await run("node_modules/vinext/dist/cli.js", ["build", ...args]);
    await validate();
    break;
  case "test": {
    const tests = (await readdir("tests")).filter((name) => name.endsWith(".test.mjs")).sort();
    await run("--test", [...tests.map((name) => `tests/${name}`), ...args]);
    break;
  }
  case "lint":
    await run("node_modules/eslint/bin/eslint.js", [".", "--ignore-pattern", "dist", "--ignore-pattern", ".next", ...args]);
    break;
  case "validate":
    await validate();
    break;
  default:
    throw new Error("Use dev, build, test, lint, or validate.");
}
