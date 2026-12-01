// Modelo simulado para tests: respuestas guionadas, sin red ni costo.
import type { AiModel, ChatMessage, CompletionResult, ToolDefinition } from "./model.js";

export type FakeStep = CompletionResult | Error | ((messages: ChatMessage[]) => CompletionResult);

export class FakeAiModel implements AiModel {
  readonly name = "modelo-de-prueba";
  readonly steps: FakeStep[] = [];
  readonly requests: { messages: ChatMessage[]; tools: ToolDefinition[] }[] = [];
  transcription: string | Error = "quiero una muzza grande";
  transcriptions = 0;
  /** Demora simulada (para probar el timeout). */
  delayMs = 0;

  static text(text: string, usage = { inputTokens: 1000, outputTokens: 100 }): CompletionResult {
    return { text, toolCalls: [], usage };
  }

  static tool(name: string, args: unknown, id = `call_${name}`): CompletionResult {
    return { text: null, toolCalls: [{ id, name, arguments: JSON.stringify(args) }], usage: { inputTokens: 1000, outputTokens: 50 } };
  }

  async complete({ messages, tools, signal }: { messages: ChatMessage[]; tools: ToolDefinition[]; signal: AbortSignal }): Promise<CompletionResult> {
    this.requests.push({ messages: structuredClone(messages), tools });
    if (this.delayMs) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, this.delayMs);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new Error("aborted"));
        });
      });
    }
    const step = this.steps.shift();
    if (!step) return FakeAiModel.text("Disculpá, no entendí.");
    if (step instanceof Error) throw step;
    return typeof step === "function" ? step(messages) : step;
  }

  async transcribe(): Promise<string> {
    this.transcriptions += 1;
    if (this.transcription instanceof Error) throw this.transcription;
    return this.transcription;
  }
}
