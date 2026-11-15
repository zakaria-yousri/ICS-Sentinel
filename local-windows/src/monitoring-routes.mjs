import { json, safeInt, readJson, startSse, sendSse, createAudit } from "./http-helpers.mjs";

export async function handleMonitoring(req, res, url, store, services) {
  const { pathname, searchParams } = url;
  if (req.method === "GET" && pathname === "/api/healthz") {
    return json(res, 200, { status: "ok" });
  }
  if (req.method === "GET" && pathname === "/api/auth/status") {
    return json(res, 200, services.auth.setupStatus());
  }
  if (req.method === "POST" && pathname === "/api/auth/setup") {
    const body = await readJson(req);
    const session = services.auth.setup(body);
    createAudit(store, "Initial administrator account created", session.user.id, session.user.username);
    res.setHeader("set-cookie", session.cookie);
    return json(res, 201, { user: session.user });
  }
  if (req.method === "POST" && pathname === "/api/auth/login") {
    const body = await readJson(req);
    const session = services.auth.login(body);
    createAudit(store, "User signed in", session.user.id, session.user.username);
    res.setHeader("set-cookie", session.cookie);
    return json(res, 200, { user: session.user });
  }
  if (req.method === "POST" && pathname === "/api/auth/logout") {
    createAudit(store, "User signed out", req.user.id, req.user.username);
    services.auth.logout(req.headers.cookie);
    res.setHeader("set-cookie", services.auth.clearCookie());
    return json(res, 200, { ok: true });
  }
  if (req.method === "GET" && pathname === "/api/auth/me") {
    return json(res, 200, { user: req.user });
  }
  if (req.method === "GET" && pathname === "/api/events/stream") {
    startSse(res);
    const unsubscribe = services.hub.subscribe(({ type, data }) => sendSse(res, type, data));
    const heartbeat = setInterval(() => res.write(": keepalive\n\n"), 20_000);
    res.on("close", () => { clearInterval(heartbeat); unsubscribe(); });
    return;
  }
  if (req.method === "GET" && pathname === "/api/sensors") {
    return json(res, 200, { items: services.sensorEngine.list(), origin: "simulated" });
  }
  const sensorStreamMatch = pathname.match(/^\/api\/sensors\/([^/]+)\/stream$/);
  if (sensorStreamMatch && req.method === "GET") {
    const id = decodeURIComponent(sensorStreamMatch[1]);
    const sensor = services.sensorEngine.get(id);
    if (!sensor) return json(res, 404, { error: "Sensor not found." });
    startSse(res);
    if (sensor.latest) sendSse(res, "reading", sensor.latest);
    const unsubscribe = services.sensorEngine.subscribe(id, (reading) => sendSse(res, "reading", reading));
    const heartbeat = setInterval(() => res.write(": keepalive\n\n"), 20_000);
    res.on("close", () => { clearInterval(heartbeat); unsubscribe(); });
    return;
  }
  const sensorHistoryMatch = pathname.match(/^\/api\/sensors\/([^/]+)\/readings$/);
  if (sensorHistoryMatch && req.method === "GET") {
    const id = decodeURIComponent(sensorHistoryMatch[1]);
    const points = services.sensorEngine.history(id, searchParams.get("range") ?? "1h");
    if (!points) return json(res, 404, { error: "Sensor not found." });
    return json(res, 200, {
      sensor: services.sensorEngine.get(id),
      statistics: services.sensorEngine.statistics(id, searchParams.get("range") ?? "1h"),
      points,
      origin: "simulated",
    });
  }
  const sensorConfigMatch = pathname.match(/^\/api\/sensors\/([^/]+)$/);
  if (sensorConfigMatch && req.method === "PATCH") {
    const body = await readJson(req);
    const updated = services.sensorEngine.update(decodeURIComponent(sensorConfigMatch[1]), body);
    if (!updated) return json(res, 404, { error: "Sensor not found." });
    createAudit(store, "Sensor model configuration updated", updated.id, req.user.username);
    return json(res, 200, updated);
  }
  const sensorControlMatch = pathname.match(/^\/api\/sensors\/([^/]+)\/control$/);
  if (sensorControlMatch && req.method === "POST") {
    const body = await readJson(req);
    const id = decodeURIComponent(sensorControlMatch[1]);
    const actions = { start: "start", resume: "start", pause: "pause", stop: "stop" };
    if (!actions[body.action]) return json(res, 400, { error: "Action must be start, resume, pause, or stop." });
    const updated = services.sensorEngine[actions[body.action]](id);
    if (!updated) return json(res, 404, { error: "Sensor not found." });
    createAudit(store, `Virtual sensor ${body.action}`, id, req.user.username);
    return json(res, 200, updated);
  }
  const sensorResetMatch = pathname.match(/^\/api\/sensors\/([^/]+)\/reset$/);
  if (sensorResetMatch && req.method === "POST") {
    const id = decodeURIComponent(sensorResetMatch[1]);
    if (!services.sensorEngine.get(id)) return json(res, 404, { error: "Sensor not found." });
    createAudit(store, "Sensor graph view reset · historical readings preserved", id, req.user.username);
    return json(res, 200, { reset: true, historyPreserved: true, points: services.sensorEngine.history(id, "15m") });
  }
  if (req.method === "GET" && pathname === "/api/network/interfaces") {
    return json(res, 200, await services.networkMonitor.interfaces());
  }
  if (req.method === "POST" && pathname === "/api/network/interface") {
    const body = await readJson(req);
    try {
      const result = await services.networkMonitor.select(body.name);
      createAudit(store, "Network interface selected", body.name, req.user.username);
      return json(res, 200, result);
    } catch (error) {
      return json(res, 400, { error: error.message });
    }
  }
  if (req.method === "GET" && pathname === "/api/network/metrics") {
    const name = searchParams.get("interface") ?? await services.networkMonitor.selected();
    const latest = await services.networkMonitor.sample(name);
    return json(res, 200, { current: latest, history: services.networkMonitor.history(name, safeInt(searchParams.get("limit"), 120, 1, 1000)) });
  }
  return json(res, 404, { error: "API route not found." });
}
