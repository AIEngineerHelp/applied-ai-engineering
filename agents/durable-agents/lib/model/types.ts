export type ModelTask = "triage" | "email";

export interface GenerateRequest {
  task: ModelTask;
  model: string;
  system: string;
  prompt: string;
  /** JSON schema the reply must follow. */
  schema: Record<string, unknown>;
}

export interface GenerateResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

/** One model call. Implementations: the scripted model (offline) and Gemini (live). */
export type GenerateFn = (request: GenerateRequest, signal: AbortSignal) => Promise<GenerateResponse>;
