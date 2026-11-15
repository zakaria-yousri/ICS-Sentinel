import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openStore } from "./store.mjs";
import { AuthService } from "./auth.mjs";
import { NetworkMonitor } from "./network-monitor.mjs";
import { RealtimeHub, SecurityDetection } from "./security-detection.mjs";
import { createModbusLab, defaultModbusPort, modbusHost } from "./modbus-lab.mjs";
import { createProtocolLab, protocolPorts } from "./protocol-labs.mjs";
import { SensorEngine } from "./sensor-engine.mjs";

import { json, safeInt, nowIso } from "./http-helpers.mjs";
import { serveStatic } from "./static-files.mjs";
import { handleMonitoring } from "./monitoring-routes.mjs";
import { handleSoc } from "./soc-routes.mjs";
import { handleLab } from "./lab-routes.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.join(here, "..", ".env"));
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}

function handleApi(req, res, url, store, services) {
  const pathname = url.pathname;
  if (pathname.startsWith("/api/soc/")) return handleSoc(req, res, url, store, services);
  if (pathname.startsWith("/api/modbus-lab/") ||
      pathname.startsWith("/api/protocol-labs") ||
      pathname.startsWith("/api/simulation/")) {
    return handleLab(req, res, url, store, services);
  }
  return handleMonitoring(req, res, url, store, services);
}

export function createLocalApplication({
  databasePath = ":memory:",
  publicDir = path.join(here, "..", "public"),
  sessionTtlMs = safeInt(process.env.ICS_SENTINEL_SESSION_TTL_HOURS, 12, 1, 168) * 60 * 60 * 1000,
  startCollectors = true,
} = {}) {
  const store = openStore(databasePath);
  const hub = new RealtimeHub();
  const detection = new SecurityDetection(store, hub);
  const sensorEngine = new SensorEngine(store, { onSample: (sensor, reading) => detection.sensorSample(sensor, reading) });
  const networkMonitor = new NetworkMonitor(store, { onSample: (sample) => detection.networkSample(sample) });
  const auth = new AuthService(store, {
    sessionTtlMs,
    secureCookie: process.env.ICS_SENTINEL_COOKIE_SECURE === "1",
  });
  const modbusLab = createModbusLab((evidence) => {
    const eventId = randomUUID();
    const event = {
      id: eventId, timestamp: evidence.timestamp, severity: "high", category: "Unauthorized control",
      title: "Protected Modbus write blocked",
      description: "The lab PLC rejected a write to the pump-enable register.",
      sourceIp: evidence.sourceIp, destinationIp: evidence.destinationIp,
      asset: "Local virtual PLC", protocol: "Modbus TCP", status: "new", origin: "modbus-lab",
      ruleName: "Pump-enable register is read-only",
      detail: `FC 06 | Transaction ${evidence.transaction} | Unit ${evidence.unit} | Register ${evidence.register} | Attempted ${evidence.attemptedValue} | Pump register ${evidence.before} → ${evidence.after}`,
      evidence,
    };
    store.events.add(event);
    hub.publish("security-event", event);
  });
  function recordProtocolAlert(protocol, title, ruleName, evidence) {
    const event = {
      id: randomUUID(), timestamp: evidence.timestamp, severity: "medium", category: "Policy violation",
      title, description: evidence.detail, detail: evidence.detail,
      sourceIp: evidence.sourceIp, destinationIp: evidence.destinationIp,
      asset: "Local protocol lab", protocol, status: "new", origin: "protocol-lab",
      ruleName,
      evidence,
    };
    store.events.add(event);
    hub.publish("security-event", event);
  }

  const protocolLabs = {
    enip: createProtocolLab("enip", (evidence) => {
      recordProtocolAlert("EtherNet/IP", "Write to read-only CIP attribute blocked",
        "CIP Identity attribute is read-only", evidence);
    }),
    mqtt: createProtocolLab("mqtt", (evidence) => {
      recordProtocolAlert("MQTT", "MQTT subscription denied",
        "Only lab/temperature is subscribable", evidence);
    }),
  };
  const services = { auth, hub, sensorEngine, networkMonitor, detection, modbusLab, protocolLabs };
  const failures = new Map();
  if (startCollectors) {
    sensorEngine.startAll();
    networkMonitor.start(safeInt(process.env.ICS_SENTINEL_NETWORK_POLL_MS, 5000, 1000, 60_000));
  }
  const server = createServer(async (req, res) => {
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname.startsWith("/api/")) {
        const isPublic = [
          "/api/healthz", "/api/auth/status", "/api/auth/setup", "/api/auth/login",
        ].includes(url.pathname);
        if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers.origin) {
          try {
            if (new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, { error: "Cross-origin request denied." });
          } catch {
            return json(res, 403, { error: "Invalid request origin." });
          }
        }
        if (url.pathname === "/api/auth/login" && req.method === "POST") {
          const key = req.socket.remoteAddress ?? "local";
          const recent = (failures.get(key) ?? []).filter((time) => Date.now() - time < 15 * 60_000);
          if (recent.length >= 5) return json(res, 429, { error: "Too many login attempts. Wait 15 minutes and try again." });
          try {
            await handleApi(req, res, url, store, services);
            failures.delete(key);
            return;
          } catch (error) {
            recent.push(Date.now());
            failures.set(key, recent);
            services.detection.authenticationFailures({
              sourceIp: req.socket.remoteAddress,
              attempts: recent.length,
              timestamp: nowIso(),
            });
            return json(res, 401, { error: error instanceof Error ? error.message : "Sign-in failed." });
          }
        }
        if (!isPublic) {
          req.user = auth.authenticate(req.headers.cookie);
          if (!req.user) return json(res, 401, { error: "Authentication required." });
        }
        await handleApi(req, res, url, store, services);
      } else await serveStatic(req, res, url, publicDir);
    } catch (error) {
      if (!res.headersSent) json(res, error?.message?.includes("Initial administrator setup") ? 409 : 400, { error: error instanceof Error ? error.message : "Request failed." });
      else res.destroy();
    }
  });
  return {
    server, store, services,
    close: () => {
      modbusLab.close();
      for (const lab of Object.values(protocolLabs)) lab.close();
      sensorEngine.close();
      networkMonitor.close();
      if (server.listening) server.close();
      store.close();
    },
  };
}

async function start() {
  const defaultDataDir = process.platform === "win32"
    ? path.join(process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local"), "ICSSentinel", "data")
    : path.join(homedir(), ".ics-sentinel");
  const dataDir = process.env.ICS_SENTINEL_DATA_DIR || defaultDataDir;
  mkdirSync(dataDir, { recursive: true });
  const databasePath = path.join(dataDir, "ics-sentinel.sqlite");
  const publicDir = process.env.ICS_SENTINEL_PUBLIC_DIR || path.join(here, "..", "public");
  try {
    await access(path.join(publicDir, "index.html"));
  } catch {
    throw new Error(`Bundled UI not found at ${publicDir}. Restore the local-windows/public folder from the ZIP.`);
  }
  const { server, close, services } = createLocalApplication({ databasePath, publicDir });
  const modbusPort = safeInt(process.env.ICS_SENTINEL_MODBUS_PORT || defaultModbusPort, defaultModbusPort, 1, 65535);
  try {
    await services.modbusLab.listen(modbusPort);
  } catch (error) {
    close();
    throw new Error(`Could not listen on ${modbusHost}:${modbusPort} for Modbus: ${error.message}`);
  }
  for (const [key, lab] of Object.entries(services.protocolLabs)) {
    const port = safeInt(process.env[`ICS_SENTINEL_${key.toUpperCase()}_PORT`] || protocolPorts[key], protocolPorts[key], 1, 65535);
    try {
      await lab.listen(port);
      console.log(`${key.toUpperCase()} lab: 127.0.0.1:${port}`);
    } catch (error) {
      console.error(`${key.toUpperCase()} lab unavailable on port ${port}: ${error.message}`);
    }
  }
  const host = process.env.ICS_SENTINEL_HOST || "127.0.0.1";
  const port = safeInt(process.env.ICS_SENTINEL_PORT, 4173, 1, 65535);
  server.once("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.error(`Port ${port} is already in use. ICS Sentinel may already be running; open http://${host}:${port} or close the other server window.`);
    } else {
      console.error(`Could not start the local server: ${error.message}`);
    }
    close();
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    console.log(`ICS Sentinel local lab listening at http://${host}:${port}`);
    console.log(`SQLite data: ${databasePath}`);
    console.log(`Virtual PLC (Modbus TCP): ${modbusHost}:${modbusPort}`);
  });
  const stop = () => {
    close();
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
