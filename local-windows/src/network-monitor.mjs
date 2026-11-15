import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function nodeInterfaceInventory() {
  return Object.entries(networkInterfaces()).map(([name, addresses]) => ({
    name,
    description: name,
    status: "unknown",
    addresses: (addresses ?? []).map((address) => ({
      address: address.address,
      family: address.family,
      cidr: address.cidr,
      internal: address.internal,
      mac: address.mac,
      scopeid: address.scopeid ?? null,
    })),
    hasUsableAddress: (addresses ?? []).some((address) => !address.internal),
  }));
}

export async function discoverInterfaces() {
  return nodeInterfaceInventory();
}

async function windowsCounters(name) {
  const escaped = name.replaceAll("'", "''");
  const script = `$s=Get-NetAdapterStatistics -Name '${escaped}' -ErrorAction Stop; $s | Select-Object Name,ReceivedBytes,SentBytes,ReceivedUnicastPackets,SentUnicastPackets | ConvertTo-Json -Compress`;
  const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 5000, windowsHide: true, maxBuffer: 64 * 1024 });
  const row = JSON.parse(stdout.trim());
  return {
    rxBytes: Number(row.ReceivedBytes),
    txBytes: Number(row.SentBytes),
    rxPackets: Number(row.ReceivedUnicastPackets),
    txPackets: Number(row.SentUnicastPackets),
    source: "Windows Get-NetAdapterStatistics",
  };
}

async function linuxCounters(name) {
  const root = `/sys/class/net/${name}/statistics`;
  const [rxBytes, txBytes, rxPackets, txPackets] = await Promise.all([
    "rx_bytes", "tx_bytes", "rx_packets", "tx_packets",
  ].map(async (key) => Number((await readFile(`${root}/${key}`, "utf8")).trim())));
  return { rxBytes, txBytes, rxPackets, txPackets, source: "Linux /sys/class/net interface counters" };
}

async function readCounters(name) {
  if (process.platform === "win32") return windowsCounters(name);
  if (process.platform === "linux") return linuxCounters(name);
  return { unavailable: true, reason: `Interface byte/packet counters are not implemented for ${process.platform}.` };
}

export class NetworkMonitor {
  #store;
  #timer;
  #onSample;

  constructor(store, { onSample = () => {} } = {}) {
    this.#store = store;
    this.#onSample = onSample;
  }

  async interfaces() {
    const items = await discoverInterfaces();
    let selected = this.#store.settings.get("network.interface");
    const selectedInterface = items.find((item) => item.name === selected);
    const hasUsableInterface = items.some((item) => item.hasUsableAddress);
    // Never leave a loopback-only adapter selected when the host has a real local interface.
    if (!selectedInterface || (!selectedInterface.hasUsableAddress && hasUsableInterface)) {
      selected = items.find((item) => item.hasUsableAddress)?.name ?? items[0]?.name ?? null;
      this.#store.settings.set("network.interface", selected);
    }
    return { source: "Operating-system interface inventory", collectedAt: new Date().toISOString(), selected, interfaces: items };
  }

  async select(name) {
    const available = await discoverInterfaces();
    if (!available.some((item) => item.name === name)) throw new Error("That network interface is not currently available.");
    this.#store.settings.set("network.interface", name);
    return this.interfaces();
  }

  async selected() {
    return (await this.interfaces()).selected;
  }

  async sample(name) {
    name ??= await this.selected();
    if (!name) return { interfaceName: null, source: "unavailable", status: "unavailable", reason: "No network interfaces were discovered.", timestamp: new Date().toISOString() };
    const iface = (await discoverInterfaces()).find((item) => item.name === name);
    if (!iface) return { interfaceName: name, source: "operating-system", status: "unavailable", reason: "The selected interface is no longer present.", timestamp: new Date().toISOString() };
    const timestamp = new Date().toISOString();
    let counters;
    try {
      counters = await readCounters(name);
    } catch (error) {
      return {
        interfaceName: name,
        addresses: iface.addresses,
        source: "operating-system",
        status: "unavailable",
        reason: error instanceof Error ? error.message : "Operating-system counters could not be read.",
        timestamp,
        packetCapture: { status: "not-configured", detail: "No packet-capture driver or authorized remote sensor is configured." },
      };
    }
    if (counters.unavailable) {
      return { interfaceName: name, addresses: iface.addresses, source: "operating-system", status: "unavailable", reason: counters.reason, timestamp, packetCapture: { status: "not-configured" } };
    }
    const previous = this.#store.network.latest(name);
    const elapsedSeconds = previous ? Math.max(0.001, (Date.parse(timestamp) - Date.parse(previous.timestamp)) / 1000) : null;
    const monotonic = previous && counters.rxBytes >= previous.rxBytes && counters.txBytes >= previous.txBytes;
    const sample = {
      id: randomUUID(),
      interfaceName: name,
      addresses: iface.addresses,
      timestamp,
      source: counters.source,
      status: "available",
      rxBytes: counters.rxBytes,
      txBytes: counters.txBytes,
      rxPackets: counters.rxPackets,
      txPackets: counters.txPackets,
      rxBytesPerSecond: monotonic ? Math.max(0, (counters.rxBytes - previous.rxBytes) / elapsedSeconds) : null,
      txBytesPerSecond: monotonic ? Math.max(0, (counters.txBytes - previous.txBytes) / elapsedSeconds) : null,
      packetCapture: { status: "not-configured", detail: "Interface counters are metadata only; packets and industrial payloads are not captured." },
    };
    this.#store.network.add(sample);
    this.#onSample(sample);
    return sample;
  }

  history(name = this.selected(), limit = 120) {
    if (!name) return [];
    return this.#store.network.recent(name, limit);
  }

  start(intervalMs = 5000) {
    if (this.#timer) return;
    const poll = () => this.sample().catch(() => {});
    poll();
    this.#timer = setInterval(poll, intervalMs);
  }

  close() {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }
}
