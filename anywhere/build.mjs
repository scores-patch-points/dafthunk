// node anywhere/build.mjs  ->  dist/{browser,runner,cli,worker}.mjs
// The step list is the folders below. Left out of them: steps that need Cloudflare's code sandbox or its hosted forms.
import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const runtime = path.join(here, "../packages/runtime/src");
const pnpm = path.join(here, "../node_modules/.pnpm");
const version = existsSync(pnpm) && readdirSync(pnpm).find((d) => d.startsWith("esbuild@"));
if (!version) throw new Error("install first: corepack pnpm install --filter '@dafthunk/runtime...' --frozen-lockfile");
const esbuild = createRequire(import.meta.url)(path.join(pnpm, version, "node_modules/esbuild"));

const FOLDERS = ["math", "logic", "json", "text", "date", "csv", "array", "random"];
const SINGLE = ["input/number", "input/text", "input/json", "input/boolean", "input/date", "output/number", "output/text", "output/json", "output/boolean", "output/date", "output/any"];
const OUT = ["form", "javascript", "twilio", "calculator"];
const files = [
  ...FOLDERS.flatMap((d) => readdirSync(path.join(runtime, "nodes", d))
    .filter((f) => f.endsWith("-node.ts") && !OUT.some((w) => f.includes(w)))
    .map((f) => path.join(runtime, "nodes", d, f))),
  ...SINGLE.map((s) => path.join(runtime, "nodes", `${s}-${s.split("/")[0]}-node.ts`)),
];

const steps = {
  name: "steps",
  setup(build) {
    build.onResolve({ filter: /^steps$/ }, () => ({ path: "steps", namespace: "steps" })); // regex-ok: a module name
    build.onLoad({ filter: /.*/, namespace: "steps" }, () => ({ // regex-ok: a path
      resolveDir: runtime,
      contents: `${files.map((f, i) => `import * as m${i} from ${JSON.stringify(f)};`).join("\n")}
export const STEPS = [${files.map((_, i) => `m${i}`).join(",")}].flatMap((m) => Object.values(m)).filter((v) => typeof v === "function" && v.nodeType);`,
    }));
  },
};

const stub = (name) => path.join(runtime, "__test-stubs__", name);
for (const [entry, out, platform] of [["runner", "browser", "browser"], ["runner", "runner", "node"], ["cli", "cli", "node"], ["worker", "worker", "browser"]]) {
  await esbuild.build({
    entryPoints: [path.join(here, `${entry}.ts`)],
    outfile: path.join(here, "dist", `${out}.mjs`),
    bundle: true, format: "esm", platform, plugins: [steps], logLevel: "warning",
    alias: { "cloudflare:workflows": stub("cloudflare-workflows.ts"), "@cloudflare/sandbox": stub("cloudflare-sandbox.ts") },
  });
}
console.log(`built from ${files.length} step files`);
