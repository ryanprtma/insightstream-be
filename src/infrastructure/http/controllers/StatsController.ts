import { Request, Response } from "express";
import Database from "better-sqlite3";

interface StatsRow {
  totalProducts: number;
  activeCampaigns: number;
  totalClicks: number;
  totalConversions: number;
}

export class StatsController {
  constructor(private readonly connection: Database.Database) {}

  handle = (_req: Request, res: Response): void => {
    const row = this.connection
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM products) AS totalProducts,
          (SELECT COUNT(*) FROM campaigns WHERE status = 'active') AS activeCampaigns,
          (SELECT COALESCE(SUM(clicks), 0) FROM performance_metrics) AS totalClicks,
          (SELECT COALESCE(SUM(conversions), 0) FROM performance_metrics) AS totalConversions`,
      )
      .get() as StatsRow;

    const avgConversionRate = row.totalClicks > 0 ? (row.totalConversions / row.totalClicks) * 100 : 0;

    res.json({
      totalProducts: row.totalProducts,
      activeCampaigns: row.activeCampaigns,
      avgConversionRate: Math.round(avgConversionRate * 10) / 10,
    });
  };
}
