// Abstracción del modelo de lenguaje (OpenAI o compatible vía OPENAI_BASE_URL; reemplazable). El resto del bot no conoce el SDK.

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };

export interface ToolCall {
  id: string;
  name: string;
  /** JSON tal como lo generó el modelo (se valida antes de usarlo). */
  arguments: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface CompletionResult {
  text: string | null;
  toolCalls: ToolCall[];
  usage: { inputTokens: number; outputTokens: number };
}

export interface AiModel {
  readonly name: string;
  complete(request: { messages: ChatMessage[]; tools: ToolDefinition[]; signal: AbortSignal }): Promise<CompletionResult>;
  /** Pasa un audio a texto (español). */
  transcribe(request: { audio: Buffer; mimetype: string; signal: AbortSignal }): Promise<string>;
}
