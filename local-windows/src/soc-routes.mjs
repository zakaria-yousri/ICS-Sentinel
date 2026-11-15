import { json, nowIso, safeInt, readJson, createAudit } from "./http-helpers.mjs";

function getOverview(store) {
  const assets = store.assets.list();
  const now = Date.now();
  const since = new Date(now - 86_400_000).toISOString();
  const eventStats = store.events.summarySince(since);
  const incidents = store.incidents.list();
  const severityValues = ["critical", "high", "medium", "low", "informational"];
  const severityCounts = severityValues.map((severity) => ({
    severity,
    count: eventStats.severityCounts[severity] ?? 0,
  }));
  const activeIncidents = incidents.filter((incident) => incident.status !== "resolved");
  const eventTrendStart = now - 86_400_000;
  const eventsTrend = Array.from({ length: 12 }, (_, index) => {
    const start = eventTrendStart + index * 2 * 60 * 60_000;
    const end = Math.min(now, start + 2 * 60 * 60_000);
    return {
      time: new Date(start).toISOString(),
      value: store.events.countBetween(new Date(start).toISOString(), new Date(end).toISOString()),
    };
  });
  return {
    dataMode: "simulated-lab",
    updatedAt: nowIso(),
    monitoredAssets: assets.length,
    onlineAssets: assets.filter((asset) => asset.status === "online").length,
    events24h: eventStats.total,
    openCritical: eventStats.openCritical,
    activeIncidents: activeIncidents.length,
    riskScore: Math.min(100, eventStats.openCritical * 18 + eventStats.openHigh * 8 + activeIncidents.length * 7),
    severityCounts,
    protocolCounts: eventStats.protocolCounts,
    eventsTrend,
  };
}

function getTelemetry(sensorEngine, range = "1h") {
  const safeRange = ["15m", "1h", "24h"].includes(range) ? range : "1h";
  const sensors = [
    ["temperature", "tank-temperature"],
    ["pressure", "line-pressure"],
    ["flow", "coolant-flow"],
  ];
  const histories = sensors.map(([field, id]) => [field, sensorEngine.history(id, safeRange) ?? []]);
  const timestamps = [...new Set(histories.flatMap(([, points]) => points.map((point) => point.timestamp)))].sort();
  const latest = new Map();
  const points = timestamps.map((timestamp) => {
    const point = { timestamp };
    for (const [field, readings] of histories) {
      for (const reading of readings) if (reading.timestamp <= timestamp) latest.set(field, reading);
      const reading = latest.get(field);
      point[field] = reading && Date.parse(timestamp) - Date.parse(reading.timestamp) < 3 * 60_000 ? reading.value : null;
    }
    return point;
  });
  return { range: safeRange, origin: "simulated", points };
}

function getFlows() {
  // Interface byte counters do not contain packet-flow identities or payload metadata.
  return [];
}

export async function handleSoc(req, res, url, store, services) {
  const { pathname, searchParams } = url;
  if (req.method === "GET" && pathname === "/api/soc/overview") {
    return json(res, 200, getOverview(store));
  }
  if (req.method === "GET" && pathname === "/api/soc/events") {
    const result = store.events.list({
      severity: searchParams.get("severity") ?? undefined,
      status: searchParams.get("status") ?? undefined,
      origin: searchParams.get("origin") ?? undefined,
      search: searchParams.get("search") ?? undefined,
      limit: safeInt(searchParams.get("limit"), 50, 1, 500),
      offset: safeInt(searchParams.get("offset"), 0, 0, 1_000_000),
    });
    return json(res, 200, result);
  }
  const eventMatch = pathname.match(/^\/api\/soc\/events\/([^/]+)$/);
  if (eventMatch && req.method === "GET") {
    const event = store.events.get(decodeURIComponent(eventMatch[1]));
    return event ? json(res, 200, event) : json(res, 404, { error: "Security event not found" });
  }
  if (eventMatch && req.method === "PATCH") {
    const body = await readJson(req);
    if (!["new", "acknowledged", "investigating", "closed"].includes(body.status)) {
      return json(res, 400, { error: "Invalid event status." });
    }
    const event = store.events.update(decodeURIComponent(eventMatch[1]), { status: body.status });
    if (!event) return json(res, 404, { error: "Security event not found" });
    createAudit(store, `Event marked ${body.status}`, event.id, req.user.username);
    return json(res, 200, event);
  }
  if (req.method === "GET" && pathname === "/api/soc/incidents") {
    return json(res, 200, { items: store.incidents.list() });
  }
  const incidentMatch = pathname.match(/^\/api\/soc\/incidents\/([^/]+)$/);
  if (incidentMatch && req.method === "PATCH") {
    const body = await readJson(req);
    const update = {};
    if (body.status !== undefined) {
      if (!["open", "investigating", "contained", "resolved"].includes(body.status)) {
        return json(res, 400, { error: "Invalid incident status." });
      }
      update.status = body.status;
    }
    if (body.owner !== undefined) {
      if (typeof body.owner !== "string" || body.owner.length > 100) return json(res, 400, { error: "Owner must be a string up to 100 characters." });
      update.owner = body.owner.trim();
    }
    if (!Object.keys(update).length) return json(res, 400, { error: "Provide a status or owner to update." });
    const incident = store.incidents.update(decodeURIComponent(incidentMatch[1]), update);
    if (!incident) return json(res, 404, { error: "Incident not found" });
    createAudit(store, `Incident updated · ${incident.status}`, incident.id, req.user.username);
    return json(res, 200, incident);
  }
  if (req.method === "GET" && pathname === "/api/soc/assets") {
    return json(res, 200, store.assets.list());
  }
  if (req.method === "GET" && pathname === "/api/soc/telemetry") {
    return json(res, 200, getTelemetry(services.sensorEngine, searchParams.get("range") ?? "1h"));
  }
  if (req.method === "GET" && pathname === "/api/soc/traffic") {
    return json(res, 200, getFlows());
  }
  if (req.method === "GET" && pathname === "/api/soc/rules") {
    return json(res, 200, store.rules.list());
  }
  const ruleMatch = pathname.match(/^\/api\/soc\/rules\/([^/]+)$/);
  if (ruleMatch && req.method === "PATCH") {
    const body = await readJson(req);
    const id = decodeURIComponent(ruleMatch[1]);
    let rule;
    try {
      rule = services.detection.configure(id, body);
    } catch (error) {
      return json(res, 400, { error: error.message });
    }
    if (!rule) return json(res, 404, { error: "Detection rule not found" });
    createAudit(store, "Updated detection rule", rule.id, req.user.username);
    return json(res, 200, rule);
  }
  if (req.method === "GET" && pathname === "/api/soc/audit") {
    return json(res, 200, store.audit.list(40));
  }
  return json(res, 404, { error: "API route not found." });
}
