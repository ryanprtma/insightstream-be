import { AiServiceInterface } from "../interfaces/AiServiceInterface";
import { QueryExecutorInterface } from "../interfaces/QueryExecutorInterface";
import { SchemaProviderInterface } from "../interfaces/SchemaProviderInterface";
import { SessionStoreInterface } from "../interfaces/SessionStoreInterface";
import { SqlGuardrailValidator } from "../../infrastructure/security/SqlGuardrailValidator";
import { ChatMessage } from "../../domain/chat/ChatMessage";
import { Intent } from "../../domain/chat/Intent";

export interface ChatResult {
  intent: Intent;
  answer: string;
  data?: Record<string, unknown>[];
  sql?: string;
}

export interface ChatStreamResult {
  intent: Intent;
  data?: Record<string, unknown>[];
  sql?: string;
  answerStream: AsyncIterable<string>;
}

interface DataQueryOutcome {
  rows: Record<string, unknown>[] | null;
  errorReason: string | null;
  safeSql?: string;
}

const SUMMARY_LABEL_KEYS = ["name", "title"];
const MAX_SUMMARY_ITEMS = 5;

export class HandleChatMessageUseCase {
  constructor(
    private readonly aiService: AiServiceInterface,
    private readonly guardrail: SqlGuardrailValidator,
    private readonly queryExecutor: QueryExecutorInterface,
    private readonly schemaProvider: SchemaProviderInterface,
    private readonly sessionStore: SessionStoreInterface,
  ) {}

  async execute(sessionId: string, message: string): Promise<ChatResult> {
    const history = this.sessionStore.getHistory(sessionId);
    const intent = await this.aiService.classifyIntent(message, history);

    let result: ChatResult;
    if (intent === "data_query") {
      const outcome = await this.runDataQuery(message, history);
      const answer = await this.aiService.formatAnswer(message, outcome.rows, outcome.errorReason, history);
      result = outcome.errorReason
        ? { intent, answer }
        : { intent, answer, data: outcome.rows ?? undefined, sql: outcome.safeSql };
    } else {
      const answer = await this.aiService.formatAnswer(message, null, null, history);
      result = { intent, answer };
    }

    this.appendTurn(sessionId, message, result);
    return result;
  }

  async executeStream(sessionId: string, message: string): Promise<ChatStreamResult> {
    const history = this.sessionStore.getHistory(sessionId);
    const intent = await this.aiService.classifyIntent(message, history);

    let outcome: DataQueryOutcome;
    if (intent === "data_query") {
      outcome = await this.runDataQuery(message, history);
    } else {
      outcome = { rows: null, errorReason: null };
    }

    const chunks = await this.aiService.streamAnswer(message, outcome.rows, outcome.errorReason, history);

    const data = !outcome.errorReason && outcome.rows ? outcome.rows : undefined;
    const sql = !outcome.errorReason ? outcome.safeSql : undefined;

    // history is appended only after the stream has been fully consumed
    const appendTurn = this.appendTurn.bind(this);
    const answerStream = (async function* () {
      let fullAnswer = "";
      for await (const chunk of chunks) {
        fullAnswer += chunk;
        yield chunk;
      }
      appendTurn(sessionId, message, { intent, answer: fullAnswer, data, sql });
    })();

    return { intent, data, sql, answerStream };
  }

  private async runDataQuery(message: string, history: ChatMessage[]): Promise<DataQueryOutcome> {
    const schema = this.schemaProvider.getSchemaDescription();
    const { sql } = await this.aiService.generateSql(message, history, schema);
    const validation = this.guardrail.validate(sql);

    if (!validation.ok) {
      return { rows: null, errorReason: validation.reason };
    }

    const rows = this.queryExecutor.execute(validation.safeSql);
    return { rows, errorReason: null, safeSql: validation.safeSql };
  }

  private appendTurn(sessionId: string, message: string, result: ChatResult): void {
    this.sessionStore.append(sessionId, { role: "user", content: message });
    this.sessionStore.append(sessionId, {
      role: "assistant",
      content: this.summarizeForHistory(result),
    });
  }

  private summarizeForHistory(result: ChatResult): string {
    if (!result.data || result.data.length === 0) {
      return result.answer;
    }

    const labelKey = SUMMARY_LABEL_KEYS.find((key) => key in result.data![0]);
    if (!labelKey) {
      return `${result.answer}\n[Mengembalikan ${result.data.length} baris data]`;
    }

    const labels = result.data.slice(0, MAX_SUMMARY_ITEMS).map((row) => String(row[labelKey]));
    const suffix = result.data.length > MAX_SUMMARY_ITEMS ? ", ..." : "";
    return `${result.answer}\n[Mengembalikan ${result.data.length} hasil: ${labels.join(", ")}${suffix}]`;
  }
}
