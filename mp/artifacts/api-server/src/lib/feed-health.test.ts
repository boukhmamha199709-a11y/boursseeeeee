import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFeedHealth } from "./feed-health";

const now = Date.now();
const at = new Date(now).toISOString();
function healthy() {
  return {
    updated_at: at,
    health: { sip: { status: "receiving", last_trade: at }, opra: { status: "receiving", at }, gex: { status: "standby" }, options_SPY: { status: "ok" } },
    symbols: { SPY: { spot: 600 }, QQQ: { spot: 500 }, GLD: { spot: 250 } },
  };
}
const check = (state: unknown, fileAge = 0) => evaluateFeedHealth(state, fileAge, 180_000, now);

test("fresh snapshot cannot mask circuit-open feeds", () => {
  const state = healthy();
  state.health.sip.status = state.health.opra.status = "circuit_open";
  const result = check(state);
  assert.equal(result.status, "VETO");
  assert.ok(result.reasons.includes("SIP_NOT_RECEIVING"));
  assert.ok(result.reasons.includes("OPRA_NOT_RECEIVING"));
});
test("healthy feeds pass even with optional GEX in standby", () => assert.equal(check(healthy()).status, "PASS"));
test("options outages degrade otherwise healthy equities", () => {
  const state = healthy();
  state.health.opra.status = "circuit_open";
  assert.equal(check(state).status, "DEGRADED");
  state.health.opra.status = "receiving";
  state.health.options_SPY.status = "error";
  assert.equal(check(state).status, "DEGRADED");
});
test("stale file or snapshot stays stale and preserves diagnostics", () => {
  const state = healthy();
  assert.equal(check(state, 180_001).status, "STALE");
  state.updated_at = new Date(now - 180_001).toISOString();
  const result = check(state);
  assert.equal(result.status, "STALE");
  assert.deepEqual(result.providers, state.health);
});
test("fresh writes do not mask stale market events", () => {
  const state = healthy();
  state.health.sip.last_trade = new Date(now - 180_001).toISOString();
  assert.equal(check(state).status, "STALE");
  state.health.sip.last_trade = at;
  state.health.opra.at = new Date(now - 180_001).toISOString();
  assert.equal(check(state).status, "DEGRADED");
});
test("missing data, invalid times, future clocks, and missing prices fail closed", () => {
  for (const value of [null, {}, { health: [] }, { ...healthy(), symbols: {} }]) assert.equal(check(value).status, "VETO");
  for (const value of ["bad", new Date(now + 30_001).toISOString()]) {
    assert.equal(check({ ...healthy(), updated_at: value }).status, "VETO");
    const state = healthy();
    state.health.sip.last_trade = value;
    assert.equal(check(state).status, "VETO");
  }
});
