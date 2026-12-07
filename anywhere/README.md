# anywhere: Dafthunk's engine in a browser, on a machine, headless, or in a Worker

Everything of ours is in this folder. No upstream file is edited, so updates come in with `git fetch upstream && git merge upstream/main`.

```
corepack pnpm install --filter '@dafthunk/runtime...' --frozen-lockfile --ignore-scripts
node anywhere/build.mjs
node --test anywhere/test/runner.test.mjs
node anywhere/dist/cli.mjs workflow.json [secrets.json]
```

| place | file | |
|---|---|---|
| browser page | `dist/browser.mjs`, `createRunner({ place: "browser" })` | runs while the page is open; many sites refuse calls from a page (CORS) |
| your machine, headless | `dist/cli.mjs` or `dist/runner.mjs` | |
| Cloudflare | `dist/worker.mjs`, `wrangler.jsonc` | needs the `RUN_TOKEN` secret; takes only workflows marked `"cloud": true` |

Cloudflare can read anything its code processes, so `cloud: true` is the owner's statement that this workflow's data may be seen there.

**Secrets** stay with the runner: `{ "name": { "value": "...", "host": "api.example.com" } }`. A workflow writes `{{secret:name}}` in a fetch `Authorization` header; it is filled in only for an https request to that host, and is not in the run record. The Worker holds none.

**Steps:** math, logic, text, JSON, dates, CSV, arrays, random, fetch, simple inputs and outputs (list in `build.mjs`). A runner refuses a workflow that names a step it lacks.

**Not here yet:** timers and webhooks, resuming a run that stopped halfway, Dafthunk's AI, integration, database and sandbox steps, and the Foldbase connection (`onRecord` is where its log goes).
