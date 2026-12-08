// Every model call goes through here: budget check first, then the call policy (timeout, bounded
// retries on 429/5xx, no retry of a timed-out call), then cost accounting and schema validation.
import { z } from "zod";
import { callConfig, modelConfig } from "../config.ts";
import type { RunBudget } from "../budget.ts";
import { ModelOutputError } from "../errors.ts";
import { callWithPolicy, type AttemptEvent } from "../retry.ts";
import type { GenerateFn, ModelTask } from "./types.ts";

export type ModelAttemptEvent = AttemptEvent & { usd?: number; inputTokens?: number; outputTokens?: number };

export class ModelClient {
  constructor(
    private generate: GenerateFn,
    private budget: RunBudget,
    private onAttempt: (event: ModelAttemptEvent) => Promise<void> = async () => {},
    private signal?: AbortSignal,
  ) {}

  async json<S extends z.ZodType>(task: ModelTask, system: string, prompt: string, schema: S): Promise<z.infer<S>> {
    await this.budget.check();
    const config = modelConfig();
    const model = config.mode === "scripted" ? "scripted" : task === "triage" ? config.triageModel : config.writerModel;
    const calls = callConfig();
    let usage: { usd: number; inputTokens: number; outputTokens: number } | undefined;
    const response = await callWithPolicy(
      `model:${task}`,
      async (signal) => {
        const r = await this.generate({ task, model, system, prompt, schema: z.toJSONSchema(schema) as Record<string, unknown> }, signal);
        usage = { usd: await this.budget.record(model, r.inputTokens, r.outputTokens), inputTokens: r.inputTokens, outputTokens: r.outputTokens };
        return r;
      },
      // #region model-timeout
      {
        timeoutMs: calls.timeouts.model,
        // A timed-out model call is not retried here: it was slow, not refused, and a retry pays again.
        idempotent: false,
        maxAttempts: calls.maxAttempts,
        baseBackoffMs: calls.baseBackoffMs,
        maxBackoffMs: calls.maxBackoffMs,
      // #endregion
        signal: this.signal,
        onAttempt: (e) => this.onAttempt({ ...e, ...(e.ok ? usage : {}) }),
      },
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(stripFence(response.text));
    } catch {
      throw new ModelOutputError(`the model's ${task} reply was not valid JSON`);
    }
    const result = schema.safeParse(parsed);
    if (!result.success) throw new ModelOutputError(`the model's ${task} reply did not match the schema: ${result.error.issues[0]?.message}`);
    return result.data;
  }
}

export function stripFence(text: string): string {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(text.trim());
  return fenced ? fenced[1] : text.trim();
}
