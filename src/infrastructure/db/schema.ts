import { sqliteTable, integer, text } from "drizzle-orm/sqlite-core";

export const audiences = sqliteTable("audiences", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  ageRange: text("age_range").notNull(),
  description: text("description").notNull(),
});

export const products = sqliteTable("products", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  category: text("category").notNull(),
  brand: text("brand").notNull(),
  price: integer("price").notNull(),
  targetAudienceId: integer("target_audience_id").references(() => audiences.id),
  stock: integer("stock").notNull(),
  description: text("description").notNull(),
});

export const campaigns = sqliteTable("campaigns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  productId: integer("product_id").references(() => products.id),
  audienceId: integer("audience_id").references(() => audiences.id),
  channel: text("channel").notNull(),
  budget: integer("budget").notNull(),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  status: text("status").notNull(),
});

export const performanceMetrics = sqliteTable("performance_metrics", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  campaignId: integer("campaign_id").references(() => campaigns.id),
  date: text("date").notNull(),
  impressions: integer("impressions").notNull(),
  clicks: integer("clicks").notNull(),
  conversions: integer("conversions").notNull(),
  spend: integer("spend").notNull(),
});

// Single source of truth for the guardrail whitelist and the schema description sent to the AI service.
export const DB_SCHEMA = {
  products: {
    columns: ["id", "name", "category", "brand", "price", "target_audience_id", "stock", "description"],
    description:
      "Daftar produk. category salah satu dari: skincare, makeup, haircare. price dalam Rupiah (mis. 85000 = Rp85.000). target_audience_id mengacu ke audiences.id.",
  },
  audiences: {
    columns: ["id", "name", "age_range", "description"],
    description:
      "Segmen audiens/target pasar. Contoh name: 'Gen Z', 'Millennials', 'Working Professionals', 'Mothers/Parents', 'Mature Skin', 'Teens'.",
  },
  campaigns: {
    columns: ["id", "name", "product_id", "audience_id", "channel", "budget", "start_date", "end_date", "status"],
    description:
      "Kampanye marketing. channel salah satu dari: Instagram, TikTok, Google Ads, Email. budget dalam Rupiah. status salah satu dari: active, completed, planned. product_id mengacu ke products.id, audience_id mengacu ke audiences.id.",
  },
  performance_metrics: {
    columns: ["id", "campaign_id", "date", "impressions", "clicks", "conversions", "spend"],
    description:
      "Data performa harian per kampanye. campaign_id mengacu ke campaigns.id. spend dalam Rupiah.",
  },
} as const;

export type AllowedTable = keyof typeof DB_SCHEMA;

export const ALLOWED_TABLES = Object.keys(DB_SCHEMA) as AllowedTable[];

export const ALLOWED_COLUMNS: Record<AllowedTable, string[]> = Object.fromEntries(
  ALLOWED_TABLES.map((table) => [table, [...DB_SCHEMA[table].columns]]),
) as Record<AllowedTable, string[]>;
