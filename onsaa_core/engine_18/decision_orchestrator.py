"""ENGINE_18 — 15-Step Gated Decision & Recommendation Orchestrator."""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    DecisionType,
    DirectionType,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
)
from onsaa_core.engine_16 import build_manual_execution_plan
from onsaa_core.storage import OnsaaStorage

ENGINE_ID = "ENGINE_18"
ENGINE_VERSION = "1.0.0"


@dataclass(frozen=True)
class OrchestratorInputs:
    asset_group: AssetGroup
    instrument_id: str
    spot_price: float | None
    atr: float | None
    tick_size: float
    engine_00: EngineResult
    engine_04: EngineResult
    engine_05: EngineResult
    engine_01: EngineResult | None = None
    engine_02: EngineResult | None = None
    engine_03: EngineResult | None = None
    engine_11: EngineResult | None = None
    engine_14: EngineResult | None = None
    engine_06: EngineResult | None = None
    engine_07: EngineResult | None = None
    engine_08: EngineResult | None = None
    engine_09: EngineResult | None = None
    engine_10: EngineResult | None = None
    engine_13: EngineResult | None = None
    engine_15: EngineResult | None = None
    time_horizon: str = "INTRADAY"
    valid_minutes: int = 30


def orchestrate_decision(
    inputs: OrchestratorInputs,
    *,
    storage: OnsaaStorage | None = None,
    actor: str = "ENGINE_18",
    now: datetime | None = None,
) -> dict[str, Any]:
    """
    Execute the strict 15-step decision sequence (Section 11):
      1. Data Quality Veto (ENGINE_00)
      2. Risk & Economic Event Gate (ENGINE_04)
      3. Market Regime (ENGINE_05)
      4. Volatility Context (ENGINE_02)
      5. Gamma & Positioning Context (ENGINE_11)
      6. Structural Levels & Auction (ENGINE_14)
      7. Internals & Breadth (ENGINE_06, ENGINE_07)
      8. Leadership & Weight (ENGINE_08)
      9. Cross-Asset Context (ENGINE_09, ENGINE_10)
     10. Order Flow Confirmation (ENGINE_13, ENGINE_15)
     11. Scenario Generation
     12. Conflict Analysis
     13. Confidence Calibration (explicitly uncalibrated in Phase 1 per Rule R-07)
     14. Final Decision (Direction vs Decision separated)
     15. Execution Plan (ENGINE_16)
    """
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    decision_id = str(uuid.uuid4())
    valid_until = check_now + timedelta(minutes=inputs.valid_minutes)

    supporting: list[dict[str, str]] = []
    conflicting: list[dict[str, str]] = []
    reason_codes: list[str] = []
    versions: dict[str, str] = {
        ENGINE_ID: ENGINE_VERSION,
        "ENGINE_00": inputs.engine_00.engine_version,
        "ENGINE_04": inputs.engine_04.engine_version,
        "ENGINE_05": inputs.engine_05.engine_version,
    }
    for eng in (
        inputs.engine_01, inputs.engine_02, inputs.engine_03, inputs.engine_11,
        inputs.engine_14, inputs.engine_06, inputs.engine_07, inputs.engine_08,
        inputs.engine_09, inputs.engine_10, inputs.engine_13, inputs.engine_15,
    ):
        if eng is not None:
            versions[eng.engine_id] = eng.engine_version

    # Step 1: Data Quality Veto
    dq_status = inputs.engine_00.quality_status
    dq_issues = list(inputs.engine_00.issues)
    if dq_status in (QualityStatus.VETO, QualityStatus.STALE) or inputs.engine_00.payload.get("veto_entry"):
        reason_codes.append("DATA_QUALITY_VETO")
        conflicting.append({"engine": "ENGINE_00", "detail": f"Data quality veto: {', '.join(dq_issues) or dq_status.value}"})
        return _finalize(
            decision_id=decision_id,
            inputs=inputs,
            direction=DirectionType.NEUTRAL,
            decision=DecisionType.NO_TRADE,
            scenario="No trade permitted: critical data quality veto from ENGINE_00.",
            plan=None,
            confidence_val=0.0,
            supporting=supporting,
            conflicting=conflicting,
            reason_codes=reason_codes,
            versions=versions,
            check_now=check_now,
            valid_until=valid_until,
            storage=storage,
            actor=actor,
        )
    if dq_status == QualityStatus.DEGRADED:
        reason_codes.append("DATA_QUALITY_DEGRADED")
        conflicting.append({"engine": "ENGINE_00", "detail": f"Degraded feed: {', '.join(dq_issues)}"})

    # Step 2: Risk & Economic Event Gate
    gate_status = str(inputs.engine_04.payload.get("gate_status", "OPEN"))
    if gate_status == "BLACKOUT" or not inputs.engine_04.payload.get("allow_new_entries", True):
        reason_codes.append("EVENT_GATE_BLACKOUT")
        conflicting.append({"engine": "ENGINE_04", "detail": "Active high-impact event blackout window."})
        return _finalize(
            decision_id=decision_id,
            inputs=inputs,
            direction=DirectionType.NEUTRAL,
            decision=DecisionType.WAIT,
            scenario="Wait: high-impact economic or earnings blackout window active.",
            plan=None,
            confidence_val=0.0,
            supporting=supporting,
            conflicting=conflicting,
            reason_codes=reason_codes,
            versions=versions,
            check_now=check_now,
            valid_until=valid_until,
            storage=storage,
            actor=actor,
        )
    if gate_status == "CAUTION_UNCONFIGURED":
        reason_codes.append("EVENT_CALENDAR_UNCONFIGURED")

    # Step 3: Market Regime (ENGINE_05)
    regime = str(inputs.engine_05.payload.get("regime", "TRANSITION"))
    bull_votes = 0
    bear_votes = 0
    if regime == "TREND_UP":
        bull_votes += 1
        supporting.append({"engine": "ENGINE_05", "detail": "Regime is TREND_UP (above VWAP with positive return)."})
    elif regime == "TREND_DOWN":
        bear_votes += 1
        supporting.append({"engine": "ENGINE_05", "detail": "Regime is TREND_DOWN (below VWAP with negative return)."})
    elif regime == "HIGH_VOL_CHOP":
        reason_codes.append("HIGH_VOL_CHOP_REGIME")
        conflicting.append({"engine": "ENGINE_05", "detail": "HIGH_VOL_CHOP detected; directional risk elevated."})
    else:
        conflicting.append({"engine": "ENGINE_05", "detail": f"Regime is {regime} (non-trending)."})

    # Step 4: Macro & Volatility Context (ENGINE_01, ENGINE_02)
    if inputs.engine_01 is not None and inputs.engine_01.quality_status != QualityStatus.VETO:
        cred = inputs.engine_01.payload.get("credit_regime")
        if cred == "STRESS":
            conflicting.append({"engine": "ENGINE_01", "detail": "Macro credit regime is STRESS."})
        elif cred and cred != "UNKNOWN":
            supporting.append({"engine": "ENGINE_01", "detail": f"Macro credit regime: {cred}."})

    if inputs.engine_02 is not None:
        vol_reg = inputs.engine_02.payload.get("vol_regime")
        if vol_reg == "PANIC_HIGH_VOL":
            reason_codes.append("PANIC_VOL_REGIME")
            conflicting.append({"engine": "ENGINE_02", "detail": "Volatility regime is PANIC_HIGH_VOL."})
        elif vol_reg:
            supporting.append({"engine": "ENGINE_02", "detail": f"Volatility regime: {vol_reg}."})

    # Step 5: Gamma & Positioning (ENGINE_11)
    if inputs.engine_11 is not None:
        if inputs.engine_11.payload.get("standby"):
            reason_codes.append("GAMMA_CONTEXT_STANDBY")
            conflicting.append({"engine": "ENGINE_11", "detail": "ExternalGEXAdapter in SIMULATED/STANDBY (no generic GEX used)."})
        else:
            dealer_reg = inputs.engine_11.payload.get("dealer_regime")
            supporting.append({"engine": "ENGINE_11", "detail": f"External Dealer Regime: {dealer_reg}."})

    # Step 6: Structural Levels & Auction (ENGINE_14)
    vwap = None
    vah = None
    val = None
    if inputs.engine_14 is not None and inputs.engine_14.quality_status != QualityStatus.VETO:
        vwap = inputs.engine_14.payload.get("vwap")
        vah = inputs.engine_14.payload.get("vah")
        val = inputs.engine_14.payload.get("val")
        above_vwap = inputs.engine_14.payload.get("above_vwap")
        if above_vwap is True:
            bull_votes += 1
            supporting.append({"engine": "ENGINE_14", "detail": f"Price above Session VWAP ({vwap})."})
        elif above_vwap is False:
            bear_votes += 1
            supporting.append({"engine": "ENGINE_14", "detail": f"Price below Session VWAP ({vwap})."})

    # Step 7: Internals & Breadth (ENGINE_06, ENGINE_07)
    if inputs.engine_06 is not None and inputs.engine_06.quality_status != QualityStatus.VETO:
        add = inputs.engine_06.payload.get("custom_add")
        if isinstance(add, (int, float)):
            if add > 0:
                bull_votes += 1
                supporting.append({"engine": "ENGINE_06", "detail": f"Custom Index Internals ADD positive ({add})."})
            elif add < 0:
                bear_votes += 1
                supporting.append({"engine": "ENGINE_06", "detail": f"Custom Index Internals ADD negative ({add})."})

    if inputs.engine_07 is not None and inputs.engine_07.quality_status != QualityStatus.VETO:
        part_reg = inputs.engine_07.payload.get("participation_regime")
        if part_reg == "NARROW_MEGA_CAP_DIVERGENCE":
            conflicting.append({"engine": "ENGINE_07", "detail": "Narrow mega-cap divergence (RSP lagging SPY)."})
        elif part_reg == "BROAD_PARTICIPATION_BULLISH":
            bull_votes += 1
            supporting.append({"engine": "ENGINE_07", "detail": "Broad bullish participation."})
        elif part_reg == "BROAD_SELLING_PRESSURE":
            bear_votes += 1
            supporting.append({"engine": "ENGINE_07", "detail": "Broad selling pressure."})

    # Step 8: Leadership (ENGINE_08)
    if inputs.engine_08 is not None and inputs.engine_08.quality_status != QualityStatus.VETO:
        counts = inputs.engine_08.payload.get("status_counts", {})
        if counts.get("PRIMARY_LEADER", 0) > counts.get("HIGH_IMPACT_WEAK", 0):
            bull_votes += 1
            supporting.append({"engine": "ENGINE_08", "detail": f"Primary leaders outnumber weak leaders ({counts.get('PRIMARY_LEADER', 0)} vs {counts.get('HIGH_IMPACT_WEAK', 0)})."})
        elif counts.get("HIGH_IMPACT_WEAK", 0) > counts.get("PRIMARY_LEADER", 0):
            bear_votes += 1
            supporting.append({"engine": "ENGINE_08", "detail": f"High-impact weak leaders dominate ({counts.get('HIGH_IMPACT_WEAK', 0)})."})

    # Step 9: Cross-Asset & Relative Strength (ENGINE_09, ENGINE_10)
    if inputs.engine_10 is not None and inputs.engine_10.quality_status != QualityStatus.VETO:
        rot = inputs.engine_10.payload.get("rotation_bias")
        if rot and rot != "NEUTRAL":
            supporting.append({"engine": "ENGINE_10", "detail": f"Rotation bias: {rot}."})

    # Step 10: Order Flow Confirmation (ENGINE_13, ENGINE_15)
    flow_bull = False
    flow_bear = False
    if inputs.engine_13 is not None and inputs.engine_13.quality_status != QualityStatus.VETO:
        imb = inputs.engine_13.payload.get("imbalance_pct", 0.0)
        method = inputs.engine_13.payload.get("inference_method")
        if imb >= 5.0:
            flow_bull = True
            bull_votes += 1
            supporting.append({"engine": "ENGINE_13", "detail": f"Estimated order flow bullish (+{imb}%, {method})."})
        elif imb <= -5.0:
            flow_bear = True
            bear_votes += 1
            supporting.append({"engine": "ENGINE_13", "detail": f"Estimated order flow bearish ({imb}%, {method})."})
        else:
            conflicting.append({"engine": "ENGINE_13", "detail": f"Order flow balanced ({imb}%, {method})."})

    # Step 11-14: Scenario, Conflict Analysis, Uncalibrated Confidence, Direction vs Decision
    if bull_votes > bear_votes:
        direction = DirectionType.BULLISH
    elif bear_votes > bull_votes:
        direction = DirectionType.BEARISH
    else:
        direction = DirectionType.NEUTRAL

    has_conflict = (bull_votes > 0 and bear_votes > 0) or regime in ("RANGE_BALANCE", "HIGH_VOL_CHOP", "TRANSITION")
    if direction == DirectionType.BULLISH and bull_votes >= 3 and not has_conflict and flow_bull:
        decision = DecisionType.BUY
        reason_codes.append("MULTI_ENGINE_BULLISH_ALIGNMENT")
    elif direction == DirectionType.BEARISH and bear_votes >= 3 and not has_conflict and flow_bear:
        decision = DecisionType.SELL
        reason_codes.append("MULTI_ENGINE_BEARISH_ALIGNMENT")
    else:
        decision = DecisionType.WAIT
        reason_codes.append("DIRECTION_WITHOUT_FULL_CONFLUENCE_OR_CONFLICT")

    # Rule R-07: Never claim calibrated probability in Phase 1
    total_votes = bull_votes + bear_votes
    raw_conf = round((abs(bull_votes - bear_votes) / max(1, total_votes)) * 100.0, 1) if total_votes > 0 else 0.0

    # Step 15: Execution Plan (ENGINE_16)
    plan_res = build_manual_execution_plan(
        asset_group=inputs.asset_group,
        instrument_id=inputs.instrument_id,
        direction=direction,
        spot_price=inputs.spot_price,
        atr=inputs.atr,
        vwap=vwap,
        vah=vah,
        val=val,
        tick_size=inputs.tick_size,
        now=check_now,
    )
    versions["ENGINE_16"] = plan_res.engine_version
    plan_payload = plan_res.payload if plan_res.quality_status != QualityStatus.VETO else None
    if plan_payload is None and decision in (DecisionType.BUY, DecisionType.SELL):
        decision = DecisionType.WAIT
        reason_codes.append("EXECUTION_PLAN_UNAVAILABLE")

    scenario = (
        f"{direction.value} bias -> {decision.value} on {inputs.instrument_id} "
        f"(bull_signals={bull_votes}, bear_signals={bear_votes}, regime={regime})."
    )

    return _finalize(
        decision_id=decision_id,
        inputs=inputs,
        direction=direction,
        decision=decision,
        scenario=scenario,
        plan=plan_payload,
        confidence_val=raw_conf,
        supporting=supporting,
        conflicting=conflicting,
        reason_codes=reason_codes,
        versions=versions,
        check_now=check_now,
        valid_until=valid_until,
        storage=storage,
        actor=actor,
    )


def _finalize(
    *,
    decision_id: str,
    inputs: OrchestratorInputs,
    direction: DirectionType,
    decision: DecisionType,
    scenario: str,
    plan: dict[str, Any] | None,
    confidence_val: float,
    supporting: list[dict[str, str]],
    conflicting: list[dict[str, str]],
    reason_codes: list[str],
    versions: dict[str, str],
    check_now: datetime,
    valid_until: datetime,
    storage: OnsaaStorage | None,
    actor: str,
) -> dict[str, Any]:
    provenance = Provenance(
        provider_id="onsaa_decision_orchestrator",
        observation_type=ObservationType.DERIVED,
        data_mode=inputs.engine_00.provenance.data_mode,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=inputs.engine_00.quality_status,
        source_symbol=inputs.instrument_id,
    )
    result = {
        "decision_id": decision_id,
        "asset": inputs.asset_group.value,
        "instrument": inputs.instrument_id,
        "direction": direction.value,
        "decision": decision.value,
        "scenario": scenario,
        "entry_zone": plan.get("entry_zone") if plan else None,
        "invalidation": plan.get("invalidation") if plan else None,
        "stop": plan.get("stop_loss") if plan else None,
        "targets": plan.get("targets", []) if plan else [],
        "risk_reward": plan.get("risk_reward") if plan else None,
        "time_horizon": inputs.time_horizon,
        "confidence": {
            "value": confidence_val,
            "calibrated": False,
            "label": "uncalibrated_confluence",
        },
        "supporting_evidence": supporting,
        "conflicting_evidence": conflicting,
        "data_quality": {
            "status": inputs.engine_00.quality_status.value,
            "issues": list(inputs.engine_00.issues),
        },
        "event_gate": {
            "status": inputs.engine_04.payload.get("gate_status"),
            "upcoming_events": inputs.engine_04.payload.get("upcoming_events", []),
        },
        "valid_until": valid_until.isoformat(),
        "reason_codes": reason_codes,
        "engine_versions": versions,
        "provenance": provenance.to_dict(),
    }

    if storage is not None:
        storage.save_decision(result)
        storage.append_audit(
            entity_type="DECISION",
            entity_id=decision_id,
            action="VETOED" if decision == DecisionType.NO_TRADE else "CREATED",
            actor=actor,
            reason=", ".join(reason_codes) or decision.value,
            after=result,
        )

    return result
