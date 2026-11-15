import { api, patch, post } from "./api.js";
import { esc, fmt, num, toast, runControl } from "./ui.js";

import { drawChart } from "./chart.js";

let selectedSensor = localStorage.getItem("ics-sensor") || "tank-temperature";
let historyRange = "1h";
let currentSensors = [];
let sensorStream;
let streamSensorId;

export async function loadOverview() {
  const [overview, eventResult, sensorsResult, networkInfo] = await Promise.all([
    api("/api/soc/overview"), api("/api/soc/events?limit=8"), api("/api/sensors"), api("/api/network/interfaces"),
  ]);
  if (document.querySelector("#app").dataset.view !== "overview") return;
  currentSensors = sensorsResult.items;
  if (!currentSensors.some((sensor) => sensor.id === selectedSensor)) selectedSensor = currentSensors[0]?.id || "";
  const target = document.querySelector("#view");
  const cards = [
    ["Lab assets", num(overview.monitoredAssets, 0), "Seeded training inventory"],
    ["Events · 24h", num(overview.events24h, 0), "Persisted sensor + training records"],
    ["Open critical", num(overview.openCritical, 0), "Stored event records, all origins"],
    ["Active incidents", num(overview.activeIncidents, 0), "Stored incident records"],
  ];
  target.innerHTML = `<div class="grid metrics overview-metrics">${cards.map(([label, value, sub]) => `<article class="metric"><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></article>`).join("")}</div>
    <div class="grid dashboard-grid overview-workspace">
      <section class="panel"><div class="panel-head"><div><h3>Virtual sensor stream</h3><small>Server-generated and persisted · not live OT telemetry</small></div><span class="tag sim" id="sensor-status">SIMULATED</span></div>
        <div class="sensor-toolbar"><select id="sensor-select" aria-label="Select sensor">${currentSensors.map((sensor) => `<option value="${esc(sensor.id)}"${sensor.id === selectedSensor ? " selected" : ""}>${esc(sensor.name)}</option>`).join("")}</select>
          <select id="sensor-range" aria-label="History window"><option value="15m">Last 15 minutes</option><option value="1h"${historyRange === "1h" ? " selected" : ""}>Last hour</option><option value="24h"${historyRange === "24h" ? " selected" : ""}>Last 24 hours</option></select>
          <button type="button" class="secondary tiny" id="sensor-toggle">${currentSensors.find((item) => item.id === selectedSensor)?.status === "running" ? "Pause sensor" : "Resume sensor"}</button><button type="button" class="secondary tiny" id="sensor-reset">Reset graph view</button></div>
        <div class="chart-wrap" id="sensor-chart"></div><div class="hint" id="sensor-last" style="margin-top:8px">No sample received.</div><div class="sensor-stats" id="sensor-stats"></div>
        <details style="margin-top:14px"><summary class="hint">Sensor model configuration</summary><div id="sensor-config" style="margin-top:12px"></div></details>
      </section>
      <section class="panel"><div class="panel-head"><div><h3>Recent event queue</h3><small>Persistent records · origin visible per event</small></div><button type="button" class="secondary tiny" data-view="events">Open queue</button></div><div class="list">${eventResult.items.length ? eventResult.items.map(eventRow).join("") : '<div class="empty">No events detected in this period.</div>'}</div></section>
    </div>
    <section class="panel" style="margin-top:12px"><div class="panel-head"><div><h3>Machine network interface</h3><small>Operating-system inventory and counters · no packet capture</small></div><span class="tag real">OS SOURCE</span></div><div class="address-list" id="overview-network">Loading interface details…</div></section>`;
  bindSensorControls();
  await Promise.all([loadSensor(), loadNetworkSummary(networkInfo)]);
}

function eventRow(event) {
  const label = event.origin === "simulated" ? "SIMULATED" : event.origin === "sensor" ? "OS SENSOR" : String(event.origin || "UNKNOWN").toUpperCase();
  return `<div class="row"><span class="sev ${esc(event.severity)}"></span><div class="row-body"><b>${esc(event.title)}</b><small>${esc(event.asset)} · ${esc(fmt(event.timestamp))} · ${esc(event.sourceIp)} → ${esc(event.destinationIp)}</small></div><span class="tag ${event.origin === "simulated" ? "sim" : "real"}">${esc(label)}</span></div>`;
}

function bindSensorControls() {
  connectSensorStream();
  document.querySelector("#sensor-select").addEventListener("change", async (event) => {
    const control = event.currentTarget;
    const previous = selectedSensor;
    await runControl(control, async () => {
      selectedSensor = control.value;
      localStorage.setItem("ics-sensor", selectedSensor);
      connectSensorStream();
      await loadSensor();
    }, () => {
      selectedSensor = previous;
      control.value = previous;
    });
  });
  document.querySelector("#sensor-range").addEventListener("change", async (event) => {
    const control = event.currentTarget;
    const previous = historyRange;
    await runControl(control, async () => {
      historyRange = control.value;
      await loadSensor();
    }, () => { historyRange = previous; control.value = previous; });
  });
  document.querySelector("#sensor-toggle").addEventListener("click", async () => {
    const sensor = currentSensors.find((item) => item.id === selectedSensor);
    const action = sensor?.status === "running" ? "pause" : "resume";
    await runControl(document.querySelector("#sensor-toggle"), async () => {
      await post(`/api/sensors/${encodeURIComponent(selectedSensor)}/control`, { action });
      await loadSensor();
      toast(`Sensor ${action}d`, "The engine control was applied on the server.");
    });
  });
  document.querySelector("#sensor-reset").addEventListener("click", async () => {
    await runControl(document.querySelector("#sensor-reset"), async () => {
      await post(`/api/sensors/${encodeURIComponent(selectedSensor)}/reset`);
      historyRange = "15m";
      document.querySelector("#sensor-range").value = historyRange;
      await loadSensor();
      toast("Graph view reset", "Stored historical readings were preserved.");
    });
  });
}

function connectSensorStream() {
  if (streamSensorId !== selectedSensor) {
    sensorStream?.close();
    streamSensorId = selectedSensor;
    if (selectedSensor) {
      sensorStream = new EventSource(`/api/sensors/${encodeURIComponent(selectedSensor)}/stream`);
      sensorStream.addEventListener("reading", () => {
        if (document.querySelector("#app").dataset.view === "overview") loadSensor().catch(() => {});
      });
    }
  }
}

async function loadSensor() {
  if (!selectedSensor || document.querySelector("#app").dataset.view !== "overview") return;
  const [result, sensor] = await Promise.all([
    api(`/api/sensors/${encodeURIComponent(selectedSensor)}/readings?range=${historyRange}`),
    api(`/api/sensors`),
  ]);
  currentSensors = sensor.items;
  const container = document.querySelector("#sensor-chart");
  if (!container) return;
  drawChart(container, result.points);
  const stats = result.statistics;
  const lastSampleAt = stats.latestAt || result.sensor.latest?.timestamp || null;
  const isStale = lastSampleAt && Date.now() - Date.parse(lastSampleAt) > Math.max(15_000, result.sensor.sampleMs * 3);
  const status = document.querySelector("#sensor-status");
  if (status) status.textContent = `SIMULATED · ${result.sensor.status.toUpperCase()}${isStale ? " · STALE SAMPLE" : ""}`;
  const last = document.querySelector("#sensor-last");
  if (last) last.textContent = `${isStale ? "STALE · " : ""}Last successful sample: ${fmt(lastSampleAt)} · ${num(stats.count, 0)} samples in the selected window`;
  document.querySelector("#sensor-stats").innerHTML = [
    ["Current", stats.current, result.sensor.unit], ["Minimum", stats.min, result.sensor.unit],
    ["Maximum", stats.max, result.sensor.unit], ["Average", stats.average, result.sensor.unit],
    ["Trend / samples", stats.trend === "unavailable" ? "N/A" : `${stats.trend} · ${stats.count}`, ""],
  ].map(([label, value, unit]) => `<div class="stat"><span>${esc(label.toUpperCase())}</span><b>${value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? `${num(value, 2)}<em> ${esc(unit)}</em>` : esc(value)}</b></div>`).join("");
  const button = document.querySelector("#sensor-toggle");
  if (button) button.textContent = result.sensor.status === "running" ? "Pause sensor" : "Resume sensor";
  const config = document.querySelector("#sensor-config");
  if (config) config.innerHTML = sensorConfigForm(result.sensor);
  bindSensorConfig(result.sensor);
}

function sensorConfigForm(sensor) {
  const fields = [
    ["baseline", "Baseline"], ["min", "Operating min"], ["max", "Operating max"],
    ["noise", "Noise (σ)"], ["anomalyLow", "Anomaly low"], ["anomalyHigh", "Anomaly high"],
    ["sampleMs", "Sample interval · ms"], ["periodSeconds", "Cycle period · s"],
  ];
  return `<form id="config-form"><div class="config-grid">${fields.map(([key, label]) => `<label>${label}<input name="${key}" type="number" step="any" value="${esc(sensor[key])}" required></label>`).join("")}</div><button class="secondary tiny" style="margin-top:10px" type="submit">Save sensor model</button><span class="hint" style="margin-left:10px">Damped mean-reverting process + slow cycle + Gaussian noise.</span><div class="error" id="config-error"></div></form>`;
}

function bindSensorConfig(sensor) {
  const form = document.querySelector("#config-form");
  if (!form) return;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const changes = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, Number(value)]));
    try {
      await patch(`/api/sensors/${encodeURIComponent(sensor.id)}`, changes);
      await loadSensor();
      toast("Sensor model saved", "New settings apply to subsequent server readings.");
    } catch (error) { document.querySelector("#config-error").textContent = error.message; }
  });
}

async function loadNetworkSummary(info) {
  const box = document.querySelector("#overview-network");
  if (!box) return;
  const iface = info.interfaces.find((item) => item.name === info.selected);
  if (!iface) { box.textContent = "No local network interface is available."; return; }
  box.innerHTML = `<div><b>${esc(iface.name)}</b> <span class="tag real">LOCAL INTERFACE</span></div>${iface.addresses.map((address) => `<div class="address">${esc(address.family)} · ${esc(address.address)} ${address.cidr ? `· ${esc(address.cidr)}` : ""}${address.internal ? " · loopback" : ""}</div>`).join("")}<div class="hint">Interface details discovered by Node.js on this machine. A local address is not a remote or attacker IP.</div>`;
}

export function closeSensorStream() {
  sensorStream?.close();
  sensorStream = undefined;
  streamSensorId = undefined;
}
