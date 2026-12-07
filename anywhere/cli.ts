// headless: node anywhere/dist/cli.mjs workflow.json [secrets.json]   prints the finished run as JSON
import { readFileSync } from "node:fs";
import { createRunner } from "./runner";

const [file, secretsFile] = process.argv.slice(2);
if (!file) {
  console.error("usage: node anywhere/dist/cli.mjs workflow.json [secrets.json]");
  process.exit(2);
}
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
console.log = console.error; // the engine logs; stdout carries only the record
try {
  const runner = createRunner({ place: "machine", secrets: secretsFile ? read(secretsFile) : {} });
  const record = await runner.run(read(file));
  process.stdout.write(`${JSON.stringify(record)}\n`);
  process.exitCode = record.status === "completed" ? 0 : 1;
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
