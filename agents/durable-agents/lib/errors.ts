// Errors that end a run attempt in a specific, deliberate way (see lib/worker.ts).

/** A hard budget was reached. The run stops cleanly and the ticket goes to a person. */
export class BudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetExceededError";
  }
}

/** An operator engaged the kill switch. Side effects are refused; the run is parked, not failed. */
export class KillSwitchEngagedError extends Error {
  constructor() {
    super("kill switch engaged: side effects are paused");
    this.name = "KillSwitchEngagedError";
  }
}

/** The model's reply did not match the schema. */
export class ModelOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelOutputError";
  }
}
