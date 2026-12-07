// Cloudflare: POST a workflow with `Authorization: Bearer <RUN_TOKEN>`. Without the token set, nothing runs.
import { createRunner } from "./runner";

export default {
  async fetch(request: Request, env: { RUN_TOKEN?: string }) {
    if (!env.RUN_TOKEN || request.headers.get("authorization") !== `Bearer ${env.RUN_TOKEN}`) {
      return new Response("not allowed", { status: 401 });
    }
    if (request.method !== "POST") return new Response("POST a workflow", { status: 405 });
    try {
      const runner = createRunner({ place: "cloudflare" });
      return Response.json(await runner.run(await request.json()));
    } catch (error) {
      return Response.json({ error: (error as Error).message }, { status: 400 });
    }
  },
};
