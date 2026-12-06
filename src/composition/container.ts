import { Express } from "express";
import { env } from "../config/env";
import { readonlyConnection } from "../infrastructure/db/readonlyClient";
import { sqliteConnection } from "../infrastructure/db/client";
import { SqliteQueryExecutor } from "../infrastructure/repositories/SqliteQueryExecutor";
import { StaticSchemaProvider } from "../infrastructure/repositories/StaticSchemaProvider";
import { InMemorySessionStore } from "../infrastructure/session/InMemorySessionStore";
import { SqlGuardrailValidator } from "../infrastructure/security/SqlGuardrailValidator";
import { HttpAiServiceClient } from "../infrastructure/ai/HttpAiServiceClient";
import { HandleChatMessageUseCase } from "../application/usecases/HandleChatMessageUseCase";
import { ChatController } from "../infrastructure/http/controllers/ChatController";
import { StatsController } from "../infrastructure/http/controllers/StatsController";
import { createServer } from "../infrastructure/http/server";

export function buildContainer(): Express {
  const queryExecutor = new SqliteQueryExecutor(readonlyConnection);
  const schemaProvider = new StaticSchemaProvider();
  const sessionStore = new InMemorySessionStore();
  const guardrail = new SqlGuardrailValidator();
  const aiService = new HttpAiServiceClient(env.aiServiceUrl);

  const handleChatMessage = new HandleChatMessageUseCase(aiService, guardrail, queryExecutor, schemaProvider, sessionStore);

  const chatController = new ChatController(handleChatMessage);
  const statsController = new StatsController(sqliteConnection);

  return createServer({ chatController, statsController });
}
