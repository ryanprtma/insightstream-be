import express, { Express, Request, Response, NextFunction } from "express";
import cors from "cors";
import { ChatController } from "./controllers/ChatController";
import { StatsController } from "./controllers/StatsController";
import { chatRoutes } from "./routes/chat.routes";
import { statsRoutes } from "./routes/stats.routes";
import { healthRoutes } from "./routes/health.routes";

export interface ServerDependencies {
  chatController: ChatController;
  statsController: StatsController;
}

export function createServer({ chatController, statsController }: ServerDependencies): Express {
  const app = express();

  app.use(cors());
  app.use(express.json());

  app.use("/api", chatRoutes(chatController));
  app.use("/api", statsRoutes(statsController));
  app.use("/", healthRoutes());

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
