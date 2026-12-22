import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import app from "./app";
import { logger } from "./lib/logger";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

function findDeltaDir(): string | null {
  const candidates = [
    path.resolve(process.cwd(), "artifacts/delta-engine"),
    path.resolve(process.cwd(), "../delta-engine"),
    "/home/runner/workspace/artifacts/delta-engine",
    "/home/runner/artifacts/delta-engine",
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, "main.py"))) return c;
  }
  return null;
}

function findPython(): string {
  if (process.env["PYTHON_BIN"]) return process.env["PYTHON_BIN"];
  const candidates = [
    "/home/runner/workspace/.pythonlibs/bin/python3",
    "/home/runner/.pythonlibs/bin/python3",
    "/nix/store/python3",
    "python3",
  ];
  for (const c of candidates) {
    if (c === "python3" || fs.existsSync(c)) return c;
  }
  return "python3";
}

function startDeltaEngine() {
  const deltaDir = findDeltaDir();
  if (!deltaDir) {
    logger.error("Delta Engine directory not found — skipping");
    return;
  }
  const pythonBin = findPython();

  logger.info({ deltaDir, pythonBin }, "Starting Delta Engine subprocess");

  const proc = spawn(pythonBin, ["main.py"], {
    cwd: deltaDir,
    env: { ...process.env, DELTA_PORT: "8001" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  proc.on("error", (err) => {
    logger.error({ err: err.message }, "Failed to spawn Delta Engine");
  });

  proc.stdout.on("data", (d) =>
    logger.info({ src: "delta-engine" }, d.toString().trim()),
  );
  proc.stderr.on("data", (d) =>
    logger.warn({ src: "delta-engine" }, d.toString().trim()),
  );
  proc.on("exit", (code) => {
    logger.error({ code }, "Delta Engine exited — restarting in 5s");
    setTimeout(startDeltaEngine, 5000);
  });
}

if (process.env["DISABLE_DELTA_ENGINE"] !== "1") {
  startDeltaEngine();
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
});
