import { Router } from "express";
import { StatsController } from "../controllers/StatsController";

export function statsRoutes(controller: StatsController): Router {
  const router = Router();
  router.get("/stats", controller.handle);
  return router;
}
