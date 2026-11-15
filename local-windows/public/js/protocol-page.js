import { api, post } from "./api.js";
import { esc, fmt, toast } from "./ui.js";

export async function updateModbusStatus() {
  const panel = document.querySelector("#modbus-status");
  if (!panel) return;
  try {
    const { host, port, lastRequest } = await api("/api/modbus-lab/status");
    const last = lastRequest ? ` | Last request: transaction ${lastRequest.transaction}, FC ${lastRequest.functionCode}, ${lastRequest.outcome} at ${fmt(lastRequest.timestamp)}` : "";
    panel.textContent = port ? `Listening on ${host}:${port}${last}` : "Virtual PLC offline.";
  } catch (error) {
    panel.textContent = `PLC status unavailable: ${error.message}`;
  }
}

export async function renderSimulation() {
  const scenarios = [
    ["brute-force", "Repeated login failures", "Creates explicitly simulated records only."],
    ["port-scan", "OT subnet port sweep", "No host is scanned and no packets are sent."],
    ["malware-activity", "Possible outbound beacon", "Uses documentation-only sample addresses."],
  ];
  const listeners = await api("/api/protocol-labs");
  if (document.querySelector("#app").dataset.view !== "simulation") return;
  const protocols = [
    ["enip", "EtherNet/IP", "Read vendor ID", "Attempt vendor ID write"],
    ["mqtt", "MQTT", "Subscribe to temperature", "Attempt control subscription"],
  ];
  const view = document.querySelector("#view");
  view.innerHTML = `<div class="page-head"><div><h2>Modbus TCP lab</h2><p>Send a request to a virtual PLC on this computer. Registers keep their values until the lab service restarts. The pump-enable register is read-only.</p></div><span class="tag real">LOCAL TCP</span></div>
    <section class="panel"><p id="modbus-status" class="mono">Checking PLC status…</p><div class="toolbar">
      <button type="button" class="secondary tiny" data-modbus="read">Read setpoint</button>
      <button type="button" class="secondary tiny" data-modbus="allowed-write">Set setpoint to 65</button>
      <button type="button" class="secondary tiny" data-modbus="protected-write">Attempt to stop pump</button>
    </div><div id="modbus-result" role="status" style="margin-top:12px">Choose an operation to inspect its response.</div></section>
    ${protocols.map(([key, label, allowed, blocked]) => `<section class="panel protocol-lab" data-lab="${key}">
      <div class="panel-head"><h3>${label}</h3><span class="mono">${listeners[key].port ? esc(`${listeners[key].host}:${listeners[key].port}`) : "Offline"}</span></div>
      <div class="toolbar">
        <button type="button" class="secondary tiny" data-protocol-action="allowed"${listeners[key].port ? "" : " disabled"}>${allowed}</button>
        <button type="button" class="secondary tiny" data-protocol-action="blocked"${listeners[key].port ? "" : " disabled"}>${blocked}</button>
      </div><div class="protocol-result" role="status"></div>
    </section>`).join("")}
    <section class="panel" style="margin-top:12px"><h3>Simulated training scenarios</h3>${scenarios.map(([id, name, detail]) => `<div class="rule-card"><div><h4>${esc(name)}</h4><p>${esc(detail)}</p></div><button type="button" class="secondary tiny" data-scenario="${esc(id)}">Run scenario</button></div>`).join("")}</section>`;
  for (const panel of view.querySelectorAll("[data-lab]")) {
    const buttons = panel.querySelectorAll("[data-protocol-action]");
    const output = panel.querySelector(".protocol-result");
    for (const button of buttons) {
      button.addEventListener("click", async () => {
        for (const control of buttons) control.disabled = true;
        output.textContent = "Waiting for response…";
        try {
          const result = await post(`/api/protocol-labs/${panel.dataset.lab}/run`, { action: button.dataset.protocolAction });
          const status = result.blocked ? `Rejected (${result.code}). Alert saved.` :
            panel.dataset.lab === "enip" ? `Vendor ID: ${result.value}` : `Sample temperature: ${result.value} °C`;
          output.innerHTML = `<b>${esc(status)}</b><details><summary>TCP exchange</summary>${result.frames.map((frame) =>
            `<div class="mono">TX ${esc(frame.requestHex)}</div><div class="mono">RX ${esc(frame.responseHex)}</div>`
          ).join("")}${result.publicationHex ? `<div class="mono">PUBLISH ${esc(result.publicationHex)}</div>` : ""}</details>`;
        } catch (error) {
          output.textContent = error.message;
        } finally {
          for (const control of buttons) control.disabled = false;
        }
      });
    }
  }
  updateModbusStatus();
  const labButtons = view.querySelectorAll("[data-modbus]");
  const output = view.querySelector("#modbus-result");
  labButtons.forEach((button) => button.addEventListener("click", async () => {
    labButtons.forEach((control) => { control.disabled = true; });
    output.textContent = "Waiting for PLC response…";
    try {
      const result = await post("/api/modbus-lab/run", { action: button.dataset.modbus });
      const blocked = button.dataset.modbus === "protected-write" && result.exceptionCode === 2;
      const status = blocked ? "Write blocked · alert saved" : result.exceptionCode ? `PLC exception ${result.exceptionCode}` :
        button.dataset.modbus === "read" ? "Read successful" : "Write applied";
      output.innerHTML = `<b>${esc(status)}</b><div>Transaction ${esc(result.transaction)} · Register ${esc(result.register)} · ${esc(result.roundTripMs)} ms round trip</div>
        ${result.value !== undefined ? `<div>Value: ${esc(result.value)}</div>` : ""}
        <div class="mono">TX ${esc(result.requestHex)}</div><div class="mono">RX ${esc(result.responseHex)}</div>
        ${blocked ? '<div class="hint">Open Events and filter by Modbus lab to inspect the alert.</div>' : ""}`;
      updateModbusStatus();
    } catch (error) {
      output.textContent = error.message;
    } finally {
      labButtons.forEach((control) => { control.disabled = false; });
    }
  }));
  document.querySelectorAll("[data-scenario]").forEach((button) => button.addEventListener("click", async () => {
    button.disabled = true;
    try { const result = await post(`/api/simulation/${encodeURIComponent(button.dataset.scenario)}/run`); toast("Simulation complete", `${result.generatedEvents.length} simulated event recorded.`); }
    catch (error) { toast("Simulation failed", error.message, true); }
    finally { button.disabled = false; }
  }));
}
