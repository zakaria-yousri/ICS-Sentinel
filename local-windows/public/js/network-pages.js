import { api, patch, post } from "./api.js";
import { esc, fmt, num, toast, runControl } from "./ui.js";

let networkInterface = "";

export async function loadNetwork() {
  const [info, metrics] = await Promise.all([api("/api/network/interfaces"), api(`/api/network/metrics?limit=120`)]);
  networkInterface = info.selected || "";
  const latest = metrics.current;
  const target = document.querySelector("#view");
  target.innerHTML = `<div class="page-head"><div><h2>Local network observation</h2><p>Addresses and interface counters come from this computer's operating system. No PCAP or flow inspection is active.</p></div><span class="tag real">OS SOURCE</span></div>
    <div class="panel" style="margin-bottom:12px"><div class="panel-head"><h3>Select authorized local interface</h3><small>${esc(info.source)} · ${esc(fmt(info.collectedAt))}</small></div><div class="toolbar"><select id="interface-select">${info.interfaces.map((item) => `<option value="${esc(item.name)}"${item.name === info.selected ? " selected" : ""}>${esc(item.name)}${item.hasUsableAddress ? "" : " · loopback / no external address"}</option>`).join("")}</select><button type="button" class="secondary tiny" id="interface-refresh">Refresh inventory</button></div></div>
    ${latest?.status === "available" ? `<div class="grid network-cards"><div class="metric"><div class="label">Received bytes</div><div class="value">${num(latest.rxBytes, 0)}</div><div class="sub">${num(latest.rxPackets, 0)} received unicast packets · cumulative OS counter</div></div><div class="metric"><div class="label">Sent bytes</div><div class="value">${num(latest.txBytes, 0)}</div><div class="sub">${num(latest.txPackets, 0)} sent unicast packets · cumulative OS counter</div></div><div class="metric"><div class="label">Traffic rate</div><div class="value">${latest.rxBytesPerSecond == null ? "N/A" : `${num(latest.rxBytesPerSecond / 1024, 1)} / ${num(latest.txBytesPerSecond / 1024, 1)}`}</div><div class="sub">${latest.rxBytesPerSecond == null ? "Waiting for two successful counter samples" : "receive / send KiB/s · calculated from counter deltas"}</div></div></div>` : `<div class="panel"><span class="tag unavailable">COUNTERS UNAVAILABLE</span><p class="hint">${esc(latest?.reason || "No counters are available for this adapter.")}</p></div>`}
    <div class="grid dashboard-grid" style="margin-top:12px"><section class="panel"><div class="panel-head"><h3>Addresses assigned to selected interface</h3><span class="tag real">OS INVENTORY</span></div><div class="address-list">${(latest?.addresses || info.interfaces.find((item) => item.name === info.selected)?.addresses || []).map((address) => `<div class="address">${esc(address.family)} · ${esc(address.address)} · ${esc(address.cidr || "no CIDR")}${address.internal ? " · loopback" : ""}</div>`).join("") || '<div class="empty">No addresses reported.</div>'}</div></section><section class="panel"><div class="panel-head"><h3>Collection limits</h3></div><p class="hint">Counters are interface totals, not per-connection flows. Packet capture is not configured. A remote address, attacker identity, geolocation, or threat reputation is not inferred from these counters.</p><p class="hint">Selected source: <span class="mono">${esc(latest?.source || "Operating-system inventory only")}</span><br>Last successful collection: <span class="mono">${esc(fmt(latest?.timestamp))}</span></p></section></div>`;
  document.querySelector("#interface-select").addEventListener("change", async (event) => {
    const control = event.currentTarget;
    const previous = networkInterface;
    await runControl(control, async () => {
      const result = await post("/api/network/interface", { name: control.value });
      networkInterface = result.selected;
      await loadNetwork();
      toast("Interface selected", `${networkInterface} is now used for local counters.`);
    }, () => { control.value = previous; });
  });
  document.querySelector("#interface-refresh").addEventListener("click", loadNetwork);
}

export async function loadSettings() {
  const [info, rules] = await Promise.all([api("/api/network/interfaces"), api("/api/soc/rules")]);
  const spike = rules.find((rule) => rule.id === "rule-network-spike");
  document.querySelector("#view").innerHTML = `<div class="page-head"><div><h2>Local collection settings</h2><p>Configure the selected host interface and the rate threshold applied to supported OS counters.</p></div></div><div class="grid dashboard-grid"><section class="panel"><div class="panel-head"><h3>Selected local interface</h3></div><div class="toolbar"><select id="settings-interface">${info.interfaces.map((item) => `<option value="${esc(item.name)}"${item.name === info.selected ? " selected" : ""}>${esc(item.name)}</option>`).join("")}</select><button type="button" class="secondary tiny" id="save-interface">Save selection</button></div><p class="hint">Discovered from this machine's interface inventory. This does not discover remote devices.</p></section><section class="panel"><div class="panel-head"><h3>Traffic-rate detection threshold</h3><span class="tag real">OS COUNTERS</span></div><label class="field"><span>Bytes per second</span><input id="network-threshold" type="number" min="1" value="${esc(spike?.threshold ?? "")}"></label><button type="button" class="secondary tiny" id="save-threshold" style="margin-top:10px">Save threshold</button><p class="hint">A high rate creates a “network rate anomaly” event, not a confirmed attack. Cooldown: ${num(spike?.cooldownSeconds, 0)} seconds.</p></section></div><section class="panel" style="margin-top:12px"><h3>Collection mode</h3><p class="hint">Virtual sensors run in the backend and are labeled simulated. Real network addresses and interface counters are read from the local operating system. The Modbus TCP decoder is used by the loopback lab. OS counters are collected independently.</p></section>`;
  const saveInterface = async (control) => runControl(control, async () => {
    const result = await post("/api/network/interface", { name: document.querySelector("#settings-interface").value });
    networkInterface = result.selected;
    document.querySelector("#settings-interface").value = result.selected;
    toast("Interface selection saved", `${result.selected} is now used for local counters.`);
  }, () => { document.querySelector("#settings-interface").value = networkInterface; });
  document.querySelector("#settings-interface").addEventListener("change", (event) => {
    void saveInterface(event.currentTarget);
  });
  document.querySelector("#save-interface").addEventListener("click", (event) => {
    void saveInterface(event.currentTarget);
  });
  document.querySelector("#save-threshold").addEventListener("click", async () => {
    try { await patch("/api/soc/rules/rule-network-spike", { threshold: Number(document.querySelector("#network-threshold").value) }); toast("Detection threshold saved"); }
    catch (error) { toast("Save failed", error.message, true); }
  });
}
