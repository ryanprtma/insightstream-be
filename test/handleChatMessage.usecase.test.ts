import { describe, it, expect, vi, beforeEach } from "vitest";
import { HandleChatMessageUseCase } from "../src/application/usecases/HandleChatMessageUseCase";
import { SqlGuardrailValidator } from "../src/infrastructure/security/SqlGuardrailValidator";
import { InMemorySessionStore } from "../src/infrastructure/session/InMemorySessionStore";
import { AiServiceInterface } from "../src/application/interfaces/AiServiceInterface";
import { QueryExecutorInterface } from "../src/application/interfaces/QueryExecutorInterface";
import { SchemaProviderInterface } from "../src/application/interfaces/SchemaProviderInterface";

async function* mockChunks(): AsyncGenerator<string> {
  yield "Jawaban ";
  yield "streaming.";
}

function buildAiServiceMock(overrides: Partial<AiServiceInterface> = {}): AiServiceInterface {
  return {
    classifyIntent: vi.fn().mockResolvedValue("general"),
    generateSql: vi.fn().mockResolvedValue({ sql: "SELECT name FROM products LIMIT 5" }),
    formatAnswer: vi.fn().mockResolvedValue("Jawaban dari asisten."),
    streamAnswer: vi.fn().mockImplementation(async () => mockChunks()),
    ...overrides,
  };
}

const schemaProvider: SchemaProviderInterface = {
  getSchemaDescription: () => ({
    products: { columns: ["id", "name", "price"], description: "Produk" },
  }),
};

describe("HandleChatMessageUseCase", () => {
  let sessionStore: InMemorySessionStore;
  let guardrail: SqlGuardrailValidator;
  let queryExecutor: QueryExecutorInterface;

  beforeEach(() => {
    sessionStore = new InMemorySessionStore();
    guardrail = new SqlGuardrailValidator();
    queryExecutor = { execute: vi.fn().mockReturnValue([{ name: "Hydra Glow Serum" }, { name: "Acne Clear Toner" }]) };
  });

  it("handles a general intent without touching the query executor", async () => {
    const aiService = buildAiServiceMock({ classifyIntent: vi.fn().mockResolvedValue("general") });
    const useCase = new HandleChatMessageUseCase(aiService, guardrail, queryExecutor, schemaProvider, sessionStore);

    const result = await useCase.execute("session-1", "Halo!");

    expect(result.intent).toBe("general");
    expect(result.answer).toBe("Jawaban dari asisten.");
    expect(result.data).toBeUndefined();
    expect(queryExecutor.execute).not.toHaveBeenCalled();
  });

  it("handles a data_query intent end-to-end: generates SQL, validates, executes, formats", async () => {
    const aiService = buildAiServiceMock({
      classifyIntent: vi.fn().mockResolvedValue("data_query"),
      generateSql: vi.fn().mockResolvedValue({ sql: "SELECT name FROM products WHERE price < 100000" }),
    });
    const useCase = new HandleChatMessageUseCase(aiService, guardrail, queryExecutor, schemaProvider, sessionStore);

    const result = await useCase.execute("session-2", "Produk skincare di bawah 100k apa saja?");

    expect(result.intent).toBe("data_query");
    expect(result.data).toEqual([{ name: "Hydra Glow Serum" }, { name: "Acne Clear Toner" }]);
    expect(result.sql).toMatch(/limit 100/i);
    expect(queryExecutor.execute).toHaveBeenCalledTimes(1);
  });

  it("does not execute a query when the SQL guardrail rejects the generated SQL", async () => {
    const aiService = buildAiServiceMock({
      classifyIntent: vi.fn().mockResolvedValue("data_query"),
      generateSql: vi.fn().mockResolvedValue({ sql: "DROP TABLE products" }),
    });
    const useCase = new HandleChatMessageUseCase(aiService, guardrail, queryExecutor, schemaProvider, sessionStore);

    const result = await useCase.execute("session-3", "Hapus semua produk");

    expect(result.intent).toBe("data_query");
    expect(result.data).toBeUndefined();
    expect(queryExecutor.execute).not.toHaveBeenCalled();
    expect(aiService.formatAnswer).toHaveBeenCalledWith(
      "Hapus semua produk",
      null,
      expect.any(String),
      expect.any(Array),
    );
  });

  it("appends user and assistant turns to session history", async () => {
    const aiService = buildAiServiceMock({ classifyIntent: vi.fn().mockResolvedValue("general") });
    const useCase = new HandleChatMessageUseCase(aiService, guardrail, queryExecutor, schemaProvider, sessionStore);

    await useCase.execute("session-4", "Terima kasih!");

    const history = sessionStore.getHistory("session-4");
    expect(history).toHaveLength(2);
    expect(history[0]).toEqual({ role: "user", content: "Terima kasih!" });
    expect(history[1].role).toBe("assistant");
  });

  it("summarizes data results into session history instead of storing raw rows", async () => {
    const aiService = buildAiServiceMock({
      classifyIntent: vi.fn().mockResolvedValue("data_query"),
      generateSql: vi.fn().mockResolvedValue({ sql: "SELECT name FROM products WHERE price < 100000" }),
    });
    const useCase = new HandleChatMessageUseCase(aiService, guardrail, queryExecutor, schemaProvider, sessionStore);

    await useCase.execute("session-5", "Produk di bawah 100k?");

    const history = sessionStore.getHistory("session-5");
    const assistantTurn = history[1];
    expect(assistantTurn.content).toContain("Hydra Glow Serum");
    expect(assistantTurn.content).toContain("Acne Clear Toner");
  });

  it("executeStream returns metadata up-front and appends history after the stream is consumed", async () => {
    const aiService = buildAiServiceMock({
      classifyIntent: vi.fn().mockResolvedValue("data_query"),
      generateSql: vi.fn().mockResolvedValue({ sql: "SELECT name FROM products WHERE price < 100000" }),
    });
    const useCase = new HandleChatMessageUseCase(aiService, guardrail, queryExecutor, schemaProvider, sessionStore);

    const stream = await useCase.executeStream("session-6", "Produk di bawah 100k?");

    expect(stream.intent).toBe("data_query");
    expect(stream.data).toEqual([{ name: "Hydra Glow Serum" }, { name: "Acne Clear Toner" }]);
    expect(stream.sql).toMatch(/limit 100/i);
    expect(sessionStore.getHistory("session-6")).toHaveLength(0);

    let answer = "";
    for await (const chunk of stream.answerStream) {
      answer += chunk;
    }

    expect(answer).toBe("Jawaban streaming.");
    const history = sessionStore.getHistory("session-6");
    expect(history).toHaveLength(2);
    expect(history[1].content).toContain("Jawaban streaming.");
    expect(history[1].content).toContain("Hydra Glow Serum");
  });
});
