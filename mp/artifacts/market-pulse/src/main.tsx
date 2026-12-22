import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

if (!import.meta.env.PROD || import.meta.env.VITE_API_MODE === "demo") {
  const originalFetch = window.fetch.bind(window);
  const demoResponses = (await import("../vite.mock-api")).responses;

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(requestUrl, window.location.origin);
    if (url.pathname.includes("/api/") || url.pathname.endsWith("/api")) {
      const method = (init?.method ?? (typeof input !== "string" && !(input instanceof URL) ? input.method : "GET")).toUpperCase();
      const apiPath = url.pathname.replace(/^.*\/api/, "/api");
      let payload = demoResponses[`${method} ${apiPath}`];
      if (!payload && apiPath.includes("/v1/decisions/") && apiPath.endsWith("/latest")) {
        payload = {
          decision: "WAIT",
          direction: "NEUTRAL",
          instrument: "Demo",
          scenario: "DEMO",
          data_quality: { status: "DEMO" },
          event_gate: { status: "DEMO" },
          provenance: { provider_id: "demo", observation_type: "simulated", data_mode: "demo", as_of: new Date().toISOString() },
        };
      } else if (!payload && apiPath === "/api/quant/state") {
        const symbolState = { session: "demo", spot: null, vwap: null, poc: null, vah: null, val: null, cvd: null, bar_delta: null, latest_block: null, gex: null, options: null };
        payload = {
          updated_at: new Date().toISOString(),
          health: { SIP: { status: "demo" }, OPRA: { status: "demo" } },
          symbols: { SPY: symbolState, QQQ: { ...symbolState }, IWM: { ...symbolState } },
          breadth: {},
          macro: {},
          demo_mode: true,
        };
      } else if (!payload) {
        payload = { demo_mode: true, unavailable: true, message: `Demo response not implemented for ${method} ${apiPath}` };
      }
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json", "X-Data-Mode": "demo" },
      });
    }
    return originalFetch(input, init);
  };
}

createRoot(document.getElementById("root")!).render(<App />);
