"""
Macro Layers Engine
Fetches data for all 15 institutional gold trading layers
Source: Yahoo Finance v8/finance/chart (works for futures, indices, ETFs, stocks)
"""
import time
import json
import threading
import urllib.request
import io
import csv
from datetime import datetime, timezone
from typing import Optional

# ── Cache ─────────────────────────────────────────────────────────────────
_cache: dict = {}
_cache_lock = threading.Lock()

CACHE_TTL     = 300   # 5 minutes for market data
COT_CACHE_TTL = 3600 * 4  # COT is weekly, cache 4 hours


def _get_cache(key: str, ttl: int = CACHE_TTL) -> Optional[dict]:
    with _cache_lock:
        entry = _cache.get(key)
        if entry and time.time() - entry["ts"] < ttl:
            return entry["data"]
    return None


def _set_cache(key: str, data, ttl: int = CACHE_TTL):
    with _cache_lock:
        _cache[key] = {"ts": time.time(), "data": data, "ttl": ttl}


# ── Yahoo Finance v8/chart (sole source) ──────────────────────────────────
def _get_quote(symbol: str) -> Optional[dict]:
    """Fetch real-time quote via Yahoo Finance v8/finance/chart meta."""
    cache_key = f"yc:{symbol}"
    cached = _get_cache(cache_key)
    if cached is not None:
        return cached
    try:
        encoded = urllib.request.quote(symbol, safe="")
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{encoded}?interval=1m&range=1d"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=6) as r:
            data = json.loads(r.read())
        meta = data.get("chart", {}).get("result", [{}])[0].get("meta", {})
        current_p = float(meta.get("regularMarketPrice") or 0)
        if current_p <= 0:
            return None
        prev_p = float(meta.get("chartPreviousClose") or meta.get("previousClose") or current_p)
        change = current_p - prev_p
        change_pct = (change / prev_p * 100) if prev_p else 0
        out = {
            "price":      round(current_p, 4),
            "prev":       round(prev_p, 4),
            "change":     round(change, 4),
            "change_pct": round(change_pct, 4),
            "volume":     0,
        }
        _set_cache(cache_key, out)
        return out
    except Exception:
        return None


def _yahoo_batch(symbols: list) -> dict:
    """Fetch multiple quotes via Yahoo v8/chart, in parallel."""
    import concurrent.futures
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        futures = {sym: ex.submit(_get_quote, sym) for sym in symbols}
        return {sym: fut.result() for sym, fut in futures.items()}


# ── CFTC COT Data ──────────────────────────────────────────────────────────
def _fetch_cot() -> Optional[dict]:
    cached = _get_cache("cot", COT_CACHE_TTL)
    if cached is not None:
        return cached
    try:
        url = "https://www.cftc.gov/dea/newcot/f_all.txt"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=12) as r:
            content = r.read().decode("latin-1")
        reader = csv.DictReader(io.StringIO(content))
        for row in reader:
            name = row.get("Market_and_Exchange_Names", "").upper()
            if "GOLD" in name and "COMEX" in name:
                def safe_int(k):
                    try:
                        return int(str(row.get(k, "0")).replace(",", "").strip() or "0")
                    except Exception:
                        return 0
                nc_long   = safe_int("NonComm_Positions_Long_All")
                nc_short  = safe_int("NonComm_Positions_Short_All")
                c_long    = safe_int("Comm_Positions_Long_All")
                c_short   = safe_int("Comm_Positions_Short_All")
                oi        = safe_int("Open_Interest_All")
                net_nc    = nc_long - nc_short
                chng_nc   = safe_int("Change_in_NonComm_Long_All") - safe_int("Change_in_NonComm_Short_All")
                result = {
                    "report_date":     row.get("As_of_Date_In_Form_YYMMDD", "N/A"),
                    "non_comm_long":   nc_long,
                    "non_comm_short":  nc_short,
                    "non_comm_net":    net_nc,
                    "non_comm_change": chng_nc,
                    "comm_long":       c_long,
                    "comm_short":      c_short,
                    "open_interest":   oi,
                    "positioning": (
                        "bullish" if net_nc > 150_000 else
                        "neutral" if net_nc > 80_000  else "bearish"
                    ),
                    "crowded":  abs(net_nc) > 200_000,
                    "smart_money_net": c_long - c_short,
                }
                _set_cache("cot", result, COT_CACHE_TTL)
                return result
        return None
    except Exception:
        return None


# ── Session Timing ─────────────────────────────────────────────────────────
def _get_session_info() -> dict:
    now_utc = datetime.now(timezone.utc)
    month = now_utc.month
    is_dst = 3 <= month <= 11
    offset = -4 if is_dst else -5
    est_h = (now_utc.hour + offset) % 24
    est_m = now_utc.minute

    sessions = []
    if 3 <= est_h < 12:
        sessions.append("London")
    if 8 <= est_h < 17:
        sessions.append("New York")
    comex_open = est_h == 8 and est_m >= 20 or 9 <= est_h < 13 or (est_h == 13 and est_m < 30)
    if comex_open:
        sessions.append("COMEX")

    def mins_to_next(th, tm=0):
        curr = est_h * 60 + est_m
        tgt  = th * 60 + tm
        diff = tgt - curr
        return diff + 1440 if diff <= 0 else diff

    events = [
        {"name": "London Open",  "name_ar": "فتح لندن",     "mins_away": mins_to_next(3)},
        {"name": "NY Open",      "name_ar": "فتح نيويورك",  "mins_away": mins_to_next(8)},
        {"name": "COMEX Open",   "name_ar": "فتح COMEX",    "mins_away": mins_to_next(8, 20)},
        {"name": "NY AM Fix",    "name_ar": "تثبيت الصباح", "mins_away": mins_to_next(10, 0)},
        {"name": "COMEX Close",  "name_ar": "إغلاق COMEX",  "mins_away": mins_to_next(13, 30)},
        {"name": "NY PM Fix",    "name_ar": "تثبيت المساء", "mins_away": mins_to_next(15, 0)},
        {"name": "NY Close",     "name_ar": "إغلاق نيويورك","mins_away": mins_to_next(17)},
    ]
    events.sort(key=lambda x: x["mins_away"])

    power_hour = (8 <= est_h < 9) or (12 <= est_h < 14)
    return {
        "est_hour":       est_h,
        "est_min":        est_m,
        "active_sessions": sessions,
        "next_event":     events[0],
        "upcoming_events": events[:4],
        "is_power_hour":  power_hour,
        "is_ny_fix_window": (est_h == 9 and est_m >= 55) or (est_h == 10 and est_m < 5),
    }


# ── Main Fetch ─────────────────────────────────────────────────────────────
def fetch_all_layers() -> dict:
    cached = _get_cache("all_layers", 240)
    if cached is not None:
        return cached

    symbols = [
        "^TNX",      # US 10Y Treasury
        "^FVX",      # US 5Y Treasury
        "^IRX",      # US 13-week T-bill (short-rate proxy)
        "^GVZ",      # Gold Volatility Index
        "^VIX",      # VIX
        "^GSPC",     # S&P 500
        "TIP",       # TIPS ETF (inflation / real yield proxy)
        "TLT",       # 20Y Treasury Bond ETF
        "HYG",       # High Yield Corp Bond ETF
        "IEF",       # 7-10Y Treasury
        "GLD",       # SPDR Gold ETF
        "IAU",       # iShares Gold ETF
        "SLV",       # Silver ETF
        "CL=F",      # Crude Oil Futures
        "HG=F",      # Copper Futures
        "PL=F",      # Platinum Futures
        "NG=F",      # Natural Gas Futures
        "GDX",       # Gold Miners ETF
        "DX-Y.NYB",  # US Dollar Index
        "GC=F",      # Gold Futures
        "SI=F",      # Silver Futures
        "GDXJ",      # Junior Gold Miners
    ]

    import concurrent.futures
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        q_fut   = ex.submit(_yahoo_batch, symbols)
        cot_fut = ex.submit(_fetch_cot)
        quotes  = q_fut.result()
        cot     = cot_fut.result()

    session = _get_session_info()

    def p(sym, default=0.0):  return (quotes.get(sym) or {}).get("price", default)
    def c(sym, default=0.0):  return (quotes.get(sym) or {}).get("change_pct", default)
    def ok(sym):               return quotes.get(sym) is not None

    # ── Layer 1: Dollar & Yield Engine ───────────────────────────────────
    us10y     = p("^TNX", 4.5)
    us5y      = p("^FVX", 4.0)
    us2y      = p("^IRX", 5.0)     # 13W as short-rate proxy
    dxy       = p("DX-Y.NYB", 104)
    dxy_chg   = c("DX-Y.NYB")
    us10y_chg = c("^TNX")
    tip_chg   = c("TIP")
    yield_curve = round(us10y - us2y, 3)   # inverted when < 0
    real_yield  = round(us10y - (tip_chg * 2 + 2.5), 2)  # rough proxy

    layer1 = {
        "us10y":       round(us10y, 3),
        "us10y_change": round(us10y_chg, 3),
        "us5y":        round(us5y, 3),
        "us2y_proxy":  round(us2y, 3),
        "yield_curve": yield_curve,
        "real_yield":  real_yield,
        "dxy":         round(dxy, 2),
        "dxy_change":  round(dxy_chg, 2),
        "inverted":    yield_curve < 0,
        "signal": (
            "bullish" if dxy_chg < -0.2 and us10y_chg < 0   else
            "bearish" if dxy_chg >  0.2 and us10y_chg > 0   else "neutral"
        ),
    }

    # ── Layer 2: Global Liquidity ─────────────────────────────────────────
    tlt_chg = c("TLT")
    spx_chg = c("^GSPC")
    ief_chg = c("IEF")
    liq_sig = (
        "expanding"   if tlt_chg >  0.2 and spx_chg > 0 else
        "contracting" if tlt_chg < -0.3                  else "neutral"
    )
    layer2 = {
        "tlt_change":   round(tlt_chg, 2),
        "ief_change":   round(ief_chg, 2),
        "spx_change":   round(spx_chg, 2),
        "signal":       liq_sig,
        "risk_mode": (
            "risk_on"  if spx_chg >  0.3 else
            "risk_off" if spx_chg < -0.5  else "neutral"
        ),
        "gold_positive": liq_sig == "expanding",
    }

    # ── Layer 3: Volatility Regime ────────────────────────────────────────
    gvz     = p("^GVZ", 15)
    vix     = p("^VIX", 20)
    gvz_chg = c("^GVZ")
    vol_regime = (
        "panic"  if gvz > 30 or vix > 35 else
        "high"   if gvz > 20 or vix > 25 else
        "normal" if gvz > 12              else "low"
    )
    layer3 = {
        "gvz":        round(gvz, 2),
        "gvz_change": round(gvz_chg, 2),
        "vix":        round(vix, 2),
        "regime":     vol_regime,
        "expanding":  gvz_chg >  5,
        "compressing": gvz_chg < -5,
        "gold_response": (
            "strong_move_expected" if vol_regime == "low" else
            "volatile"             if vol_regime in ("panic", "high") else "normal"
        ),
    }

    # ── Layer 7: Positioning (COT) ────────────────────────────────────────
    layer7 = cot or {
        "report_date":     "N/A",
        "non_comm_long":   0,
        "non_comm_short":  0,
        "non_comm_net":    0,
        "non_comm_change": 0,
        "comm_long":       0,
        "comm_short":      0,
        "open_interest":   0,
        "positioning":     "unknown",
        "crowded":         False,
        "smart_money_net": 0,
    }

    # ── Layer 8: Central Bank Flow (WGC estimates, updated quarterly) ─────
    layer8 = {
        "annual_demand_t":  1037,
        "top_buyers":       ["China", "India", "Turkey", "Poland", "Czech Republic"],
        "china_active":     True,
        "trend":            "accumulation",
        "dedollarization":  True,
        "signal":           "bullish",
        "note_ar":          "بيانات تقديرية من مجلس الذهب العالمي — تحديث ربع سنوي",
    }

    # ── Layer 9: Physical vs Paper ────────────────────────────────────────
    gld_chg = c("GLD")
    iau_chg = c("IAU")
    etf_sig = (
        "inflows"  if gld_chg >  0.3 and iau_chg >  0.3 else
        "outflows" if gld_chg < -0.3 and iau_chg < -0.3 else "neutral"
    )
    layer9 = {
        "gld_change":  round(gld_chg, 2),
        "iau_change":  round(iau_chg, 2),
        "etf_flows":   etf_sig,
        "signal": (
            "bullish" if etf_sig == "inflows"  else
            "bearish" if etf_sig == "outflows" else "neutral"
        ),
    }

    # ── Layer 10: Crisis & Stress Engine ─────────────────────────────────
    hyg_chg = c("HYG")
    credit_stress = (
        "high"   if hyg_chg < -1.0 and vix > 25 else
        "medium" if hyg_chg < -0.3 or vix > 20   else "low"
    )
    layer10 = {
        "hyg_change":    round(hyg_chg, 2),
        "vix":           round(vix, 2),
        "credit_stress": credit_stress,
        "signal": (
            "bullish_gold" if credit_stress == "high"   else
            "neutral"      if credit_stress == "medium" else "bearish_gold"
        ),
    }

    # ── Layer 11: Commodity Correlations ──────────────────────────────────
    oil_chg  = c("CL=F")
    cu_chg   = c("HG=F")
    pl_chg   = c("PL=F")
    ng_chg   = c("NG=F")
    ag_chg   = c("SI=F")
    slv_chg  = c("SLV")
    gc_chg   = c("GC=F")
    layer11 = {
        "gold_change":   round(gc_chg, 2),
        "silver_change": round(ag_chg, 2),
        "oil_change":    round(oil_chg, 2),
        "copper_change": round(cu_chg, 2),
        "platinum_chg":  round(pl_chg, 2),
        "natgas_change": round(ng_chg, 2),
        "commodities": {
            "oil":      {"price": round(p("CL=F"), 2),  "change": round(oil_chg, 2)},
            "copper":   {"price": round(p("HG=F"), 4),  "change": round(cu_chg, 2)},
            "platinum": {"price": round(p("PL=F"), 2),  "change": round(pl_chg, 2)},
            "silver":   {"price": round(p("SI=F"), 3),  "change": round(ag_chg, 2)},
            "natgas":   {"price": round(p("NG=F"), 3),  "change": round(ng_chg, 2)},
        },
        "risk_mode": (
            "risk_on"  if cu_chg >  0.5 and oil_chg >  0 else
            "risk_off" if cu_chg < -0.5 and oil_chg <  0 else "neutral"
        ),
        "gold_outperforming_silver": gc_chg > ag_chg,
        "gold_outperforming_oil":    gc_chg > oil_chg,
    }

    # ── Layer 12: CTA & Quant Flow ────────────────────────────────────────
    gdx_chg  = c("GDX")
    gdxj_chg = c("GDXJ")
    momentum = round(gc_chg * 0.4 + gdx_chg * 0.3 + ag_chg * 0.2 - dxy_chg * 0.1, 2)
    layer12 = {
        "momentum_score":    momentum,
        "gdx_change":        round(gdx_chg, 2),
        "gdxj_change":       round(gdxj_chg, 2),
        "momentum_regime": (
            "strong_trend" if abs(momentum) > 2  else
            "trending"     if abs(momentum) > 0.5 else "ranging"
        ),
        "cta_bias": (
            "long"    if momentum >  0.5 else
            "short"   if momentum < -0.5 else "neutral"
        ),
        "signal": (
            "bullish" if momentum >  1 else
            "bearish" if momentum < -1 else "neutral"
        ),
        "miners_leading": gdx_chg > gc_chg,
    }

    # ── Layer 0: Macro Narrative Engine ───────────────────────────────────
    bullish_signals = sum([
        layer1["signal"] == "bullish",
        layer2["gold_positive"],
        vol_regime in ("panic", "high"),
        layer7.get("positioning") == "bullish",
        layer8["signal"] == "bullish",
        layer9["signal"] == "bullish",
        layer10["signal"] == "bullish_gold",
        layer11["risk_mode"] == "risk_off",
        layer12["cta_bias"] == "long",
    ])
    bearish_signals = sum([
        layer1["signal"] == "bearish",
        not layer2["gold_positive"],
        layer7.get("positioning") == "bearish",
        layer9["signal"] == "bearish",
        layer10["signal"] == "bearish_gold",
        layer11["risk_mode"] == "risk_on",
        layer12["cta_bias"] == "short",
    ])
    narrative_regime = (
        "fear_mode"      if credit_stress == "high" and vix > 25   else
        "inflation_mode" if real_yield < 0                          else
        "risk_on"        if spx_chg > 0.5                           else
        "risk_off"       if spx_chg < -0.5                          else
        "dollar_driven"  if abs(dxy_chg) > 0.4                      else "neutral"
    )
    layer0 = {
        "regime":          narrative_regime,
        "bullish_signals": bullish_signals,
        "bearish_signals": bearish_signals,
        "overall_bias": (
            "bullish" if bullish_signals > bearish_signals + 1 else
            "bearish" if bearish_signals > bullish_signals + 1 else "neutral"
        ),
        "fed_stance": (
            "dovish"  if us10y_chg < -0.02 else
            "hawkish" if us10y_chg >  0.02 else "neutral"
        ),
        "risk_appetite":   layer2["risk_mode"],
    }

    result = {
        "layer0_narrative":    layer0,
        "layer1_yields":       layer1,
        "layer2_liquidity":    layer2,
        "layer3_volatility":   layer3,
        "layer7_positioning":  layer7,
        "layer8_central_banks": layer8,
        "layer9_physical":     layer9,
        "layer10_stress":      layer10,
        "layer11_correlations": layer11,
        "layer12_cta":         layer12,
        "layer13_session":     session,
        "fetched_at":          time.time(),
    }
    _set_cache("all_layers", result, 240)
    return result
