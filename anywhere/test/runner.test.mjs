// node anywhere/build.mjs && node --test anywhere/test/runner.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createRunner } from "../dist/runner.mjs";

console.log = () => {};
const num = (name, value) => ({ name, type: "number", ...(value === undefined ? {} : { value }) });
const step = (id, type, inputs, outputs) => ({ id, name: id, type, position: { x: 0, y: 0 }, inputs, outputs });
const add = (id, a, b) => step(id, "addition", [num("a", a), num("b", b)], [num("result")]);
const wire = (source, target) => ({ source, sourceOutput: "result", target, targetInput: "a" });
const flow = (nodes, edges = [], more = {}) => ({ id: "wf", name: "wf", trigger: "manual", nodes, edges, ...more });
const two = flow([add("first", 2, 3), add("second", undefined, 10)], [wire("first", "second")]);
const of = (record, id) => record.nodeExecutions.find((n) => n.nodeId === id);

const fetchStep = (url, headers) => step("get", "fetch",
  [{ name: "url", type: "string", value: url }, { name: "headers", type: "json", value: headers }],
  [num("status"), { name: "body", type: "blob" }]);

async function withFetch(fn) {
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (url, options) => { sent.push({ url: String(url), headers: options.headers }); return new Response("ok", { headers: { "content-type": "text/plain" } }); };
  try { return await fn(sent); } finally { globalThis.fetch = real; }
}

test("two steps run, and the host is told once", async () => {
  const told = [];
  const record = await createRunner({ place: "machine", onRecord: (r) => told.push(r) }).run(two);
  assert.equal(record.status, "completed");
  assert.equal(of(record, "second").outputs.result, 15);
  assert.equal(told.length, 1);
});

test("a step after a failed one is skipped", async () => {
  const bad = flow([step("first", "division", [num("a", 1), num("b", 0)], [num("result")]), add("second", undefined, 1)], [wire("first", "second")]);
  const record = await createRunner({ place: "machine" }).run(bad);
  assert.equal(record.status, "error");
  assert.equal(of(record, "first").status, "error");
  assert.equal(of(record, "second").status, "skipped");
});

test("Cloudflare takes only what is marked for it", async () => {
  const cloud = createRunner({ place: "cloudflare" });
  await assert.rejects(cloud.run(two), { message: /not marked cloud/ });
  assert.equal((await cloud.run({ ...two, cloud: true })).status, "completed");
});

test("a runner refuses a step it does not have, before running anything", async () => {
  await assert.rejects(createRunner({ place: "browser" }).run(flow([step("x", "sandbox-shell", [], [])])), { message: /no step "sandbox-shell"/ });
});

test("a secret reaches its own host and is not in the record", async () => {
  await withFetch(async (sent) => {
    const runner = createRunner({ place: "machine", secrets: { key: { value: "s3cret-value", host: "api.example.com" } } });
    const record = await runner.run(flow([fetchStep("https://api.example.com/x", { authorization: "Bearer {{secret:key}}" })]));
    assert.equal(record.status, "completed");
    assert.equal(sent[0].headers.authorization, "Bearer s3cret-value");
    assert.ok(!JSON.stringify(record).includes("s3cret-value"));
  });
});

test("a secret is not sent anywhere else, or over plain http", async () => {
  await withFetch(async (sent) => {
    const runner = createRunner({ place: "machine", secrets: { key: { value: "s3cret-value", host: "api.example.com" } } });
    for (const url of ["https://elsewhere.example.com/x", "http://api.example.com/x"]) {
      const record = await runner.run(flow([fetchStep(url, { authorization: "{{secret:key}}" })]));
      assert.equal(record.status, "error");
    }
    const unknown = await runner.run(flow([fetchStep("https://api.example.com/x", { a: "{{secret:other}}" })]));
    assert.equal(unknown.status, "error");
    const other = await runner.run(flow([fetchStep("https://api.example.com/x", { "x-api-key": "{{secret:key}}" })]));
    assert.equal(other.status, "error");
    assert.equal(sent.length, 0);
  });
});

test("headless: the command line runs a file", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "anywhere-"));
  try {
    const file = path.join(dir, "two.json");
    writeFileSync(file, JSON.stringify(two));
    const run = spawnSync(process.execPath, [fileURLToPath(new URL("../dist/cli.mjs", import.meta.url)), file], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(JSON.parse(run.stdout).status, "completed");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
