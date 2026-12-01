import OpenAI, { toFile } from "openai";
import type { AiConfig } from "../config.js";
import type { AiModel, ChatMessage, CompletionResult, ToolDefinition } from "./model.js";

/** Tope de tokens de salida por llamada (incluye el razonamiento en modelos que razonan). */
const MAX_COMPLETION_TOKENS = 2500;

/**
 * Implementación con la API de OpenAI (Chat Completions + herramientas) o un proveedor compatible (OPENAI_BASE_URL).
 * Con OpenAI: `store: false` (no guarda la conversación) y `max_completion_tokens`. Los compatibles no siempre aceptan
 * esos campos: se usa `max_tokens`, que entienden todos.
 */
export class OpenAiModel implements AiModel {
  private readonly client: OpenAI;
  readonly name: string;

  constructor(private readonly config: AiConfig) {
    this.client = new OpenAI({ apiKey: config.apiKey, baseURL: config.baseUrl || undefined, maxRetries: 1, timeout: config.timeoutMs });
    this.name = config.model;
  }

  async complete({ messages, tools, signal }: { messages: ChatMessage[]; tools: ToolDefinition[]; signal: AbortSignal }): Promise<CompletionResult> {
    const response = await this.client.chat.completions.create(
      {
        model: this.config.model,
        ...(this.config.baseUrl ? { max_tokens: MAX_COMPLETION_TOKENS } : { store: false, max_completion_tokens: MAX_COMPLETION_TOKENS }),
        ...(this.config.reasoningEffort ? { reasoning_effort: this.config.reasoningEffort as OpenAI.ReasoningEffort } : {}),
        tools: tools.map((tool) => ({ type: "function" as const, function: { name: tool.name, description: tool.description, parameters: tool.parameters } })),
        messages: messages.map((message): OpenAI.Chat.ChatCompletionMessageParam => {
          if (message.role === "tool") return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
          if (message.role === "assistant") {
            return {
              role: "assistant",
              content: message.content,
              ...(message.toolCalls?.length
                ? { tool_calls: message.toolCalls.map((call) => ({ id: call.id, type: "function" as const, function: { name: call.name, arguments: call.arguments } })) }
                : {}),
            };
          }
          return { role: message.role, content: message.content };
        }),
      },
      { signal },
    );
    const choice = response.choices[0]?.message;
    return {
      text: choice?.content?.trim() || null,
      toolCalls: (choice?.tool_calls ?? [])
        .filter((call) => call.type === "function")
        .map((call) => ({ id: call.id, name: call.function.name, arguments: call.function.arguments })),
      usage: { inputTokens: response.usage?.prompt_tokens ?? 0, outputTokens: response.usage?.completion_tokens ?? 0 },
    };
  }

  async transcribe({ audio, mimetype, signal }: { audio: Buffer; mimetype: string; signal: AbortSignal }): Promise<string> {
    const extension = mimetype.includes("mpeg") ? "mp3" : mimetype.includes("mp4") ? "m4a" : "ogg";
    const file = await toFile(audio, `audio.${extension}`, { type: mimetype.split(";")[0] || "audio/ogg" });
    const result = await this.client.audio.transcriptions.create({ file, model: this.config.transcribeModel, language: "es" }, { signal });
    return result.text.trim();
  }
}
