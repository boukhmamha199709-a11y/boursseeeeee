import { doublePrecision, integer, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export const rawDataArchiveTable = pgTable("raw_data_archive", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull(),
  topic: text("topic").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
  payloadHash: text("payload_hash").notNull(),
  rawPayload: jsonb("raw_payload").$type<Record<string, unknown>>().notNull(),
});

export const marketBarsTable = pgTable(
  "market_bars",
  {
    instrumentId: text("instrument_id").notNull(),
    timeframe: text("timeframe").notNull(), // 1m | 5m | 60m | 1d
    ts: timestamp("ts", { withTimezone: true }).notNull(),
    open: doublePrecision("open").notNull(),
    high: doublePrecision("high").notNull(),
    low: doublePrecision("low").notNull(),
    close: doublePrecision("close").notNull(),
    volume: doublePrecision("volume").notNull(),
    vwap: doublePrecision("vwap"),
    tradeCount: integer("trade_count"),
    providerId: text("provider_id").notNull(),
    dataMode: text("data_mode").notNull(), // REALTIME | DELAYED | EOD
    observationType: text("observation_type").notNull(), // OBSERVED | DERIVED | ESTIMATED
  },
  (table) => [primaryKey({ columns: [table.instrumentId, table.timeframe, table.ts] })],
);

export const macroObservationsTable = pgTable(
  "macro_observations",
  {
    seriesId: text("series_id").notNull(),
    observationDate: text("observation_date").notNull(),
    value: doublePrecision("value").notNull(),
    releaseTs: timestamp("release_ts", { withTimezone: true }).defaultNow().notNull(),
    providerId: text("provider_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.seriesId, table.observationDate] })],
);

export const economicEventsTable = pgTable("economic_events", {
  eventId: text("event_id").primaryKey(),
  title: text("title").notNull(),
  country: text("country").notNull().default("US"),
  impact: text("impact").notNull(), // HIGH | MEDIUM | LOW
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
  actual: text("actual"),
  forecast: text("forecast"),
  previous: text("previous"),
  blackoutMinutesBefore: integer("blackout_minutes_before").notNull().default(15),
  blackoutMinutesAfter: integer("blackout_minutes_after").notNull().default(15),
});
