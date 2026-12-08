// Executes one claimed run: start it, resume it from its checkpoint, or resume it past an approval.
import { Command } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import { budgetConfig } from "../config.ts";
import { recordEvent } from "../events.ts";
import { approvalDecision } from "../operations.ts";
import { buildGraph, type AgentStateType, type ApprovalRequest, type RunContext } from "./graph.ts";

export type RunResult =
  | { kind: "done"; state: AgentStateType }
  | { kind: "interrupted"; request: ApprovalRequest }
  | { kind: "waiting" };

export async function executeRun(ctx: RunContext, threadId: string, checkpointer: BaseCheckpointSaver): Promise<RunResult> {
  const graph = buildGraph(ctx, checkpointer);
  const thread = { configurable: { thread_id: threadId } };
  // #region checkpoint-durability
  // "sync": wait for each step's checkpoint before starting the next. With "async" (the default)
  // the latest checkpoint can be lost if the process dies. Either way a resumed run may repeat the
  // step that was in flight, which is why every side effect carries an idempotency key.
  const options = { ...thread, durability: "sync" as const, recursionLimit: budgetConfig().maxGraphSteps, signal: ctx.signal, streamMode: "updates" as const };
  // #endregion

  // #region checkpoint-resume
  let input: { ticketId: string } | Command | null;
  const saved = await checkpointer.getTuple(thread);
  if (!saved) {
    input = { ticketId: ctx.ticket.id };
  } else {
    const snapshot = await graph.getState(thread);
    const waiting = snapshot.tasks.some((t) => t.interrupts.length > 0);
    if (waiting) {
      const decision = await approvalDecision(ctx.db, ctx.runId);
      if (!decision) return { kind: "waiting" };
      input = new Command({ resume: decision });
    } else if (snapshot.next.length === 0) {
      // Finished before the worker could record it (it died between the last checkpoint and the update).
      return { kind: "done", state: snapshot.values as AgentStateType };
    } else {
      input = null;
    }
  // #endregion
    await recordEvent(ctx.db, ctx.runId, "checkpoint", {
      worker: ctx.worker,
      attempt: ctx.attempt,
      data: { resumingFrom: snapshot.config.configurable?.checkpoint_id, next: snapshot.next, resume: input instanceof Command ? "approval decision" : "after the last finished step" },
    });
  }

  const stream = await graph.stream(input as Parameters<typeof graph.stream>[0], options);
  for await (const chunk of stream) {
    for (const node of Object.keys(chunk)) {
      if (node.startsWith("__")) continue;
      const snapshot = await graph.getState(thread);
      await recordEvent(ctx.db, ctx.runId, "checkpoint", { step: node, worker: ctx.worker, attempt: ctx.attempt, data: { checkpointId: snapshot.config.configurable?.checkpoint_id } });
    }
  }

  const snapshot = await graph.getState(thread);
  const pending = snapshot.tasks.flatMap((t) => t.interrupts);
  if (pending.length) return { kind: "interrupted", request: pending[0].value as ApprovalRequest };
  return { kind: "done", state: snapshot.values as AgentStateType };
}
