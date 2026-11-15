import { randomUUID } from "node:crypto";

const sensorDefaults = [
  { id: "tank-temperature", name: "Tank temperature", kind: "temperature", unit: "°C", baseline: 68, min: 45, max: 90, noise: 0.8, anomalyLow: 52, anomalyHigh: 82, periodSeconds: 150, sampleMs: 1000, enabled: true },
  { id: "line-pressure", name: "Line pressure", kind: "pressure", unit: "bar", baseline: 4.2, min: 0, max: 12, noise: 0.12, anomalyLow: 2.5, anomalyHigh: 6.2, periodSeconds: 110, sampleMs: 1500, enabled: true },
  { id: "pump-vibration", name: "Pump vibration", kind: "vibration", unit: "mm/s", baseline: 2.1, min: 0, max: 25, noise: 0.2, anomalyLow: 0, anomalyHigh: 5.5, periodSeconds: 70, sampleMs: 2000, enabled: true },
  { id: "coolant-flow", name: "Coolant flow", kind: "flow", unit: "m³/h", baseline: 118, min: 0, max: 240, noise: 2.2, anomalyLow: 80, anomalyHigh: 155, periodSeconds: 130, sampleMs: 1200, enabled: true },
];

function gaussian() {
  const a = Math.max(Number.EPSILON, Math.random());
  const b = Math.random();
  return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b);
}

function sampleValue(sensor, previous, nowMs) {
  const dt = Math.max(0.05, sensor.sampleMs / 1000);
  const phase = (2 * Math.PI * (nowMs / 1000)) / sensor.periodSeconds;
  const target = sensor.baseline + Math.sin(phase) * sensor.noise * 0.7;
  const meanReversion = (target - previous) * Math.min(1, dt / 18);
  const drift = Math.cos(phase * 0.37) * sensor.noise * 0.025;
  const noise = gaussian() * sensor.noise * Math.sqrt(dt / 1.5);
  return Math.max(sensor.min, Math.min(sensor.max, previous + meanReversion + drift + noise));
}

export class SensorEngine {
  #store;
  #timers = new Map();
  #previous = new Map();
  #subscribers = new Map();
  #onSample;

  constructor(store, { onSample = () => {} } = {}) {
    this.#store = store;
    this.#onSample = onSample;
    for (const sensor of sensorDefaults) {
      if (!store.sensors.get(sensor.id)) store.sensors.save({ ...sensor, status: sensor.enabled ? "running" : "stopped" });
    }
  }

  list() {
    return this.#store.sensors.list().map((sensor) => ({
      ...sensor,
      latest: this.#store.readings.latest(sensor.id) ?? null,
      sampleCount: this.#store.readings.count(sensor.id),
    }));
  }

  get(id) {
    const sensor = this.#store.sensors.get(id);
    if (!sensor) return undefined;
    return { ...sensor, latest: this.#store.readings.latest(id) ?? null, sampleCount: this.#store.readings.count(id) };
  }

  startAll() {
    for (const sensor of this.#store.sensors.list()) if (sensor.status === "running") this.start(sensor.id);
  }

  start(id) {
    const sensor = this.#store.sensors.get(id);
    if (!sensor) return undefined;
    if (this.#timers.has(id)) return this.get(id);
    sensor.status = "running";
    sensor.enabled = true;
    this.#store.sensors.save(sensor);
    this.#tick(id);
    this.#timers.set(id, setInterval(() => this.#tick(id), sensor.sampleMs));
    return this.get(id);
  }

  pause(id) {
    const sensor = this.#store.sensors.get(id);
    if (!sensor) return undefined;
    clearInterval(this.#timers.get(id));
    this.#timers.delete(id);
    sensor.status = "paused";
    this.#store.sensors.save(sensor);
    return this.get(id);
  }

  stop(id) {
    const sensor = this.#store.sensors.get(id);
    if (!sensor) return undefined;
    clearInterval(this.#timers.get(id));
    this.#timers.delete(id);
    sensor.status = "stopped";
    sensor.enabled = false;
    this.#store.sensors.save(sensor);
    return this.get(id);
  }

  update(id, patch) {
    const sensor = this.#store.sensors.get(id);
    if (!sensor) return undefined;
    const fields = ["baseline", "min", "max", "noise", "anomalyLow", "anomalyHigh", "sampleMs", "periodSeconds"];
    if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length) {
      throw new Error("Provide one or more numeric sensor settings.");
    }
    for (const [key, value] of Object.entries(patch)) {
      if (!fields.includes(key)) throw new Error(`Unsupported sensor setting: ${key}.`);
      if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${key} must be a finite number.`);
      if (["sampleMs", "periodSeconds"].includes(key) && !Number.isInteger(value)) {
        throw new Error(`${key} must be an integer.`);
      }
      sensor[key] = value;
    }
    if (sensor.min >= sensor.max || sensor.baseline < sensor.min || sensor.baseline > sensor.max ||
        sensor.noise < 0 || sensor.noise > sensor.max - sensor.min || sensor.sampleMs < 250 || sensor.sampleMs > 60_000 ||
        sensor.periodSeconds < 10 || sensor.periodSeconds > 86_400 || sensor.anomalyLow >= sensor.anomalyHigh) {
      throw new Error("Sensor configuration is outside its valid range.");
    }
    this.#store.sensors.save(sensor);
    if (this.#timers.has(id)) {
      clearInterval(this.#timers.get(id));
      this.#timers.set(id, setInterval(() => this.#tick(id), sensor.sampleMs));
    }
    return this.get(id);
  }

  history(id, range = "1h") {
    if (!this.#store.sensors.get(id)) return undefined;
    const windows = { "15m": 15 * 60_000, "1h": 60 * 60_000, "24h": 24 * 60 * 60_000 };
    const duration = windows[range] ?? windows["1h"];
    return this.#store.readings.list(id, 5000, new Date(Date.now() - duration).toISOString());
  }

  statistics(id, range = "1h") {
    const sensor = this.#store.sensors.get(id);
    if (!sensor) return undefined;
    const windows = { "15m": 15 * 60_000, "1h": 60 * 60_000, "24h": 24 * 60 * 60_000 };
    const duration = windows[range] ?? windows["1h"];
    const aggregate = this.#store.readings.statistics(id, new Date(Date.now() - duration).toISOString());
    if (!aggregate.count) return { count: 0, current: null, min: null, max: null, average: null, trend: "unavailable", latestAt: null };
    const first = aggregate.first.value;
    const last = aggregate.latest.value;
    const delta = last - first;
    return {
      count: aggregate.count,
      current: last,
      min: aggregate.min,
      max: aggregate.max,
      average: aggregate.average,
      trend: Math.abs(delta) < sensor.noise * 0.1 ? "stable" : delta > 0 ? "rising" : "falling",
      latestAt: aggregate.latest.timestamp,
    };
  }

  subscribe(id, listener) {
    if (!this.#subscribers.has(id)) this.#subscribers.set(id, new Set());
    this.#subscribers.get(id).add(listener);
    return () => this.#subscribers.get(id)?.delete(listener);
  }

  close() {
    for (const timer of this.#timers.values()) clearInterval(timer);
    this.#timers.clear();
  }

  #tick(id) {
    const sensor = this.#store.sensors.get(id);
    if (!sensor || sensor.status !== "running") return;
    const now = Date.now();
    const persisted = this.#store.readings.latest(id);
    const previous = this.#previous.get(id) ?? persisted?.value ?? sensor.baseline;
    const reading = {
      id: randomUUID(),
      sensorId: id,
      timestamp: new Date(now).toISOString(),
      value: Number(sampleValue(sensor, previous, now).toFixed(3)),
      unit: sensor.unit,
      origin: "simulated",
      source: "virtual-sensor-engine",
      quality: "good",
    };
    this.#previous.set(id, reading.value);
    this.#store.readings.add(reading);
    for (const listener of this.#subscribers.get(id) ?? []) listener(reading);
    this.#onSample(sensor, reading);
  }
}

export { sensorDefaults };
