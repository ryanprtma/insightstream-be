import { db, sqliteConnection } from "./client";
import { audiences, products, campaigns, performanceMetrics } from "./schema";

const AUDIENCES = [
  { name: "Gen Z", ageRange: "18-24", description: "Konsumen muda yang aktif di media sosial, menyukai produk viral dan tren kecantikan terbaru." },
  { name: "Millennials", ageRange: "25-40", description: "Profesional muda yang mencari produk berkualitas dengan harga terjangkau." },
  { name: "Working Professionals", ageRange: "25-45", description: "Konsumen sibuk yang mencari produk praktis dan efektif untuk rutinitas harian." },
  { name: "Mothers/Parents", ageRange: "28-45", description: "Orang tua yang mencari produk aman dan ramah keluarga." },
  { name: "Mature Skin", ageRange: "40-60", description: "Konsumen dengan kebutuhan perawatan kulit anti-aging." },
  { name: "Teens", ageRange: "13-17", description: "Remaja yang baru mengenal skincare dan makeup dasar." },
];

// audienceId is 1-based, matching insertion order above (Gen Z=1 ... Teens=6)
const PRODUCTS = [
  { name: "Hydra Glow Serum", category: "skincare", brand: "GlowLab", price: 75000, targetAudienceId: 1, stock: 120, description: "Serum hyaluronic acid untuk kulit lembap dan glowing." },
  { name: "Acne Clear Toner", category: "skincare", brand: "Wardah", price: 45000, targetAudienceId: 6, stock: 200, description: "Toner untuk membantu mengatasi jerawat dan minyak berlebih." },
  { name: "Vitamin C Brightening Cream", category: "skincare", brand: "PureDerma", price: 95000, targetAudienceId: 2, stock: 80, description: "Krim pencerah dengan vitamin C untuk kulit cerah merata." },
  { name: "Anti-Aging Night Cream", category: "skincare", brand: "PureDerma", price: 185000, targetAudienceId: 5, stock: 60, description: "Krim malam dengan retinol untuk mengurangi tanda penuaan." },
  { name: "Matte Lip Cream", category: "makeup", brand: "Emina", price: 35000, targetAudienceId: 6, stock: 300, description: "Lip cream matte tahan lama dengan warna cerah." },
  { name: "Long-Lasting Foundation", category: "makeup", brand: "Wardah", price: 89000, targetAudienceId: 3, stock: 100, description: "Foundation tahan lama dengan coverage medium hingga full." },
  { name: "Volumizing Mascara", category: "makeup", brand: "Emina", price: 55000, targetAudienceId: 1, stock: 150, description: "Mascara untuk bulu mata tampak lebih tebal dan panjang." },
  { name: "Daily Sunscreen SPF50", category: "skincare", brand: "Skintific", price: 65000, targetAudienceId: 2, stock: 250, description: "Sunscreen ringan SPF50 PA++++ untuk pemakaian harian." },
  { name: "Gentle Baby-Safe Lotion", category: "skincare", brand: "PureDerma", price: 55000, targetAudienceId: 4, stock: 90, description: "Lotion lembut yang aman untuk kulit sensitif keluarga." },
  { name: "Repairing Hair Mask", category: "haircare", brand: "GlowLab", price: 70000, targetAudienceId: 2, stock: 70, description: "Masker rambut untuk memperbaiki rambut kering dan rusak." },
  { name: "Anti-Frizz Hair Serum", category: "haircare", brand: "Skintific", price: 80000, targetAudienceId: 3, stock: 110, description: "Serum rambut anti-frizz untuk hasil halus seharian." },
  { name: "Charcoal Cleansing Mousse", category: "skincare", brand: "Skintific", price: 49000, targetAudienceId: 1, stock: 180, description: "Pembersih wajah berbahan charcoal untuk kulit berminyak." },
  { name: "Radiance Sleeping Mask", category: "skincare", brand: "GlowLab", price: 120000, targetAudienceId: 2, stock: 50, description: "Masker tidur untuk regenerasi kulit semalaman." },
  { name: "Color Correcting Concealer", category: "makeup", brand: "Wardah", price: 68000, targetAudienceId: 3, stock: 95, description: "Concealer dengan color corrector untuk menyamarkan noda." },
  { name: "Nourishing Shampoo Bar", category: "haircare", brand: "PureDerma", price: 38000, targetAudienceId: 4, stock: 130, description: "Shampoo bar ramah lingkungan untuk rambut sehat." },
];

const CHANNELS = ["Instagram", "TikTok", "Google Ads", "Email"] as const;
const STATUSES = ["active", "completed", "planned"] as const;

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}

function dateOffset(baseDays: number): string {
  const base = new Date("2025-12-01T00:00:00Z");
  base.setUTCDate(base.getUTCDate() + baseDays);
  return `${base.getUTCFullYear()}-${pad(base.getUTCMonth() + 1)}-${pad(base.getUTCDate())}`;
}

type CampaignRow = {
  name: string;
  productId: number;
  audienceId: number;
  channel: string;
  budget: number;
  startDate: string;
  endDate: string;
  status: string;
};

const CAMPAIGNS: CampaignRow[] = [];

// 15 products x 4 campaigns each = 60 campaigns
PRODUCTS.forEach((product, productIndex) => {
  const productId = productIndex + 1;
  for (let j = 0; j < 4; j++) {
    const channel = CHANNELS[j];
    // Vary the audience slightly on the 4th campaign for diversity
    const audienceId = j === 3 ? ((productIndex + 3) % 6) + 1 : product.targetAudienceId;
    const seq = productIndex * 4 + j;
    const budget = 1_000_000 + seq * 750_000; // 1,000,000 - 45,250,000
    const status = STATUSES[seq % 3];
    const startOffset = -180 + seq * 3; // spread across last ~6 months
    CAMPAIGNS.push({
      name: `${product.name} - ${channel} Campaign`,
      productId,
      audienceId,
      channel,
      budget,
      startDate: dateOffset(startOffset),
      endDate: dateOffset(startOffset + 30),
      status,
    });
  }
});

type PerformanceRow = {
  campaignId: number;
  date: string;
  impressions: number;
  clicks: number;
  conversions: number;
  spend: number;
};

const PERFORMANCE: PerformanceRow[] = [];

CAMPAIGNS.forEach((campaign, idx) => {
  const campaignId = idx + 1;
  const impressions = 10_000 + ((campaignId * 137) % 90_000);
  const clickRate = 0.02 + (campaignId % 5) * 0.01; // 2% - 6%
  const clicks = Math.floor(impressions * clickRate);
  const conversionRate = 0.05 + (campaignId % 3) * 0.02; // 5% - 9%
  const conversions = Math.floor(clicks * conversionRate);
  const spendFraction = 0.3 + (campaignId % 4) * 0.15; // 30% - 75%
  const spend = Math.min(campaign.budget, Math.floor(campaign.budget * spendFraction));

  PERFORMANCE.push({
    campaignId,
    date: campaign.startDate,
    impressions,
    clicks,
    conversions,
    spend,
  });

  // Give the first 10 campaigns a second performance record for richer data
  if (campaignId <= 10) {
    const impressions2 = Math.floor(impressions * 1.15);
    const clicks2 = Math.floor(impressions2 * clickRate);
    const conversions2 = Math.floor(clicks2 * conversionRate);
    const spend2 = Math.min(campaign.budget, Math.floor(spend * 1.1));
    PERFORMANCE.push({
      campaignId,
      date: dateOffset(-180 + idx * 3 + 14),
      impressions: impressions2,
      clicks: clicks2,
      conversions: conversions2,
      spend: spend2,
    });
  }
});

function seed() {
  // Idempotent: clear existing rows first (children before parents)
  sqliteConnection.exec(`
    DELETE FROM performance_metrics;
    DELETE FROM campaigns;
    DELETE FROM products;
    DELETE FROM audiences;
    DELETE FROM sqlite_sequence WHERE name IN ('audiences', 'products', 'campaigns', 'performance_metrics');
  `);

  db.insert(audiences).values(AUDIENCES).run();
  db.insert(products).values(PRODUCTS).run();
  db.insert(campaigns).values(CAMPAIGNS).run();
  db.insert(performanceMetrics).values(PERFORMANCE).run();

  console.log(
    `Seeded ${AUDIENCES.length} audiences, ${PRODUCTS.length} products, ${CAMPAIGNS.length} campaigns, ${PERFORMANCE.length} performance records.`,
  );
}

seed();
sqliteConnection.close();
