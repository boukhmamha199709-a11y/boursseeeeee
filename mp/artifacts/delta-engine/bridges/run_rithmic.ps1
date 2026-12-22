# PowerShell launcher for Rithmic bridge (Windows)
#
# IMPORTANT: Do NOT commit this file with real credentials.
# Edit the values below, then run from PowerShell:
#
#     .\run_rithmic.ps1
#
# Or set the env vars in your shell first and then run rithmic_bridge.py directly.

# ── Credentials ───────────────────────────────────────────────────────
$env:RITHMIC_USERNAME      = "your@email.com"
$env:RITHMIC_PASSWORD      = "your-password"

# ── Connection ────────────────────────────────────────────────────────
$env:RITHMIC_SYSTEM        = "Rithmic Test"
$env:RITHMIC_GATEWAY       = "rituz00100.rithmic.com:443"
$env:RITHMIC_APP_NAME      = "R | Trader Pro"
$env:RITHMIC_APP_VERSION   = "1.0"

# ── Contract to subscribe ─────────────────────────────────────────────
$env:RITHMIC_SYMBOL        = "GC"           # product code (label only)
$env:RITHMIC_EXCHANGE      = "COMEX"
$env:RITHMIC_SECURITY_CODE = "0GCM6"        # actual contract — June 2026 gold

# ── Where to forward ticks ────────────────────────────────────────────
# Local engine (when running on same machine):
# $env:BRIDGE_ENDPOINT = "http://localhost:8001/delta/tick"
#
# Replit deployment (after you publish):
$env:BRIDGE_ENDPOINT       = "https://YOUR-DEPLOYMENT.replit.app/api/delta/tick"

# ── Run ───────────────────────────────────────────────────────────────
python rithmic_bridge.py
