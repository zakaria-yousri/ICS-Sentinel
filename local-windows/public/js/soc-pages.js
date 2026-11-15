import { api, patch, post } from "./api.js";
import { esc, fmt, num, toast, runControl } from "./ui.js";

let eventsOffset = 0;

export async function loadEvents() {
  const target = document.querySelector("#view");
  const search = document.querySelector("#event-search")?.value || "";
  const severity = document.querySelector("#event-severity")?.value || "all";
  const origin = document.querySelector("#event-origin")?.value || "all";
  const status = document.querySelector("#event-status")?.value || "all";
  const query = new URLSearchParams({ limit: "250", offset: String(eventsOffset) });
  if (search) query.set("search", search);
  if (severity !== "all") query.set("severity", severity);
  if (origin !== "all") query.set("origin", origin);
  if (status !== "all") query.set("status", status);
  const result = await api(`/api/soc/events?${query}`);
  const first = result.total ? eventsOffset + 1 : 0;
  const last = eventsOffset + result.items.length;
  target.innerHTML = `<div class="page-head"><div><h2>Security event queue</h2><p>Records persist in the local SQLite database. Training events remain marked simulated.</p></div><span class="tag">Showing ${num(first, 0)}–${num(last, 0)} of ${num(result.total, 0)} · newest first</span></div>
    <div class="panel"><div class="toolbar" style="margin-bottom:12px">
      <input id="event-search" placeholder="Search events" value="${esc(search)}">
      <select id="event-severity"><option value="all"${severity === "all" ? " selected" : ""}>All severities</option>${["critical","high","medium","low","informational"].map((x) => `<option value="${x}"${severity === x ? " selected" : ""}>${x}</option>`).join("")}</select>
      <select id="event-origin"><option value="all"${origin === "all" ? " selected" : ""}>All origins</option><option value="simulated"${origin === "simulated" ? " selected" : ""}>Simulated</option><option value="sensor"${origin === "sensor" ? " selected" : ""}>OS sensor</option><option value="modbus-lab"${origin === "modbus-lab" ? " selected" : ""}>Modbus lab</option><option value="protocol-lab"${origin === "protocol-lab" ? " selected" : ""}>EtherNet/IP and MQTT lab</option></select>
      <select id="event-status"><option value="all"${status === "all" ? " selected" : ""}>All statuses</option>${["new","acknowledged","investigating","closed"].map((itemStatus) => `<option value="${itemStatus}"${status === itemStatus ? " selected" : ""}>${itemStatus}</option>`).join("")}</select>
      <button type="button" class="secondary tiny" id="filter-apply">Apply filters</button>
    </div><div class="table-wrap"><table class="table"><thead><tr><th>Time</th><th>Detection</th><th>Severity</th><th>Source → destination</th><th>Origin</th><th>Status</th><th>Action</th></tr></thead><tbody>
      ${result.items.map((item) => `<tr><td class="mono">${esc(fmt(item.timestamp))}</td><td><b>${esc(item.title)}</b><div class="hint">${esc(item.description)}</div>${item.evidence ? `<details><summary>${item.origin === "modbus-lab" ? "Modbus evidence" : "Protocol evidence"}</summary><div>${esc(item.detail)}</div><div class="mono">${esc(item.evidence.sourceIp)}:${esc(item.evidence.sourcePort)} → ${esc(item.evidence.destinationIp)}:${esc(item.evidence.destinationPort)}</div><div class="mono">TX ${esc(item.evidence.requestHex)}</div><div class="mono">RX ${esc(item.evidence.responseHex)}</div></details>` : ""}</td><td><span class="tag">${esc(item.severity)}</span></td><td class="mono">${esc(item.sourceIp)} → ${esc(item.destinationIp)}</td><td><span class="tag ${item.origin === "simulated" ? "sim" : "real"}">${item.origin === "simulated" ? "SIMULATED" : esc(item.origin)}</span></td><td>${esc(item.status)}</td><td><select data-status="${esc(item.id)}"><option value="">Update…</option>${["new","acknowledged","investigating","closed"].map((status) => `<option value="${status}"${status === item.status ? " selected" : ""}>${status}</option>`).join("")}</select></td></tr>`).join("") || '<tr><td colspan="7" class="empty">No events match these filters.</td></tr>'}
    </tbody></table></div><div class="toolbar" style="margin-top:12px"><button type="button" class="secondary tiny" id="events-prev"${eventsOffset <= 0 ? " disabled" : ""}>Previous</button><button type="button" class="secondary tiny" id="events-next"${eventsOffset + result.items.length >= result.total ? " disabled" : ""}>Next</button></div></div>`;
  const applyFilters = () => runControl(document.querySelector("#filter-apply"), async () => {
    eventsOffset = 0;
    await loadEvents();
  });
  document.querySelector("#filter-apply").addEventListener("click", applyFilters);
  for (const id of ["#event-severity", "#event-origin", "#event-status"]) {
    document.querySelector(id).addEventListener("change", applyFilters);
  }
  document.querySelector("#event-search").addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); void applyFilters(); }
  });
  document.querySelector("#events-prev").addEventListener("click", () => { eventsOffset = Math.max(0, eventsOffset - 250); loadEvents(); });
  document.querySelector("#events-next").addEventListener("click", () => { eventsOffset += 250; loadEvents(); });
  document.querySelectorAll("[data-status]").forEach((select) => select.addEventListener("change", async (event) => {
    if (!event.target.value) return;
    try { await patch(`/api/soc/events/${encodeURIComponent(event.target.dataset.status)}`, { status: event.target.value }); toast("Event status updated", "Change recorded in the local audit trail."); await loadEvents(); }
    catch (error) { toast("Update failed", error.message, true); }
  }));
}

export async function loadIncidents() {
  const result = await api("/api/soc/incidents");
  document.querySelector("#view").innerHTML = `<div class="page-head"><div><h2>Incident work queue</h2><p>Incident rows persist locally. Seeded cases are training records; no PLC or production control state was changed.</p></div><span class="tag sim">TRAINING + STORED</span></div><div class="panel"><div class="table-wrap"><table class="table"><thead><tr><th>Incident</th><th>Severity</th><th>Status</th><th>Owner</th><th>Origin</th><th>Updated</th></tr></thead><tbody>${result.items.map((item) => `<tr><td><b>${esc(item.title)}</b><div class="hint">${esc(item.summary)}</div><small class="mono">${esc(item.id)}</small></td><td>${esc(item.severity)}</td><td><select data-incident-status="${esc(item.id)}">${["open","investigating","contained","resolved"].map((status) => `<option value="${status}"${item.status === status ? " selected" : ""}>${status}</option>`).join("")}</select></td><td><input data-incident-owner="${esc(item.id)}" value="${esc(item.owner || "")}" maxlength="100" aria-label="Incident owner"></td><td><span class="tag ${item.origin === "simulated" ? "sim" : "real"}">${item.origin === "simulated" ? "SIMULATED" : esc(item.origin)}</span></td><td class="mono">${esc(fmt(item.updatedAt))}</td></tr>`).join("") || '<tr><td colspan="6" class="empty">No incident records.</td></tr>'}</tbody></table></div></div>`;
  document.querySelectorAll("[data-incident-status]").forEach((select) => select.addEventListener("change", async (event) => {
    const control = event.currentTarget;
    const previous = control.dataset.savedValue;
    await runControl(control, async () => {
      const incident = await patch(`/api/soc/incidents/${encodeURIComponent(control.dataset.incidentStatus)}`, { status: control.value });
      control.dataset.savedValue = incident.status;
      toast("Incident updated", "Status change recorded in the audit trail.");
      await loadIncidents();
    }, (error) => { control.value = previous; toast("Incident update failed", error.message, true); });
  }));
  document.querySelectorAll("[data-incident-owner]").forEach((input) => input.addEventListener("change", async (event) => {
    const control = event.currentTarget;
    const previous = control.dataset.savedValue ?? control.defaultValue;
    await runControl(control, async () => {
      const incident = await patch(`/api/soc/incidents/${encodeURIComponent(control.dataset.incidentOwner)}`, { owner: control.value });
      control.value = incident.owner || "";
      control.dataset.savedValue = control.value;
      control.defaultValue = control.value;
      toast("Incident owner saved");
    }, (error) => { control.value = previous; toast("Owner update failed", error.message, true); });
  }));
  document.querySelectorAll("[data-incident-status]").forEach((select) => { select.dataset.savedValue = select.value; });
  document.querySelectorAll("[data-incident-owner]").forEach((input) => { input.dataset.savedValue = input.value; });
  document.querySelectorAll("[data-incident-owner]").forEach((input) => input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); input.blur(); }
  }));
}

export async function loadAssets() {
  const assets = await api("/api/soc/assets");
  document.querySelector("#view").innerHTML = `<div class="page-head"><div><h2>Asset inventory</h2><p>These are seeded demonstration assets. Their “online” labels do not represent discovered or reachable production devices.</p></div><span class="tag sim">SIMULATED INVENTORY</span></div><div class="panel"><div class="table-wrap"><table class="table"><thead><tr><th>Asset</th><th>Address</th><th>Zone</th><th>Protocol</th><th>Status</th><th>Criticality</th><th>Vendor / firmware</th></tr></thead><tbody>${assets.map((asset) => `<tr><td><b>${esc(asset.name)}</b><div class="hint">${esc(asset.id)}</div></td><td class="mono">${esc(asset.ip)}</td><td>${esc(asset.zone)}</td><td>${esc(asset.protocol)}</td><td><span class="tag sim">DEMO · ${esc(asset.status)}</span></td><td>${esc(asset.criticality)}</td><td>${esc(asset.vendor)}<div class="hint">${esc(asset.firmware)}</div></td></tr>`).join("") || '<tr><td colspan="7" class="empty">No inventory records.</td></tr>'}</tbody></table></div></div>`;
}

export async function loadProtocols() {
  const [overview, flows] = await Promise.all([api("/api/soc/overview"), api("/api/soc/traffic")]);
  document.querySelector("#view").innerHTML = `<div class="page-head"><div><h2>Protocol activity</h2><p>Counts below are calculated from persisted event labels, not packet inspection.</p></div><span class="tag sim">EVENT-DERIVED</span></div><div class="grid network-cards">${overview.protocolCounts.map((item) => `<article class="metric"><div class="label">${esc(item.protocol)}</div><div class="value">${num(item.count, 0)}</div><div class="sub">event records mentioning this protocol</div></article>`).join("") || '<div class="panel empty">No protocol labels in stored events.</div>'}</div><section class="panel" style="margin-top:12px"><div class="panel-head"><h3>Network flow records</h3><span class="tag real">NOT AVAILABLE</span></div><p class="hint">${flows.length ? `${flows.length} records are available.` : "No packet/connection collector is configured. Interface counters do not identify flows, protocols, or remote peers, so no synthetic traffic table is shown."}</p></section>`;
}

export async function loadRules() {
  const rules = await api("/api/soc/rules");
  document.querySelector("#view").innerHTML = `<div class="page-head"><div><h2>Detection rule configuration</h2><p>OS counter rules are based on actual local counters. Process anomalies remain simulated and are not labeled attacks.</p></div></div><div class="panel">${rules.map((rule) => `<div class="rule-card"><div><h4>${esc(rule.name)}</h4><p>${esc(rule.description || "Rule configured for local SOC event classification.")}</p><span class="tag ${rule.origin === "sensor" ? "real" : "sim"}">${rule.origin === "sensor" ? "OS SENSOR" : rule.origin === "simulated" ? "SIMULATED" : "LAB RULE"}</span> <span class="tag">${esc(rule.severity || "severity unset")}</span> <small class="hint">Detections: ${num(rule.detections, 0)}</small></div><div class="rule-controls">${rule.threshold != null ? `<input type="number" min="1" data-threshold="${esc(rule.id)}" value="${esc(rule.threshold)}" aria-label="Threshold">` : ""}<label class="hint"><input class="switch" type="checkbox" data-enabled="${esc(rule.id)}"${rule.enabled ? " checked" : ""}> Enabled</label></div></div>`).join("")}</div>`;
  document.querySelectorAll("[data-enabled]").forEach((control) => control.addEventListener("change", async (event) => {
    const id = event.target.dataset.enabled;
    try { await patch(`/api/soc/rules/${encodeURIComponent(id)}`, { enabled: event.target.checked }); toast("Rule updated", "Change is saved to SQLite."); }
    catch (error) { event.target.checked = !event.target.checked; toast("Save failed", error.message, true); }
  }));
  document.querySelectorAll("[data-threshold]").forEach((input) => input.addEventListener("change", async (event) => {
    try { await patch(`/api/soc/rules/${encodeURIComponent(event.target.dataset.threshold)}`, { threshold: Number(event.target.value) }); toast("Threshold saved"); }
    catch (error) { toast("Save failed", error.message, true); }
  }));
}

export async function loadReports() {
  const firstPage = await api("/api/soc/events?limit=500&offset=0");
  const rows = [...firstPage.items];
  for (let offset = rows.length; offset < firstPage.total; offset += 500) {
    const page = await api(`/api/soc/events?limit=500&offset=${offset}`);
    rows.push(...page.items);
    if (!page.items.length) break;
  }
  const incidents = await api("/api/soc/incidents");
  const severityOrder = ["critical", "high", "medium", "low", "informational"];
  const severityCounts = Object.fromEntries(severityOrder.map((severity) => [severity, rows.filter((row) => String(row.severity).toLowerCase() === severity).length]));
  document.querySelector("#view").innerHTML = `<div class="page-head"><div><h2>Local reports</h2><p>Exports are generated from stored records; simulated and sensor-origin events retain their source labels.</p></div></div><div class="grid network-cards"><div class="metric"><div class="label">Stored event rows</div><div class="value">${num(firstPage.total, 0)}</div><div class="sub">Current local database</div></div><div class="metric"><div class="label">Incident records</div><div class="value">${num(incidents.items.length, 0)}</div><div class="sub">Stored incident records</div></div><div class="metric"><div class="label">Available exports</div><div class="value">CSV + PDF</div><div class="sub">PDF opens the system print dialog</div></div></div><section class="panel" style="margin-top:12px"><div class="panel-head"><h3>Event export</h3><div class="toolbar"><button type="button" class="secondary tiny" id="export-pdf">Print / Save report as PDF</button><button type="button" class="primary tiny" id="export-csv">Download events CSV</button></div></div><p class="hint">CSV includes all stored event rows. The print-ready PDF report summarizes event severity and incidents and includes the latest event records. Choose “Save as PDF” in the print dialog.</p></section>`;
  document.querySelector("#export-pdf").addEventListener("click", () => {
    const generatedAt = new Date().toLocaleString();
    const severityRows = severityOrder.map((severity) => `<tr><td>${esc(severity.toUpperCase())}</td><td>${num(severityCounts[severity], 0)}</td></tr>`).join("");
    const eventRows = rows.slice(0, 100).map((row) => `<tr><td>${esc(fmt(row.timestamp))}</td><td>${esc(String(row.severity || "unknown").toUpperCase())}</td><td>${esc(row.title)}</td><td>${esc(row.asset)}</td><td>${esc(row.origin || "unknown")}</td><td>${esc(row.status || "new")}</td></tr>`).join("");
    const incidentRows = incidents.items.map((item) => `<tr><td>${esc(item.title || item.name || item.id)}</td><td>${esc(item.severity || "unknown")}</td><td>${esc(item.status || "open")}</td><td>${esc(fmt(item.updatedAt || item.updated_at || item.createdAt || item.created_at))}</td></tr>`).join("");
    const report = window.open("", "ics-sentinel-report", "width=1100,height=800");
    if (!report) { toast("Pop-up blocked", "Allow pop-ups for this local page to create the printable report.", true); return; }
    report.document.open();
    report.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ICS Sentinel SOC Report</title><style>
      @page{size:A4 landscape;margin:14mm}*{box-sizing:border-box}body{font:10px Arial,sans-serif;color:#182735;margin:0}header{border-bottom:3px solid #167d7b;padding-bottom:12px;margin-bottom:16px}h1{font-size:22px;margin:0 0 5px;letter-spacing:.04em}h2{font-size:13px;margin:20px 0 8px}p{color:#536879;line-height:1.5}.meta{display:flex;gap:24px;color:#536879;font-size:9px}.summary{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0}.metric{border:1px solid #cbd7df;padding:10px;border-radius:5px}.metric b{display:block;font-size:18px;margin-top:5px}.metric span{color:#536879;text-transform:uppercase;font-size:8px;letter-spacing:.08em}table{width:100%;border-collapse:collapse;page-break-inside:auto}thead{display:table-header-group}tr{page-break-inside:avoid}th,td{border:1px solid #d7e0e6;padding:6px;text-align:left;vertical-align:top}th{background:#edf3f6;text-transform:uppercase;font-size:8px;letter-spacing:.04em}footer{margin-top:18px;border-top:1px solid #d7e0e6;padding-top:8px;color:#657989;font-size:8px}.notice{background:#fff7e6;border:1px solid #e9d6a9;padding:8px;border-radius:4px}@media print{button{display:none}}</style></head><body>
      <header><h1>ICS SENTINEL</h1><p>Industrial Security Operations · Local SOC summary report</p><div class="meta"><span>Generated: ${esc(generatedAt)}</span><span>Prepared by: ${esc(user?.username || "local administrator")}</span><span>Scope: records currently stored in this local database</span></div></header>
      <p class="notice"><b>Data integrity note:</b> this package contains simulated training events and simulated process telemetry. OS network counters are host-level totals and are not packet capture. Review each event's origin before treating it as operational evidence.</p>
      <div class="summary"><div class="metric"><span>Total stored events</span><b>${num(rows.length, 0)}</b></div><div class="metric"><span>Incident records</span><b>${num(incidents.items.length, 0)}</b></div><div class="metric"><span>Critical events</span><b>${num(severityCounts.critical, 0)}</b></div></div>
      <h2>Event severity breakdown</h2><table><thead><tr><th>Severity</th><th>Count</th></tr></thead><tbody>${severityRows}</tbody></table>
      <h2>Incident register</h2><table><thead><tr><th>Incident</th><th>Severity</th><th>Status</th><th>Last updated</th></tr></thead><tbody>${incidentRows || '<tr><td colspan="4">No incident records found.</td></tr>'}</tbody></table>
      <h2>Latest events${rows.length > 100 ? " (first 100 of " + num(rows.length, 0) + ")" : ""}</h2><table><thead><tr><th>Timestamp</th><th>Severity</th><th>Event</th><th>Asset</th><th>Origin</th><th>Status</th></tr></thead><tbody>${eventRows || '<tr><td colspan="6">No event records found.</td></tr>'}</tbody></table>
      <footer>ICS Sentinel local report · Generated from persisted application records. This report does not independently validate event authenticity or indicate live OT packet inspection.</footer><script>window.addEventListener('load',()=>setTimeout(()=>window.print(),250));</script></body></html>`);
    report.document.close();
  });
  document.querySelector("#export-csv").addEventListener("click", () => {
    const fields = ["id","timestamp","origin","severity","category","title","description","sourceIp","destinationIp","asset","protocol","status","ruleName","detail"];
    const quote = (value) => {
      let text = String(value ?? "");
      if (/^\s*[=+\-@]/.test(text)) text = `'${text}`;
      return `"${text.replaceAll('"', '""')}"`;
    };
    const csv = [fields.join(","), ...rows.map((row) => fields.map((field) => quote(row[field])).join(","))].join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "ics-sentinel-events.csv"; anchor.click(); URL.revokeObjectURL(url);
  });
}

export async function loadAudit() {
  const result = await api("/api/soc/audit");
  document.querySelector("#view").innerHTML = `<div class="page-head"><div><h2>Analyst audit trail</h2><p>Analyst actions and detection-engine records are saved with actor, origin, timestamp, and target.</p></div></div><div class="panel"><div class="table-wrap"><table class="table"><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Origin</th></tr></thead><tbody>${result.map((entry) => `<tr><td class="mono">${esc(fmt(entry.timestamp))}</td><td>${esc(entry.actor)}</td><td>${esc(entry.action)}</td><td class="mono">${esc(entry.target)}</td><td><span class="tag ${entry.origin === "simulated" ? "sim" : "real"}">${esc(entry.origin)}</span></td></tr>`).join("") || '<tr><td colspan="5" class="empty">No audit entries.</td></tr>'}</tbody></table></div></div>`;
}
