import { api, post } from "./api.js";
import { esc, toast } from "./ui.js";
import { loadOverview, closeSensorStream } from "./overview.js";
import { loadEvents, loadIncidents, loadAssets, loadProtocols, loadRules, loadReports, loadAudit } from "./soc-pages.js";
import { loadNetwork, loadSettings } from "./network-pages.js";
import { renderSimulation, updateModbusStatus } from "./protocol-page.js";

const app = document.querySelector("#app");
let user;
let activeView = "overview";
let stream;
let refreshTimer;

async function renderAuth() {
  let status;
  try { status = await api("/api/auth/status"); }
  catch { authShell("Service unavailable", "Start the local service again and refresh this page.", false); return; }
  try {
    const session = await api("/api/auth/me");
    user = session.user;
    renderShell();
    await loadView();
    return;
  } catch {}
  authShell(status.needsSetup ? "Create the local administrator" : "Sign in to ICS Sentinel", status.needsSetup
    ? "This one-time setup creates the administrator account. The password is salted and hashed on this computer."
    : "Your SOC records and monitoring controls are protected by a local session.", status.needsSetup);
}

function authShell(title, copy, setup) {
  app.innerHTML = `<main class="auth-shell"><section class="auth-card">
    <div class="brand-mark"><span class="brand-shield">IS</span><span><b>ICS SENTINEL</b><small>INDUSTRIAL SECURITY OPERATIONS</small></span></div>
    <p class="eyebrow">LOCAL MONITORING CONSOLE · LOOPBACK ONLY</p><h1>${esc(title)}</h1><p class="auth-copy">${esc(copy)}</p>
    <form id="auth-form" autocomplete="on">
      ${setup ? '<label class="field"><span>Username</span><input name="username" minlength="3" maxlength="48" autocomplete="username" required></label>' : '<label class="field"><span>Username</span><input name="username" autocomplete="username" required></label>'}
      <label class="field"><span>Password${setup ? " · at least 12 characters" : ""}</span><input name="password" type="password" minlength="${setup ? 12 : 1}" autocomplete="${setup ? "new-password" : "current-password"}" required></label>
      <button class="primary full" type="submit">${setup ? "Create administrator" : "Sign in"}</button><div class="error" id="auth-error" role="alert"></div>
    </form>
    <p class="hint">The service binds to this computer only by default. Do not expose it to a network without TLS and a security review.</p>
  </section></main>`;
  document.querySelector("#auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const error = document.querySelector("#auth-error");
    const button = event.currentTarget.querySelector("button");
    button.disabled = true;
    error.textContent = "";
    try {
      const session = await post(setup ? "/api/auth/setup" : "/api/auth/login", {
        username: form.get("username"), password: form.get("password"),
      });
      user = session.user;
      renderShell();
      await loadView();
    } catch (cause) {
      error.textContent = cause.message;
      button.disabled = false;
    }
  });
}

const nav = [
  ["overview", "◫", "Overview"],
  ["events", "◇", "Event queue"],
  ["incidents", "!", "Incidents"],
  ["assets", "▦", "Asset inventory"],
  ["network", "⌁", "Network"],
  ["protocols", "⇄", "Protocols"],
  ["rules", "⊞", "Detection rules"],
  ["simulation", "⚑", "Protocol Lab"],
  ["reports", "▤", "Reports"],
  ["audit", "≡", "Audit trail"],
  ["settings", "⚙", "Settings"],
];

function renderShell() {
  app.innerHTML = `<div class="shell">
    <aside class="sidebar">
      <div class="brand-mark"><span class="brand-shield">IS</span><span><b>ICS SENTINEL</b><small>Local SOC console</small></span></div>
      <nav class="nav-list" aria-label="Main navigation">${nav.map(([id, icon, label]) => `<button type="button" class="nav-link${id === activeView ? " active" : ""}" data-view="${id}"><span class="nav-icon">${icon}</span>${label}</button>`).join("")}</nav>
    </aside>
    <main class="main">
      <header class="topbar"><div><h1 id="page-title">Overview</h1></div><div class="topbar-right"><span class="user-pill">${esc(user.username)}</span><button type="button" class="secondary tiny" id="theme-button">Light theme</button><button type="button" class="secondary tiny" id="logout">Sign out</button></div></header>
      <section id="view"></section>
    </main>
  </div>`;
  app.dataset.view = activeView;
  document.documentElement.dir = "ltr";
  document.documentElement.lang = "en";
  app.onclick = (event) => {
    // Only navigation/action buttons change pages. The #app shell also has
    // data-view for styling and must never catch clicks from its child controls.
    const button = event.target.closest?.("button[data-view]");
    if (!button || !app.contains(button)) return;
    event.preventDefault();
    activeView = button.dataset.view;
    app.dataset.view = activeView;
    document.querySelectorAll("[data-view]").forEach((node) => node.classList.toggle("active", node.dataset.view === activeView));
    void loadView();
    if (window.matchMedia("(max-width: 680px)").matches) {
      document.querySelector(".main")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };
  document.querySelector("#logout").addEventListener("click", async () => {
    try { await post("/api/auth/logout"); } finally { clearInterval(refreshTimer); stream?.close(); closeSensorStream(); renderAuth(); }
  });
  document.querySelector("#theme-button").addEventListener("click", (event) => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("ics-theme", next);
    event.currentTarget.textContent = next === "dark" ? "Light theme" : "Dark theme";
  });
  const theme = localStorage.getItem("ics-theme") || "dark";
  document.documentElement.dataset.theme = theme;
  document.querySelector("#theme-button").textContent = theme === "dark" ? "Light theme" : "Dark theme";
  connectEvents();
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => { if (activeView === "overview") loadOverview().catch(() => {}); if (activeView === "simulation") updateModbusStatus(); }, 5_000);
}

function connectEvents() {
  stream?.close();
  stream = new EventSource("/api/events/stream");
  stream.addEventListener("security-event", (message) => {
    const event = JSON.parse(message.data);
    toast(event.title, `${event.severity.toUpperCase()} · ${event.origin === "simulated" ? "SIMULATED" : event.origin === "modbus-lab" ? "MODBUS LAB" : event.origin === "protocol-lab" ? event.protocol : "OS sensor event"}`, event.severity === "critical");
    if (activeView === "events") loadEvents().catch(() => {});
    if (activeView === "simulation" && event.origin === "modbus-lab") updateModbusStatus();
    if (activeView === "overview") loadOverview().catch(() => {});
  });
}

async function loadView() {
  const title = nav.find(([id]) => id === activeView)?.[2] || "Overview";
  document.querySelector("#page-title").textContent = title;
  const target = document.querySelector("#view");
  target.innerHTML = '<div class="panel empty">Loading records from the local database…</div>';
  try {
    if (activeView === "overview") await loadOverview();
    else if (activeView === "events") await loadEvents();
    else if (activeView === "incidents") await loadIncidents();
    else if (activeView === "assets") await loadAssets();
    else if (activeView === "network") await loadNetwork();
    else if (activeView === "protocols") await loadProtocols();
    else if (activeView === "rules") await loadRules();
    else if (activeView === "simulation") await renderSimulation();
    else if (activeView === "reports") await loadReports();
    else if (activeView === "audit") await loadAudit();
    else if (activeView === "settings") await loadSettings();
  } catch (error) {
    target.innerHTML = `<div class="panel empty">Data unavailable · ${esc(error.message)} <button type="button" class="secondary tiny" id="retry">Retry</button></div>`;
    document.querySelector("#retry")?.addEventListener("click", loadView);
  }
}

async function init() {
  await renderAuth();
}

init().catch((error) => {
  app.innerHTML = `<main class="auth-shell"><section class="auth-card"><h1>ICS Sentinel could not start</h1><p class="auth-copy">${esc(error.message)}</p></section></main>`;
});
