ICS Sentinel — Windows Local SOC
================================

This is the Windows launcher and local backend for the ICS Sentinel Local SOC dashboard. It serves the classic local interface in `public/` with the authenticated API, SQLite persistence, server-side virtual process sensors, and available operating-system network counters. No package manager or UI build step is required.

The interface includes the SOC overview, event triage, incidents, assets, network, protocols, rules, simulation, reports, audit trail, and settings pages. `start_windows.bat` serves it directly from `public/`.

Install and start
-----------------

1. Install **Node.js 24 or newer** (the local store uses Node's built-in `node:sqlite`).
2. Extract the project ZIP to a writable folder.
3. Double-click `start_windows.bat`, or open PowerShell in `local-windows` and run:

   ```powershell
   node --version
   npm test
   npm start
   ```

4. Open <http://127.0.0.1:4173>.
5. On first run, create an administrator username and a password of at least 12 characters. No default account or password is shipped. The first-run setup can only create one account.
6. Keep the console open while using the dashboard. Press Ctrl+C to stop the service.

The first-run administrator is stored only in the local database. Passwords are salted and hashed with Node's `scrypt`; session identifiers are random, their hashes are stored server-side, cookies are HttpOnly and SameSite=Strict, and sessions expire after 12 hours. Login failures are temporarily rate-limited. All data APIs require the authenticated session. This single-machine package creates one administrator; it does not include multi-user management or a configurable analyst role.

Data and source labels
----------------------

The dashboard labels data by source:

- **Simulated training records:** seeded assets, incidents, and historical event examples are synthetic records included to make the existing SOC triage workflow usable. They retain the `simulated` origin and the UI labels their origin. The controlled scenario buttons only create labeled local database records; they do not scan hosts, send traffic, or contact PLCs.
- **Virtual process sensors:** a dedicated backend engine generates timestamped simulated temperature, pressure, vibration, and flow readings. The model is a bounded mean-reverting process with a slow sinusoidal setpoint and Gaussian process noise. Each sensor has an editable baseline, operating range, noise scale, anomaly thresholds, sampling interval, and cycle period. The browser receives readings over Server-Sent Events; it does not generate telemetry. Samples are stored in SQLite and survive restarts. Sensor anomalies create process-anomaly records marked `simulated`, not network-attack alerts.
- **Local network inventory/counters:** interface names and IPv4/IPv6 addresses come from Node's operating-system networking APIs. On Windows, cumulative byte and unicast-packet counters are queried through `Get-NetAdapterStatistics`; on Linux, the collector reads `/sys/class/net`. Receive/send rates are calculated only after two valid counter samples. On systems where a counter query fails or is unsupported, the UI reports it as unavailable. A local interface address identifies this host's interface; it is not an attacker address.
- **Modbus TCP lab:** The Protocol Lab includes a Modbus listener that uses a persistent virtual PLC listener on loopback. The independent terminal client and dashboard send real TCP requests to it. See the [graduation demo](../README.md).
- **Network collection scope:** no packet-capture driver, SPAN/TAP collector, remote sensor endpoint, S7 decoder, Windows/Active Directory authentication-log collector, threat-intelligence feed, IP reputation, or geolocation service is configured. The local app does detect repeated failed sign-ins to its own administrator account; it does not collect host or domain authentication logs. The network collector does not expose per-connection flows or packet payloads, and interface counters alone do not establish malicious activity. The traffic/flow view therefore stays empty instead of inventing packet counts.
- **Reports:** CSV export is generated from all stored event rows and includes event origin. The report page also provides a print-ready SOC summary (severity breakdown, incident register, and up to 100 latest events). Choose **Print / Save report as PDF**, then select **Save as PDF** in the browser/system print dialog. This is a print-to-PDF workflow, not a bundled PDF-rendering engine.

Windows interface-counter access depends on the host's available PowerShell networking cmdlets and adapter driver. Run the app locally as a normal user first; if the counter query is denied or unavailable, the network panel reports that limitation rather than claiming a capture. Do not install a packet-capture driver or monitor an OT network without authorization and a reviewed configuration.

Persistence, configuration, and backups
---------------------------------------

The launcher stores its database at:

```text
%LOCALAPPDATA%\ICSSentinel\data\ics-sentinel.sqlite
```

The SQLite schema is maintained by ordered SQL migrations in `src/migrations/`. Starting the app does not delete event history or sensor samples. Back up the database while the app is stopped; copy it to a protected location, and verify a backup by opening a copy with the same app version. To use another data folder, set `ICS_SENTINEL_DATA_DIR` before `npm start`.

Optional environment variables can be configured by copying `.env.example` to `.env` in this folder. Never add passwords, API keys, or credentials to `.env.example` or commit a real `.env`.

| Setting | Default | Purpose |
| --- | --- | --- |
| `ICS_SENTINEL_HOST` | `127.0.0.1` | Bind address; keep loopback for a single-computer installation. |
| `ICS_SENTINEL_PORT` | `4173` | Local HTTP port. |
| `ICS_SENTINEL_MODBUS_PORT` | `1502` | Virtual PLC port, bound to loopback. |
| `ICS_SENTINEL_DATA_DIR` | OS-specific | Directory containing the persistent SQLite database. |
| `ICS_SENTINEL_NETWORK_POLL_MS` | `5000` | Poll period for supported OS interface counters. |
| `ICS_SENTINEL_SESSION_TTL_HOURS` | `12` | Authenticated session lifetime (1–168 hours). |
| `ICS_SENTINEL_COOKIE_SECURE` | `0` | Set to `1` only behind correctly configured HTTPS; the default loopback server uses HTTP. |

**Do not bind this unaudited local HTTP build to `0.0.0.0` or expose it to a network.** A production or shared deployment needs TLS, hardened cookie settings, account lifecycle controls, a reviewed network boundary, and a proper database/backup strategy.

Code layout
-----------

| File | Responsibility |
| --- | --- |
| `src/server.mjs` | Starts the local app, opens the protocol listeners, and checks login sessions. |
| `src/monitoring-routes.mjs` | Login, sensor streams, and OS interface endpoints. |
| `src/soc-routes.mjs` | Dashboard counts, events, incidents, and rules. |
| `src/lab-routes.mjs` | Protocol Lab actions and training scenarios. |
| `src/modbus-lab.mjs`, `src/protocol-labs.mjs` | Parse and reply to Modbus TCP, EtherNet/IP, and MQTT messages. |
| `public/js/main.js` | Login, navigation, and live event notifications. |
| `public/js/overview.js`, `public/js/protocol-page.js` | Overview and Protocol Lab controls. |
| `public/js/soc-pages.js`, `public/js/network-pages.js` | SOC records, reports, network, and settings pages. |
| `test/*.test.mjs` | Server, monitoring, and protocol tests. |

Tests
-----

From this directory:

```powershell
npm test
```

The suite covers first-run setup, password hashing, API route protection, analyst audit records, event triage, simulated scenario labels, persisted server-side sensor samples, SSE readings, OS interface inventory/counter status, database history across reopen, and session expiration.

Troubleshooting
---------------

- **`node:sqlite` is missing:** install Node.js 24 or newer and confirm `node --version`.
- **First page shows unavailable:** verify that `public/index.html` exists and that the startup console reports the local URL.
- **Can't sign in:** use the administrator you created on this database. There is no built-in password reset or default account. Back up the database before attempting administrative recovery.
- **Network counters unavailable:** interface address discovery can still succeed while byte/packet statistics are unavailable. Check the interface name and Windows PowerShell's `Get-NetAdapterStatistics` output; the app will not claim packet capture.
- **Need a fresh demo dataset:** the seeded training rows are created only for a new/empty event database. They are not a live feed and are not repeatedly reinserted on each restart.
- **Port already in use:** ICS Sentinel may already be running. Open the local URL printed by the other server window, or close that window and start the app once. The default port is `4173`; you can set `ICS_SENTINEL_PORT` in `.env` to choose another local port.
- **Protect existing history:** do not delete `ics-sentinel.sqlite`; make a copy first before attempting recovery.

Source map
----------

- `src/server.mjs` — local HTTP server, session-gated API routes, SSE endpoints, static UI.
- `src/auth.mjs` — scrypt password verification, one-time setup, opaque expiring sessions.
- `src/store.mjs` and `src/migrations/` — SQLite persistence, schema upgrades, filters, audit data.
- `src/sensor-engine.mjs` — independent server process model, controls, stats, history, and SSE publishing.
- `src/network-monitor.mjs` — host address discovery and OS-specific interface counters.
- `src/security-detection.mjs` — cooldown-aware local-login, process, and network-counter rules and event persistence.
- `src/demo-data.mjs` — clearly labeled synthetic seed data.
- `public/` — the HTML, CSS, and JavaScript dashboard served by the Windows server.
- `test/` — built-in Node test suite.

UI interactions
---------------

Navigation and page controls are handled in the local JavaScript client. Dropdowns and filters update the current view without a full-page refresh. Incident, event, interface, and detection-rule changes are saved through the local API.
Capture a Modbus request
------------------------

On Windows, select the Npcap loopback adapter in Wireshark and run the Modbus commands from the [main README](../README.md). Use the display filter `tcp.port == 1502`. If Wireshark shows the traffic as plain TCP, use **Analyze > Decode As** and select **Modbus/TCP** for that port. Compare the transaction ID and response bytes with the alert in **Event queue**.

The default protocol ports are listed in the main README. Use `.env.example` for the supported settings. If you change a protocol port, pass it as the last argument to the terminal client.

