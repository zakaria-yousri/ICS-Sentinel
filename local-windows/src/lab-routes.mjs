import { randomUUID } from "node:crypto";
import { sendModbusRequest } from "./modbus-lab.mjs";
import { runProtocolClient } from "./protocol-labs.mjs";
import { json, nowIso, readJson, createAudit } from "./http-helpers.mjs";

const scenarios = {
  "brute-force": {
    ruleId: "rule-auth-burst", severity: "high", category: "Credential access",
    title: "Simulated authentication burst on ENG-WS-01",
    description: "Eight controlled failed-login records were generated for triage practice.",
    sourceIp: "198.51.100.29", destinationIp: "10.20.1.50", asset: "ENG-WS-01",
    protocol: "SSH", confidence: 94, mitreTechnique: "T1110 · Brute Force",
    detail: "Local simulation only. The source uses RFC 5737 TEST-NET-2 documentation space; no login requests were sent to a host.",
  },
  "port-scan": {
    ruleId: "rule-port-sweep", severity: "high", category: "Discovery",
    title: "Simulated OT subnet port sweep",
    description: "A synthetic sequence of service probes crossed into the PLC zone.",
    sourceIp: "198.51.100.44", destinationIp: "10.20.3.21", asset: "PLC · Line 01",
    protocol: "TCP", confidence: 89, mitreTechnique: "T0846 · Remote System Discovery",
    detail: "Local simulation only. No packets or port scans were sent; the event represents a sample detection record.",
  },
  "suspicious-connection": {
    ruleId: "rule-new-peer", severity: "critical", category: "Unauthorized control",
    title: "Simulated unapproved Modbus connection",
    description: "A synthetic control-protocol request came from an unapproved engineering peer.",
    sourceIp: "10.20.1.50", destinationIp: "10.20.3.21", asset: "PLC · Line 01",
    protocol: "Modbus TCP", confidence: 92, mitreTechnique: "T0855 · Unauthorized Command Message",
    detail: "Local simulation only. No PLC was contacted and no register or controller state was changed.",
  },
  "malware-activity": {
    ruleId: "rule-beaconing", severity: "critical", category: "Potential malware",
    title: "Simulated possible beacon from HIST-01",
    description: "Synthetic periodic outbound DNS activity exceeded the historian baseline.",
    sourceIp: "10.20.2.15", destinationIp: "203.0.113.18", asset: "HIST-01",
    protocol: "DNS", confidence: 77, mitreTechnique: "T1071 · Application Layer Protocol",
    detail: "Local simulation only. Destination is RFC 5737 TEST-NET-3 documentation space; this is not a live threat-intelligence lookup.",
  },
};
export async function handleLab(req, res, url, store, services) {
  const { pathname } = url;
  if (pathname === "/api/modbus-lab/status" && req.method === "GET") {
    return json(res, 200, services.modbusLab.status());
  }
  if (pathname === "/api/modbus-lab/run" && req.method === "POST") {
    const { action } = await readJson(req);
    if (!["read", "allowed-write", "protected-write"].includes(action)) {
      return json(res, 400, { error: "Unknown Modbus lab action." });
    }
    const { port } = services.modbusLab.status();
    if (!port) return json(res, 503, { error: "The virtual PLC is offline." });
    if (action === "read") {
      return json(res, 200, await sendModbusRequest(port, 3, 0, 1));
    }
    if (action === "protected-write") {
      return json(res, 200, await sendModbusRequest(port, 6, 1, 0));
    }
    return json(res, 200, await sendModbusRequest(port, 6, 0, 65));
  }
  if (pathname === "/api/protocol-labs" && req.method === "GET") {
    return json(res, 200, {
      enip: services.protocolLabs.enip.status(),
      mqtt: services.protocolLabs.mqtt.status(),
    });
  }
  const protocolMatch = pathname.match(/^\/api\/protocol-labs\/(enip|mqtt)\/run$/);
  if (protocolMatch && req.method === "POST") {
    const protocol = protocolMatch[1];
    const { action } = await readJson(req);
    if (!["allowed", "blocked"].includes(action)) return json(res, 400, { error: "Unknown protocol operation." });
    const { port } = services.protocolLabs[protocol].status();
    if (!port) return json(res, 503, { error: "Protocol listener is offline." });
    return json(res, 200, await runProtocolClient(protocol, port, action));
  }
  const scenarioMatch = pathname.match(/^\/api\/simulation\/([^/]+)\/run$/);
  if (scenarioMatch && req.method === "POST") {
    const scenario = decodeURIComponent(scenarioMatch[1]);
    const definition = scenarios[scenario];
    if (!definition) return json(res, 400, { error: "Unknown simulation scenario." });
    const rule = store.rules.get(definition.ruleId);
    const detected = rule?.enabled ?? false;
    const eventId = randomUUID();
    const timestamp = nowIso();
    const event = {
      id: eventId, timestamp,
      severity: detected ? definition.severity : "informational",
      category: definition.category,
      title: detected ? definition.title : `Simulation observed · ${definition.category} rule is disabled`,
      description: definition.description,
      sourceIp: definition.sourceIp,
      destinationIp: definition.destinationIp,
      asset: definition.asset,
      protocol: definition.protocol,
      status: "new",
      origin: "simulated",
      confidence: detected ? definition.confidence : 35,
      ruleName: detected ? rule.name : "Detection rule disabled",
      mitreTechnique: detected ? definition.mitreTechnique : "Not classified · detection rule disabled",
      detail: definition.detail,
    };
    store.events.add(event);
    services.hub.publish("security-event", event);
    let createdIncidents = 0;
    if (detected && ["critical", "high"].includes(definition.severity)) {
      store.incidents.add({
        id: `inc-${randomUUID()}`,
        title: definition.title.replace("Simulated ", ""),
        severity: definition.severity,
        status: "open",
        owner: "Unassigned",
        summary: `${definition.description} This incident came from a local simulation; no production system was contacted.`,
        eventCount: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
        origin: "simulated",
      });
      store.rules.increment(definition.ruleId);
      createdIncidents = 1;
    }
    createAudit(store, `Simulated ${scenario.replaceAll("-", " ")} scenario`, eventId, "Simulation engine", "simulated");
    if (createdIncidents) createAudit(store, "Incident automatically opened", eventId, "Simulation engine", "simulated");
    return json(res, 201, { simulated: true, scenario, generatedEvents: [event], createdIncidents });
  }
  return json(res, 404, { error: "API route not found." });
}
