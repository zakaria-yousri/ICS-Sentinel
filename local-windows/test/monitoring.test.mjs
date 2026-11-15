import assert from "node:assert/strict";
import { test } from "node:test";
import { withServer, jsonRequest, setup } from "./test-server.mjs";

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.mjs";

test("server-side virtual sensors persist timestamped samples and stream them over SSE", async () => {
  await withServer(async (base) => {
    const { cookie } = await setup(base);
    const sensor = await jsonRequest(base, "/api/sensors", { cookie });
    assert.ok(sensor.data.items.length >= 3);
    const id = "tank-temperature";
    const config = await jsonRequest(base, `/api/sensors/${id}`, { cookie, method: "PATCH", body: { sampleMs: 250 } });
    assert.equal(config.data.sampleMs, 250);
    await jsonRequest(base, `/api/sensors/${id}/control`, { cookie, method: "POST", body: { action: "start" } });
    const history = await jsonRequest(base, `/api/sensors/${id}/readings?range=15m`, { cookie });
    assert.ok(history.data.points.length >= 1);
    assert.equal(history.data.points.at(-1).origin, "simulated");
    assert.ok(Date.parse(history.data.points.at(-1).timestamp));
    assert.equal(history.data.statistics.count, history.data.points.length);
    assert.ok(history.data.statistics.average >= 45 && history.data.statistics.average <= 90);

    const live = await fetch(`${base}/api/sensors/${id}/stream`, { headers: { cookie } });
    assert.equal(live.status, 200);
    assert.match(live.headers.get("content-type"), /text\/event-stream/);
    const reader = live.body.getReader();
    const chunk = await reader.read();
    assert.match(new TextDecoder().decode(chunk.value), /event: reading/);
    let timeout;
    const nextReading = await Promise.race([
      reader.read(),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("Timed out waiting for the next backend sensor sample.")), 1500); }),
    ]);
    clearTimeout(timeout);
    assert.match(new TextDecoder().decode(nextReading.value), /event: reading/);
    await reader.cancel();
    await jsonRequest(base, `/api/sensors/${id}/control`, { cookie, method: "POST", body: { action: "pause" } });
  });
});

test("process anomalies are simulated and OS counter detections are not misclassified as attacks", async () => {
  await withServer(async (_base, app) => {
    const sensor = app.store.sensors.get("tank-temperature");
    sensor.anomalyHigh = 60;
    app.store.sensors.save(sensor);
    app.services.sensorEngine.start(sensor.id);
    const processEvent = app.store.events.recent(50).find((event) => event.category === "Process anomaly");
    assert.ok(processEvent);
    assert.equal(processEvent.origin, "simulated");
    assert.match(processEvent.mitreTechnique, /Not classified/);

    app.services.detection.configure("rule-network-spike", { threshold: 1 });
    app.services.detection.networkSample({
      id: "counter-sample",
      interfaceName: "Local adapter",
      addresses: [{ address: "192.0.2.5", internal: false }],
      timestamp: new Date().toISOString(),
      source: "OS interface counters",
      rxBytesPerSecond: 10,
      txBytesPerSecond: 0,
    });
    const networkEvent = app.store.events.recent(50).find((event) => event.category === "Network rate anomaly");
    assert.ok(networkEvent);
    assert.equal(networkEvent.origin, "sensor");
    assert.match(networkEvent.mitreTechnique, /Not classified/);
    assert.match(networkEvent.detail, /not proof of attack/);
  });
});

test("interface inventory uses host OS data and explicitly reports unsupported packet capture", async () => {
  await withServer(async (base) => {
    const { cookie } = await setup(base);
    const result = await jsonRequest(base, "/api/network/interfaces", { cookie });
    assert.ok(Array.isArray(result.data.interfaces));
    assert.equal(result.data.source, "Operating-system interface inventory");
    const selected = result.data.interfaces.find((item) => item.name === result.data.selected);
    if (selected) assert.ok(Array.isArray(selected.addresses));
    if (selected) {
      const saved = await jsonRequest(base, "/api/network/interface", {
        cookie, method: "POST", body: { name: selected.name },
      });
      assert.equal(saved.response.status, 200);
      assert.equal(saved.data.selected, selected.name);
    }
    const metrics = await jsonRequest(base, "/api/network/metrics?limit=4", { cookie });
    assert.ok(["available", "unavailable"].includes(metrics.data.current.status));
    if (metrics.data.current.status === "available") {
      assert.equal(metrics.data.current.packetCapture.status, "not-configured");
      assert.ok(Number.isFinite(metrics.data.current.rxBytes));
    }
  });
});

test("database keeps prior event and sensor history across a restart", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ics-sentinel-"));
  const databasePath = path.join(directory, "test.sqlite");
  try {
    const first = openStore(databasePath);
    first.events.update("evt-demo-auth-01", { status: "closed" });
    first.sensors.save({ id: "persist-sensor", name: "Persistent", status: "running", enabled: true, unit: "°C", sampleMs: 1000, baseline: 60, min: 0, max: 100, noise: 1, anomalyLow: 10, anomalyHigh: 90, periodSeconds: 60 });
    first.readings.add({ id: "sample-one", sensorId: "persist-sensor", timestamp: new Date().toISOString(), value: 61, unit: "°C", origin: "simulated" });
    first.close();
    const reopened = openStore(databasePath);
    assert.equal(reopened.events.get("evt-demo-auth-01").status, "closed");
    assert.equal(reopened.readings.list("persist-sensor").length, 1);
    assert.equal(reopened.readings.latest("persist-sensor").value, 61);
    reopened.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("session expiration is enforced by protected routes", async () => {
  await withServer(async (base) => {
    const { cookie } = await setup(base);
    await new Promise((resolve) => setTimeout(resolve, 60));
    const result = await jsonRequest(base, "/api/soc/assets", { cookie });
    assert.equal(result.response.status, 401);
  }, { sessionTtlMs: 25 });
});
