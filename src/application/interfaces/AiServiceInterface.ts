import { ChatMessage } from "../../domain/chat/ChatMessage";
import { Intent } from "../../domain/chat/Intent";
import { SchemaDescription } from "./SchemaProviderInterface";

export interface GenerateSqlResult {
  sql: string;
  explanation?: string;
}

export interface AiServiceInterface {
  classifyIntent(message: string, history: ChatMessage[]): Promise<Intent>;

  generateSql(message: string, history: ChatMessage[], schema: SchemaDescription): Promise<GenerateSqlResult>;

  formatAnswer(
    message: string,
    results: Record<string, unknown>[] | null,
    error: string | null,
    history: ChatMessage[],
  ): Promise<string>;

  streamAnswer(
    message: string,
    results: Record<string, unknown>[] | null,
    error: string | null,
    history: ChatMessage[],
  ): Promise<AsyncIterable<string>>;
}
