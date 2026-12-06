export interface PerformanceMetric {
  id: number;
  campaignId: number | null;
  date: string;
  impressions: number;
  clicks: number;
  conversions: number;
  spend: number;
}
