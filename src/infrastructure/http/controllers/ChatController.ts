import { Request, Response, NextFunction } from "express";
import { HandleChatMessageUseCase } from "../../../application/usecases/HandleChatMessageUseCase";
import { AiServiceUnavailableError, AiServiceResponseError } from "../../../application/errors";

export class ChatController {
  constructor(private readonly handleChatMessage: HandleChatMessageUseCase) {}

  handle = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { sessionId, message } = req.body ?? {};

    if (typeof sessionId !== "string" || sessionId.trim().length === 0) {
      res.status(400).json({ error: "sessionId is required" });
      return;
    }
    if (typeof message !== "string" || message.trim().length === 0) {
      res.status(400).json({ error: "message is required" });
      return;
    }

    try {
      const result = await this.handleChatMessage.execute(sessionId, message.trim());
      res.json(result);
    } catch (err) {
      if (err instanceof AiServiceUnavailableError) {
        console.error("AI service unreachable:", err.cause ?? err);
        res.status(503).json({ error: "Asisten AI sedang tidak tersedia. Coba lagi sebentar lagi." });
        return;
      }
      if (err instanceof AiServiceResponseError) {
        res.status(502).json({ error: "Asisten AI memberikan respons yang tidak terduga." });
        return;
      }
      next(err);
    }
  };

  // SSE: events meta -> chunk* -> done (or error if the stream breaks mid-way).
  // Intent/SQL/guardrail/execution all happen before the first byte is written,
  // so pre-stream failures still get normal HTTP statuses.
  handleStream = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { sessionId, message } = req.body ?? {};

    if (typeof sessionId !== "string" || sessionId.trim().length === 0) {
      res.status(400).json({ error: "sessionId is required" });
      return;
    }
    if (typeof message !== "string" || message.trim().length === 0) {
      res.status(400).json({ error: "message is required" });
      return;
    }

    let stream;
    try {
      stream = await this.handleChatMessage.executeStream(sessionId, message.trim());
    } catch (err) {
      if (err instanceof AiServiceUnavailableError) {
        console.error("AI service unreachable:", err.cause ?? err);
        res.status(503).json({ error: "Asisten AI sedang tidak tersedia. Coba lagi sebentar lagi." });
        return;
      }
      if (err instanceof AiServiceResponseError) {
        res.status(502).json({ error: "Asisten AI memberikan respons yang tidak terduga." });
        return;
      }
      next(err);
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const sendEvent = (event: string, payload: unknown): void => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    sendEvent("meta", { intent: stream.intent, data: stream.data, sql: stream.sql });

    try {
      for await (const chunk of stream.answerStream) {
        sendEvent("chunk", { text: chunk });
      }
      sendEvent("done", {});
    } catch (err) {
      console.error("Chat stream interrupted:", err);
      sendEvent("error", { message: "Aliran jawaban terputus. Silakan coba lagi." });
    } finally {
      res.end();
    }
  };
}
