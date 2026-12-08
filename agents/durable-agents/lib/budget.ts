// Hard budgets. The database is the source of truth, so spend survives crashes and restarts:
// a resumed run continues with what it already spent, and the daily total covers every worker.
import { PRICES, budgetConfig } from "./config.ts";
import type { Queryable } from "./db/pool.ts";
import { BudgetExceededError } from "./errors.ts";

export function costOf(model: string, inputTokens: number, outputTokens: number): number {
  const price = PRICES[model];
  if (!price) throw new Error(`no price configured for model ${model}; add it to PRICES in lib/config.ts`);
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

export interface Spend {
  usd: number;
  calls: number;
  budgetUsd: number;
  budgetCalls: number;
  dailyUsd: number;
}

const usd = (n: number, digits = 4) => "$" + n.toFixed(digits);

export class RunBudget {
  constructor(
    private db: Queryable,
    private runId: string,
  ) {}

  async spend(): Promise<Spend> {
    const { rows } = await this.db.query(
      `SELECT r.cost_usd::float AS usd, r.model_calls AS calls, r.budget_usd::float AS budget_usd, r.budget_calls,
              COALESCE((SELECT s.usd::float FROM spend_daily s WHERE s.day = (now() AT TIME ZONE 'utc')::date), 0) AS daily
         FROM runs r WHERE r.id = $1`,
      [this.runId],
    );
    const r = rows[0];
    return { usd: r.usd, calls: r.calls, budgetUsd: r.budget_usd, budgetCalls: r.budget_calls, dailyUsd: r.daily };
  }

  // #region budget-check
  /** Throws before a call that the budget no longer allows. */
  async check(): Promise<void> {
    const s = await this.spend();
    if (s.usd >= s.budgetUsd) throw new BudgetExceededError(`run budget reached: ${usd(s.usd)} of ${usd(s.budgetUsd, 2)}`);
    if (s.calls >= s.budgetCalls) throw new BudgetExceededError(`run budget reached: ${s.calls} of ${s.budgetCalls} model calls`);
    const daily = budgetConfig().dailyUsd;
    if (s.dailyUsd >= daily) throw new BudgetExceededError(`daily budget reached: ${usd(s.dailyUsd)} of ${usd(daily, 2)}`);
  }
  // #endregion

  async record(model: string, inputTokens: number, outputTokens: number): Promise<number> {
    const cost = costOf(model, inputTokens, outputTokens);
    await this.db.query(
      "UPDATE runs SET cost_usd = cost_usd + $2, input_tokens = input_tokens + $3, output_tokens = output_tokens + $4, model_calls = model_calls + 1 WHERE id = $1",
      [this.runId, cost, inputTokens, outputTokens],
    );
    await this.db.query(
      `INSERT INTO spend_daily (day, usd, calls) VALUES ((now() AT TIME ZONE 'utc')::date, $1, 1)
       ON CONFLICT (day) DO UPDATE SET usd = spend_daily.usd + EXCLUDED.usd, calls = spend_daily.calls + 1`,
      [cost],
    );
    return cost;
  }
}
