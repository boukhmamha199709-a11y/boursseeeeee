import { boolean, doublePrecision, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

export const engineSnapshotsTable = pgTable("engine_snapshots", {
  id: text("id").primaryKey(),
  assetGroup: text("asset_group").notNull(), // NASDAQ | SP500 | GOLD | GLOBAL
  engineId: text("engine_id").notNull(), // ENGINE_00 .. ENGINE_19
  engineVersion: text("engine_version").notNull(),
  asOf: timestamp("as_of", { withTimezone: true }).notNull(),
  qualityStatus: text("quality_status").notNull(), // PASS | DEGRADED | STALE | VETO
  observationType: text("observation_type").notNull(), // OBSERVED | DERIVED | ESTIMATED
  outputJson: jsonb("output_json").$type<Record<string, unknown>>().notNull(),
  provenanceJson: jsonb("provenance_json").$type<Record<string, unknown>>().notNull(),
});

export const decisionsTable = pgTable("decisions", {
  decisionId: text("decision_id").primaryKey(),
  assetGroup: text("asset_group").notNull(),
  instrumentId: text("instrument_id").notNull(),
  direction: text("direction").notNull(), // BULLISH | BEARISH | NEUTRAL
  decision: text("decision").notNull(), // BUY | SELL | WAIT | NO_TRADE | MANAGE_POSITION | REVIEW_REQUIRED
  scenario: text("scenario").notNull(),
  entryMin: doublePrecision("entry_min"),
  entryMax: doublePrecision("entry_max"),
  invalidation: doublePrecision("invalidation"),
  stopLoss: doublePrecision("stop_loss"),
  target1: doublePrecision("target_1"),
  target2: doublePrecision("target_2"),
  riskReward: doublePrecision("risk_reward"),
  confidence: doublePrecision("confidence").notNull(),
  calibrated: boolean("calibrated").notNull().default(false),
  dataQualityStatus: text("data_quality_status").notNull(),
  eventGateStatus: text("event_gate_status").notNull(),
  supportingEvidence: jsonb("supporting_evidence").$type<unknown[]>().notNull(),
  conflictingEvidence: jsonb("conflicting_evidence").$type<unknown[]>().notNull(),
  reasonCodes: jsonb("reason_codes").$type<string[]>().notNull(),
  engineVersions: jsonb("engine_versions").$type<Record<string, string>>().notNull(),
  validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const tradeJournalTable = pgTable("trade_journal", {
  tradeId: text("trade_id").primaryKey(),
  decisionId: text("decision_id"),
  assetGroup: text("asset_group").notNull(),
  instrumentId: text("instrument_id").notNull(),
  side: text("side").notNull(), // BUY | SELL
  entryPrice: doublePrecision("entry_price").notNull(),
  stopLoss: doublePrecision("stop_loss").notNull(),
  targetPrice: doublePrecision("target_price").notNull(),
  exitPrice: doublePrecision("exit_price"),
  status: text("status").notNull(), // PLANNED | ACTIVE | TARGET_HIT | STOP_HIT | CLOSED | CANCELLED
  pnlPoints: doublePrecision("pnl_points"),
  pnlPct: doublePrecision("pnl_pct"),
  notes: text("notes"),
  openedAt: timestamp("opened_at", { withTimezone: true }).defaultNow().notNull(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
});

export const auditLogTable = pgTable("audit_log", {
  auditId: serial("audit_id").primaryKey(),
  entityType: text("entity_type").notNull(), // DECISION | POLICY | CONFIG | ALERT | JOURNAL
  entityId: text("entity_id").notNull(),
  action: text("action").notNull(), // CREATED | UPDATED | VETOED | CANCELLED | EXPIRED
  actor: text("actor").notNull(),
  reason: text("reason").notNull(),
  beforeJson: jsonb("before_json").$type<Record<string, unknown> | null>(),
  afterJson: jsonb("after_json").$type<Record<string, unknown> | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const systemVersionsTable = pgTable("system_versions", {
  id: text("id").primaryKey(),
  component: text("component").notNull(), // CONFIG | ENGINE | METHODOLOGY
  componentName: text("component_name").notNull(),
  version: text("version").notNull(),
  parametersJson: jsonb("parameters_json").$type<Record<string, unknown>>().notNull(),
  validatedOos: boolean("validated_oos").notNull().default(false),
  activatedAt: timestamp("activated_at", { withTimezone: true }).defaultNow().notNull(),
});
