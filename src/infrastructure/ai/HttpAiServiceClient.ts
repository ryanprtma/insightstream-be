import { AiServiceInterface, GenerateSqlResult } from "../../application/interfaces/AiServiceInterface";
import { SchemaDescription } from "../../application/interfaces/SchemaProviderInterface";
import { ChatMessage } from "../../domain/chat/ChatMessage";
import { Intent } from "../../domain/chat/Intent";
import { AiServiceResponseError, AiServiceUnavailableError } from "../../application/errors";

const REQUEST_TIMEOUT_MS = 15_000;

export class HttpAiServiceClient implements AiServiceInterface {
  constructor(private readonly baseUrl: string) {}

  async classifyIntent(message: string, history: ChatMessage[]): Promise<Intent> {
    const data = await this.post<{ intent: Intent }>("/classify-intent", { message, history });
    if (data.intent !== "data_query" && data.intent !== "general" && data.intent !== "clarification") {
      throw new AiServiceResponseError(`Unexpected intent value: ${String(data.intent)}`);
    }
    return data.intent;
  }

  async generateSql(message: string, history: ChatMessage[], schema: SchemaDescription): Promise<GenerateSqlResult> {
    const data = await this.post<GenerateSqlResult>("/generate-sql", { message, history, schema });
    if (typeof data.sql !== "string") {
      throw new AiServiceResponseError("AI service did not return a SQL string");
    }
    return data;
  }

  async formatAnswer(
    message: string,
    results: Record<string, unknown>[] | null,
    error: string | null,
    history: ChatMessage[],
  ): Promise<string> {
    const data = await this.post<{ answer: string }>("/format-answer", { message, results, error, history });
    if (typeof data.answer !== "string") {
      throw new AiServiceResponseError("AI service did not return an answer string");
    }
    return data.answer;
  }

  async streamAnswer(
    message: string,
    results: Record<string, unknown>[] | null,
    error: string | null,
    history: ChatMessage[],
  ): Promise<AsyncIterable<string>> {
    const response = await this.postRaw("/format-answer-stream", { message, results, error, history });
    if (!response.body) {
      throw new AiServiceResponseError("AI service returned an empty stream body");
    }

    const body = response.body;
    return (async function* () {
      const reader = body.getReader();
      const decoder = new TextDecoder();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          const text = decoder.decode(value, { stream: true });
          if (text.length > 0) {
            yield text;
          }
        }
      } finally {
        reader.releaseLock();
      }
    })();
  }

  private async postRaw(path: string, body: unknown): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      throw new AiServiceUnavailableError(err);
    } finally {
      // timeout covers connection + first byte only, not the whole stream
      clearTimeout(timeout);
    }

    if (!response.ok) {
      throw new AiServiceResponseError(`AI service returned ${response.status} for ${path}`);
    }

    return response;
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    const response = await this.postRaw(path, body);
    return (await response.json()) as T;
  }
}
