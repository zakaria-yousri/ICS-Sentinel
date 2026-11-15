import { randomUUID } from "node:crypto";

const rules = [
  {
    id: "rule-local-login-burst",
    name: "Repeated local login failures",
    description: "Flags failed password attempts against this local ICS Sentinel sign-in. The recorded peer address belongs to the web session and is not automatically treated as a hostile remote IP.",
    severity: "high",
    enabled: true,
    threshold: 5,
    cooldownSeconds: 900,
    detections: 0,
    origin: "sensor",
  },
  {
    id: "rule-sensor-threshold",
    name: "Virtual process sensor threshold",
    description: "Records a process-signal anomaly when a running virtual sensor crosses its configured operating threshold. It is not an attack indicator.",
    severity: "medium",
    enabled: true,
    threshold: null,
    cooldownSeconds: 60,
    detections: 0,
    origin: "simulated",
  },
  {
    id: "rule-network-spike",
    name: "Local interface traffic-rate threshold",
    description: "Records an unusual-rate observation from operating-system interface byte counters. This does not identify a remote host or prove malicious activity.",
    severity: "high",
    enabled: true,
    threshold: 10_000_000,
    cooldownSeconds: 60,
    detections: 0,
    origin: "sensor",
  },
];

export class RealtimeHub {
  #listeners = new Set();
  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  publish(type, data) {
    for (const listener of this.#listeners) listener({ type, data });
  }
}

export class SecurityDetection {
  #store;
  #hub;
  #lastFired = new Map();

  constructor(store, hub) {
    this.#store = store;
    this.#hub = hub;
    for (const rule of rules) store.rules.ensure(rule);
  }

  configure(id, patch) {
    const current = this.#store.rules.get(id);
    if (!current) return undefined;
    if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length) {
      throw new Error("Provide one or more valid rule settings.");
    }
    if (Object.keys(patch).some((key) => !["enabled", "threshold", "cooldownSeconds", "severity"].includes(key))) {
      throw new Error("Rule update contains an unsupported setting.");
    }
    const isDetectionRule = rules.some((rule) => rule.id === id);
    if (!isDetectionRule && Object.keys(patch).some((key) => key !== "enabled")) {
      throw new Error("Training rules only support changing enabled.");
    }
    if (patch.threshold !== undefined && current.threshold == null) {
      throw new Error("This rule does not use a numeric threshold.");
    }
    if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") throw new Error("enabled must be a boolean.");
    if (patch.threshold !== undefined && (!Number.isFinite(patch.threshold) || patch.threshold < 1)) {
      throw new Error("Rule threshold must be a positive number.");
    }
    if (patch.cooldownSeconds !== undefined && (!Number.isInteger(patch.cooldownSeconds) || patch.cooldownSeconds < 1 || patch.cooldownSeconds > 86_400)) {
      throw new Error("Cooldown must be between 1 and 86400 seconds.");
    }
    if (patch.severity !== undefined && !["critical", "high", "medium", "low", "informational"].includes(patch.severity)) {
      throw new Error("Severity is not valid.");
    }
    return this.#store.rules.configure(id, patch);
  }

  sensorSample(sensor, reading) {
    const rule = this.#store.rules.get("rule-sensor-threshold");
    if (!rule?.enabled || (reading.value >= sensor.anomalyLow && reading.value <= sensor.anomalyHigh)) return;
    if (!this.#allow(rule)) return;
    const timestamp = reading.timestamp;
    const event = {
      timestamp,
      category: "Process anomaly",
      title: `${sensor.name} crossed its configured process threshold`,
      description: `Observed ${reading.value.toFixed(3)} ${sensor.unit}; configured range is ${sensor.anomalyLow}–${sensor.anomalyHigh} ${sensor.unit}.`,
      sourceIp: "N/A",
      destinationIp: "N/A",
      asset: sensor.name,
      protocol: "Process telemetry",
      origin: "simulated",
      mitreTechnique: "Not classified · process signal only",
      detail: `Virtual sensor model: ${sensor.id}. Sample ${reading.id} at ${reading.timestamp}. This is a simulated process-signal anomaly, not evidence of network intrusion.`,
    };
    this.#persist(rule, event);
  }

  networkSample(sample) {
    const rule = this.#store.rules.get("rule-network-spike");
    const rates = [sample.rxBytesPerSecond, sample.txBytesPerSecond].filter(Number.isFinite);
    if (!rule?.enabled || !rates.length || Math.max(...rates) < rule.threshold) return;
    if (!this.#allow(rule)) return;
    const localAddress = sample.addresses?.find((address) => !address.internal)?.address ?? "N/A";
    const event = {
      timestamp: sample.timestamp,
      category: "Network rate anomaly",
      title: `High traffic rate observed on ${sample.interfaceName}`,
      description: `Operating-system interface counters exceeded the configured ${rule.threshold.toLocaleString()} bytes/second threshold.`,
      sourceIp: localAddress,
      destinationIp: "N/A",
      asset: sample.interfaceName,
      protocol: "Interface counters",
      origin: "sensor",
      mitreTechnique: "Not classified · interface counters only",
      detail: `Observed receive rate ${Math.round(sample.rxBytesPerSecond ?? 0)} B/s and send rate ${Math.round(sample.txBytesPerSecond ?? 0)} B/s from ${sample.source} at ${sample.timestamp}. No packet content or remote peer was captured; a high rate alone is not proof of attack.`,
    };
    this.#persist(rule, event);
  }

  authenticationFailures({ sourceIp, attempts, timestamp = new Date().toISOString() }) {
    const rule = this.#store.rules.get("rule-local-login-burst");
    if (!rule?.enabled || attempts < rule.threshold || !this.#allow(rule)) return;
    const event = {
      timestamp,
      category: "Credential access",
      title: "Repeated failed logins against the local SOC account",
      description: `${attempts} unsuccessful passwords were entered from the same local web peer within the rolling 15-minute window.`,
      sourceIp: sourceIp || "N/A",
      destinationIp: "127.0.0.1",
      asset: "ICS Sentinel local account service",
      protocol: "Local web session",
      origin: "sensor",
      mitreTechnique: "T1110 · Brute Force",
      detail: "Evidence is limited to local application sign-in failures and the web peer address observed by this process. A loopback or private address is not an attacker attribution.",
    };
    this.#persist(rule, event);
  }

  #allow(rule) {
    const now = Date.now();
    const previous = this.#lastFired.get(rule.id);
    if (previous && now - previous < rule.cooldownSeconds * 1000) return false;
    const persisted = this.#store.events.recent(100).find((event) => event.ruleName === rule.name);
    if (persisted && now - Date.parse(persisted.timestamp) < rule.cooldownSeconds * 1000) return false;
    this.#lastFired.set(rule.id, now);
    return true;
  }

  #persist(rule, observation) {
    const event = {
      id: randomUUID(),
      status: "new",
      confidence: null,
      severity: rule.severity,
      ruleName: rule.name,
      ...observation,
    };
    this.#store.events.add(event);
    this.#store.rules.increment(rule.id);
    this.#store.audit.add({
      id: randomUUID(),
      timestamp: event.timestamp,
      actor: "Detection engine",
      action: `Detection rule triggered · ${rule.name}`,
      target: event.id,
      origin: event.origin,
    });
    this.#hub.publish("security-event", event);
  }
}
