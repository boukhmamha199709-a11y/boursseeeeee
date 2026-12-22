import { boolean, doublePrecision, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const instrumentsTable = pgTable("instruments", {
  instrumentId: text("instrument_id").primaryKey(),
  assetGroup: text("asset_group").notNull(), // NASDAQ | SP500 | GOLD
  symbol: text("symbol").notNull(),
  assetClass: text("asset_class").notNull(), // FUTURES | INDEX | SPOT | ETF | OPTION
  multiplier: doublePrecision("multiplier").notNull(),
  tickSize: doublePrecision("tick_size").notNull(),
  currency: text("currency").notNull().default("USD"),
  exchange: text("exchange").notNull(),
  settlementType: text("settlement_type").notNull(), // CASH | PHYSICAL | MARGIN_FUTURES
  sessionScheduleJson: jsonb("session_schedule_json").$type<Record<string, unknown>>().notNull(),
  primaryProviderId: text("primary_provider_id").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const dataProvidersTable = pgTable("data_providers", {
  providerId: text("provider_id").primaryKey(),
  name: text("name").notNull(),
  dataTypes: text("data_types").notNull(),
  latencyMode: text("latency_mode").notNull(), // REALTIME | DELAYED | EOD | UNAVAILABLE
  licenseStatus: text("license_status").notNull(),
  costTier: text("cost_tier").notNull(), // FREE | PAID | USER_OWNED
  fallbackProviderId: text("fallback_provider_id"),
  lastHealthCheck: timestamp("last_health_check", { withTimezone: true }),
  status: text("status").notNull().default("UNKNOWN"), // HEALTHY | DEGRADED | UNAVAILABLE | UNKNOWN
});

export const indexConstituentsHistoryTable = pgTable("index_constituents_history", {
  id: text("id").primaryKey(),
  indexSymbol: text("index_symbol").notNull(), // NDX | SPX
  constituentSymbol: text("constituent_symbol").notNull(),
  weight: doublePrecision("weight").notNull(),
  sector: text("sector"),
  industry: text("industry"),
  effectiveFrom: text("effective_from").notNull(), // YYYY-MM-DD
  effectiveTo: text("effective_to"), // YYYY-MM-DD nullable
});
