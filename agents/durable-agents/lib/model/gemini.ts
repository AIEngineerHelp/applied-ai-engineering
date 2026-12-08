// The live model: Gemini through @google/genai. Opt-in (MODEL_MODE=gemini and GEMINI_API_KEY).
// Timeouts, retries and budgets are applied by ModelClient around this function, not here.
// Not yet run against the real API in this example; it is unit-tested with a fake client.
import type { GenerateFn } from "./types.ts";

/** The subset of GoogleGenAI used, so tests can pass a fake. */
export interface GenAiLike {
  models: {
    generateContent(params: {
      model: string;
      contents: string;
      config: { systemInstruction: string; abortSignal: AbortSignal; responseMimeType: string; responseJsonSchema: unknown; temperature: number };
    }): Promise<{ text?: string; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } }>;
  };
}

export function geminiGenerate(client: GenAiLike): GenerateFn {
  return async (request, signal) => {
    const response = await client.models.generateContent({
      model: request.model,
      contents: request.prompt,
      config: {
        systemInstruction: request.system,
        abortSignal: signal,
        responseMimeType: "application/json",
        responseJsonSchema: request.schema,
        temperature: 0,
      },
    });
    const usage = response.usageMetadata ?? {};
    return {
      text: response.text ?? "",
      inputTokens: usage.promptTokenCount ?? 0,
      // Thinking tokens are billed as output tokens.
      outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
    };
  };
}

export async function geminiFromEnv(): Promise<GenerateFn> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("MODEL_MODE=gemini needs GEMINI_API_KEY (see .env.example)");
  const { GoogleGenAI } = await import("@google/genai");
  return geminiGenerate(new GoogleGenAI({ apiKey }) as unknown as GenAiLike);
}
