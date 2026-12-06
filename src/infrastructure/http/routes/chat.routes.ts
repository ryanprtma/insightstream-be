import { Router } from "express";
import { ChatController } from "../controllers/ChatController";

export function chatRoutes(controller: ChatController): Router {
  const router = Router();
  router.post("/chat", controller.handle);
  router.post("/chat/stream", controller.handleStream);
  return router;
}
