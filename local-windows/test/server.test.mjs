import assert from "node:assert/strict";
import { test } from "node:test";
import { withServer, jsonRequest, setup } from "./test-server.mjs";

test("first-run setup hashes the admin credential, authenticates sessions, and gates SOC endpoints", async () => {
  await withServer(async (base, app) => {
    const health = await jsonRequest(base, "/api/healthz");
    assert.equal(health.data.status, "ok");
    assert.equal((await jsonRequest(base, "/api/auth/status")).data.needsSetup, true);
    assert.equal((await jsonRequest(base, "/api/soc/overview")).response.status, 401);

    const credentials = await setup(base);
    assert.equal(credentials.user.role, "admin");
    assert.match(credentials.cookie, /^ics_sentinel_session=/);
    const setCookie = (await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "operator", password: "local-passphrase-42" }) })).headers.get("set-cookie");
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    const account = app.store.auth.getUserByName("operator");
    assert.ok(account.password_salt);
    assert.notEqual(account.password_hash, "local-passphrase-42");
    assert.equal((await jsonRequest(base, "/api/soc/overview", { cookie: credentials.cookie })).data.dataMode, "simulated-lab");
    assert.equal((await jsonRequest(base, "/api/auth/status")).data.needsSetup, false);

    const logout = await jsonRequest(base, "/api/auth/logout", { cookie: credentials.cookie, method: "POST", body: {} });
    assert.equal(logout.response.status, 200);
    assert.equal((await jsonRequest(base, "/api/soc/overview", { cookie: credentials.cookie })).response.status, 401);
  });
});

test("weak setup passwords are rejected and repeated bad logins are rate limited", async () => {
  await withServer(async (base) => {
    const weak = await jsonRequest(base, "/api/auth/setup", { method: "POST", body: { username: "operator", password: "short" } });
    assert.equal(weak.response.status, 400);
    assert.equal((await jsonRequest(base, "/api/auth/status")).data.needsSetup, true);
    const { cookie } = await setup(base);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const bad = await jsonRequest(base, "/api/auth/login", { method: "POST", body: { username: "operator", password: "wrong-passphrase" } });
      assert.equal(bad.response.status, 401);
    }
    const limited = await jsonRequest(base, "/api/auth/login", { method: "POST", body: { username: "operator", password: "wrong-passphrase" } });
    assert.equal(limited.response.status, 429);
    const detected = await jsonRequest(base, "/api/soc/events?search=Repeated%20failed%20logins&limit=10", { cookie });
    const event = detected.data.items.find((item) => item.ruleName === "Repeated local login failures");
    assert.ok(event);
    assert.equal(event.origin, "sensor");
    assert.match(event.detail, /not an attacker attribution/);
  });
});

test("local SOC UI ships with restrictive security headers and the local API is not open", async () => {
  await withServer(async (base) => {
    const page = await fetch(base);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy"), /script-src 'self'/);
    assert.match(await page.text(), /ICS SENTINEL/);
    const script = await fetch(`${base}/js/main.js`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get("content-type"), /javascript/);
    assert.equal(script.headers.get("cache-control"), "no-cache");
    const stylesheet = await fetch(`${base}/styles.css`);
    assert.equal(stylesheet.status, 200);
    assert.match(stylesheet.headers.get("content-type"), /text\/css/);
    const uiSource = await script.text();
    assert.match(uiSource, /<button type="button"[^>]*id="sensor-toggle"/);
    assert.match(uiSource, /<button[^>]*type="submit"/);
    assert.match(uiSource, /Print \/ Save report as PDF/);
    assert.match(uiSource, /Event severity breakdown/);
    assert.match(uiSource, /does not independently validate event authenticity/);
    assert.match(uiSource, /addEventListener\("change", applyFilters\)/);
    assert.match(uiSource, /data-incident-status/);
    assert.match(uiSource, /data-incident-owner/);
    assert.match(uiSource, /#settings-interface.*addEventListener\("change"/s);
    assert.match(uiSource, /#sensor-select.*addEventListener\("change"/s);
    assert.match(uiSource, /closest\?\.\("button\[data-view\]"\)/);
    const protectedApi = await fetch(`${base}/api/sensors`);
    assert.equal(protectedApi.status, 401);
  });
});

test("event filters, triage writes, analyst identity, and simulation stay labeled", async () => {
  await withServer(async (base) => {
    const { cookie } = await setup(base);
    const filtered = await jsonRequest(base, "/api/soc/events?severity=high&origin=simulated&limit=1", { cookie });
    assert.equal(filtered.data.items.length, 1);
    assert.ok(filtered.data.total >= 1);
    if (filtered.data.total > 1) {
      const nextPage = await jsonRequest(base, "/api/soc/events?severity=high&origin=simulated&limit=1&offset=1", { cookie });
      assert.notEqual(nextPage.data.items[0].id, filtered.data.items[0].id);
    }
    const event = filtered.data.items[0];
    const incidentList = await jsonRequest(base, "/api/soc/incidents", { cookie });
    const incident = incidentList.data.items[0];
    const changedIncident = await jsonRequest(base, `/api/soc/incidents/${incident.id}`, {
      cookie, method: "PATCH", body: { status: "investigating", owner: "Local operator" },
    });
    assert.equal(changedIncident.response.status, 200);
    assert.equal(changedIncident.data.status, "investigating");
    assert.equal(changedIncident.data.owner, "Local operator");

    const updated = await jsonRequest(base, `/api/soc/events/${event.id}`, {
      cookie, method: "PATCH", body: { status: "acknowledged" },
    });
    assert.equal(updated.data.status, "acknowledged");
    const audit = await jsonRequest(base, "/api/soc/audit", { cookie });
    assert.ok(audit.data.some((entry) => entry.target === event.id && entry.actor === "operator"));

    const enabledResult = await jsonRequest(base, "/api/simulation/port-scan/run", { cookie, method: "POST", body: {} });
    assert.equal(enabledResult.data.simulated, true);
    assert.equal(enabledResult.data.generatedEvents[0].origin, "simulated");
    assert.match(enabledResult.data.generatedEvents[0].detail, /No packets or port scans were sent/);
    const networkFlows = await jsonRequest(base, "/api/soc/traffic", { cookie });
    assert.deepEqual(networkFlows.data, []);
  });
});

test("all navigation pages have working local API data and seeded detection rules can be updated", async () => {
  await withServer(async (base) => {
    const { cookie } = await setup(base);
    for (const route of [
      "/api/soc/overview",
      "/api/soc/events?limit=10",
      "/api/soc/incidents",
      "/api/soc/assets",
      "/api/network/interfaces",
      "/api/soc/telemetry?range=15m",
      "/api/soc/traffic",
      "/api/soc/audit",
    ]) {
      const result = await jsonRequest(base, route, { cookie });
      assert.equal(result.response.status, 200, `${route} should load`);
    }

    const rules = await jsonRequest(base, "/api/soc/rules", { cookie });
    assert.equal(rules.response.status, 200);
    assert.ok(rules.data.length >= 9, "training and live local detection rules should both be listed");
    assert.ok(rules.data.some((rule) => rule.id === "rule-local-login-burst"));
    assert.ok(rules.data.some((rule) => rule.id === "rule-network-spike" && Number.isFinite(rule.threshold)));

    const updated = await jsonRequest(base, "/api/soc/rules/rule-network-spike", {
      cookie,
      method: "PATCH",
      body: { enabled: false, threshold: 12345, severity: "medium" },
    });
    assert.equal(updated.response.status, 200);
    assert.equal(updated.data.threshold, 12345);
    assert.equal(updated.data.enabled, false);
    assert.equal(updated.data.severity, "medium");

    const saved = await jsonRequest(base, "/api/soc/rules", { cookie });
    const savedRule = saved.data.find((rule) => rule.id === "rule-network-spike");
    assert.equal(savedRule.threshold, 12345);
    assert.equal(savedRule.enabled, false);
    assert.equal(savedRule.severity, "medium");
  });
});

test("overview counts and severity aggregates cover the full database, not only the latest page", async () => {
  await withServer(async (base, app) => {
    const { cookie } = await setup(base);
    const timestamp = new Date().toISOString();
    for (let index = 0; index < 1005; index += 1) {
      app.store.events.add({
        id: `test-volume-${index}`,
        timestamp,
        severity: "low",
        category: "Test data",
        title: "Bounded volume test",
        description: "Generated for an aggregate-count test only.",
        sourceIp: "N/A",
        destinationIp: "N/A",
        asset: "Test fixture",
        protocol: "Test",
        status: "new",
        origin: "simulated",
        confidence: null,
        ruleName: "Test only",
        mitreTechnique: "Not classified",
        detail: "Test fixture.",
      });
    }
    const overview = await jsonRequest(base, "/api/soc/overview", { cookie });
    const cutoff = new Date(Date.now() - 86_400_000).toISOString();
    assert.equal(overview.data.events24h, app.store.events.countSince(cutoff));
    assert.ok(overview.data.severityCounts.find((item) => item.severity === "low").count >= 1005);
  });
});
