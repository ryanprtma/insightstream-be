export interface Campaign {
  id: number;
  name: string;
  productId: number | null;
  audienceId: number | null;
  channel: "Instagram" | "TikTok" | "Google Ads" | "Email";
  budget: number;
  startDate: string;
  endDate: string;
  status: "active" | "completed" | "planned";
}
