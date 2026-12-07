// The runs-anywhere layer: Dafthunk's own engine and steps, hosted in a browser page, Node, or a Worker.
// Everything here is new files; nothing upstream is edited, so `git merge upstream/main` has nothing of ours to collide with.
import type { Workflow, WorkflowExecution } from "@dafthunk/types";

import { BaseNodeRegistry } from "../packages/runtime/src/base-node-registry";
import type { RuntimeDependencies } from "../packages/runtime/src/base-runtime";
import type { NodeContext } from "../packages/runtime/src/node-types";
import { FetchNode } from "../packages/runtime/src/nodes/fetch/fetch-node";
import { WorkerRuntime } from "../packages/runtime/src/worker-runtime";
import { STEPS } from "steps";

export type Place = "browser" | "machine" | "cloudflare";
/** a password and the one host it may be sent to */
export type Secret = { value: string; host: string };
/** `cloud: true` is the owner saying this workflow's data may be read by Cloudflare */
export type AnyWorkflow = Workflow & { cloud?: boolean };

export interface RunnerOptions {
  place: Place;
  /** kept by whoever runs; a workflow names them as {{secret:name}} in a fetch Authorization header, so no value is in the workflow or the record */
  secrets?: Record<string, Secret>;
  /** called once with the finished run, for the host's own log */
  onRecord?: (record: WorkflowExecution) => void | Promise<void>;
}

const OPEN = "{{secret:";

function fillSecrets(headers: unknown, url: string, secrets: Record<string, Secret>) {
  if (!headers || typeof headers !== "object") return headers;
  return Object.fromEntries(
    Object.entries(headers as Record<string, unknown>).map(([key, raw]) => {
      let value = String(raw);
      for (const [name, secret] of Object.entries(secrets)) {
        const mark = `${OPEN}${name}}}`;
        if (!value.includes(mark)) continue;
        // only Authorization: fetch drops it when a redirect leaves the host, and keeps made-up headers
        if (key.toLowerCase() !== "authorization") throw new Error("a secret may only go in the Authorization header");
        const to = new URL(url);
        if (to.protocol !== "https:" || to.host !== secret.host) {
          throw new Error(`secret "${name}" may only be sent to https://${secret.host}`);
        }
        value = value.split(mark).join(secret.value);
      }
      if (value.includes(OPEN)) throw new Error(`header "${key}" names a secret this runner does not hold`);
      return [key, value];
    })
  );
}

function registry(secrets: Record<string, Secret>) {
  // the upstream fetch step, with secrets filled in only for the request itself
  class FetchWithSecrets extends FetchNode {
    public override async execute(context: NodeContext) {
      const { url, headers } = context.inputs;
      let filled: unknown;
      try {
        filled = fillSecrets(headers, url, secrets);
      } catch (error) {
        return this.createErrorResult((error as Error).message);
      }
      return super.execute({ ...context, inputs: { ...context.inputs, headers: filled } });
    }
  }
  class Registry extends BaseNodeRegistry {
    protected registerNodes() {
      for (const step of STEPS) this.registerImplementation(step);
      this.registerImplementation(FetchWithSecrets);
    }
  }
  return new Registry({}, false);
}

const none = () => {
  throw new Error("not available in this runner");
};

export function createRunner({ place, secrets = {}, onRecord }: RunnerOptions) {
  const nodeRegistry = registry(secrets);
  const deps = {
    nodeRegistry,
    credentialProvider: {
      async initialize() {},
      getOrganizationId: () => "local",
      async getSecret() { return undefined; },
      getIntegration: none,
    },
    executionStore: {
      async save(record: any) {
        const { userId, organizationId, ...run } = record;
        return run;
      },
      async get() { return undefined; },
      async getWithData() { return undefined; },
      async list() { return []; },
    },
    monitoringService: { async sendUpdate() {} },
    creditService: {
      async hasEnoughCredits() { return true; },
      async recordUsage() {},
      async settleAvailability() {},
    },
    // blobs stay in memory for the length of the run
    objectStore: memoryObjects(),
  } as unknown as RuntimeDependencies;

  /** why this place will not take the workflow, or null */
  function refusal(workflow: AnyWorkflow): string | null {
    if (place === "cloudflare" && workflow.cloud !== true) {
      return "this workflow is not marked cloud: true, so it does not run on Cloudflare";
    }
    const missing = [...new Set(workflow.nodes.map((n) => n.type).filter((t) => !nodeRegistry.getNodeTypes().some((k) => k.type === t)))];
    return missing.length ? `this runner has no step "${missing.join('", "')}"` : null;
  }

  return {
    place,
    steps: () => nodeRegistry.getNodeTypes(),
    refusal,
    async run(workflow: AnyWorkflow): Promise<WorkflowExecution> {
      const why = refusal(workflow);
      if (why) throw new Error(why);
      const record = await new WorkerRuntime({}, deps).execute({
        workflow, userId: "local", organizationId: "local",
        computeCredits: Number.MAX_SAFE_INTEGER, subscriptionStatus: "active",
      } as any);
      await onRecord?.(record);
      return record;
    },
  };
}

function memoryObjects() {
  const objects = new Map<string, { data: Uint8Array; mimeType: string }>();
  const write = async (data: Uint8Array, mimeType: string) => {
    const id = crypto.randomUUID();
    objects.set(id, { data, mimeType });
    return { id, mimeType };
  };
  return {
    writeObject: write,
    async writeObjectWithId(id: string, data: Uint8Array, mimeType: string) {
      objects.set(id, { data, mimeType });
      return { id, mimeType };
    },
    async readObject(ref: { id: string }) {
      const found = objects.get(ref.id);
      return found ? { data: found.data, metadata: undefined } : null;
    },
    async deleteObject(ref: { id: string }) { objects.delete(ref.id); },
    getPresignedUrl: none, writeAndPresign: none, presignUpload: none,
    async listObjects() { return []; },
  };
}
