# ICS Sentinel — Windows Local SOC

This directory contains the Windows launcher and local backend for the ICS Sentinel Local SOC dashboard. The app serves the interface from `public/` and includes an authenticated API, SQLite persistence, server-side virtual process sensors, and supported operating-system network counters. No package manager or UI build step is required.

The dashboard includes SOC overview, event triage, incidents, assets, network, protocols, rules, simulation, reports, audit trail, and settings. `start_windows.bat` starts the app and serves the files in `public/`.

## Install and start

**Requirements:** Windows and Node.js 24 or newer. The local store uses Node’s built-in `node:sqlite`.

1. Extract the project ZIP to a writable folder.
2. Double-click `start_windows.bat`, or open PowerShell in `local-windows` and run the following commands.

```powershell
node --version
npm start
```

3. Open [http://127.0.0.1:4173](http://127.0.0.1:4173).
4. On first launch, create an administrator username and a password of at least 12 characters. No default account or password is included. First-run setup creates the single local administrator account.
5. Keep the console open while using the dashboard. Press `Ctrl+C` to stop the service.

Run the test suite separately from this directory with `npm test`.

The administrator account is stored in the local database. Passwords are salted and hashed with Node’s `scrypt`; session identifiers are random, their hashes are stored server-side, cookies are `HttpOnly` and `SameSite=Strict`, and sessions expire after 12 hours. Login failures are temporarily rate-limited, and data APIs require an authenticated session. This single-machine package does not include multi-user management or a configurable analyst role.

## Data sources and collection scope

The dashboard labels data by source: 

- **Simulated training records:** seeded assets, incidents, and historical event examples are synthetic records for the SOC triage workflow. They retain the `simulated` origin. Scenario buttons add labeled records to the local database; they do not scan hosts, send traffic, or contact PLCs.
- **Virtual process sensors:** a backend engine generates simulated temperature, pressure, vibration, and flow readings. The bounded mean-reverting model uses a slow sinusoidal setpoint and Gaussian process noise. Each sensor has an editable baseline, operating range, noise scale, anomaly thresholds, sampling interval, and cycle period. Readings are sent to the browser over Server-Sent Events and stored in SQLite across restarts. Sensor anomalies are marked `simulated` process anomalies, not network-attack alerts.
- **Local network inventory and counters:** interface names and IPv4/IPv6 addresses come from Node’s operating-system networking APIs. On Windows, cumulative byte and unicast-packet counters use `Get-NetAdapterStatistics`; on Linux, the collector reads `/sys/class/net`. Rates are calculated after two valid samples. Unsupported or failed counters are reported as unavailable. A local interface address identifies this host, not an attacker.
- **Modbus TCP lab:** Protocol Lab and the terminal client send real TCP requests to a virtual PLC listener bound to loopback. See [Try a blocked Modbus write](#try-a-blocked-modbus-write).
- **Network collection limits:** the app does not configure a packet-capture driver, SPAN/TAP collector, remote sensor, S7 decoder, Windows/Active Directory authentication-log collector, threat-intelligence feed, IP reputation, or geolocation service. It detects repeated failed sign-ins to its own administrator account but does not collect host or domain authentication logs. The network collector does not provide per-connection flows or packet payloads; interface counters alone do not establish malicious activity. The traffic/flow view stays empty rather than inventing packet counts.
- **Reports:** CSV export includes all stored event rows and their origin. The report page also provides a print-ready SOC summary with a severity breakdown, incident register, and up to 100 latest events. Choose **Print / Save report as PDF**, then select **Save as PDF** in the browser or system print dialog. This uses the print-to-PDF workflow; it is not a bundled PDF-rendering engine.

Windows interface-counter access depends on the available PowerShell networking cmdlets and adapter driver. Run the app locally as a normal user first. If a counter query is denied or unavailable, the network panel reports that limitation instead of claiming packet capture. Do not install a packet-capture driver or monitor an OT network without authorization and a reviewed configuration.

## Try a blocked Modbus write

The virtual PLC starts register 0 at `50`; register 1 is read-only. In **Protocol Lab**, set register 0 to `65` and read it back. Then attempt to write `0` to register 1. The PLC rejects the write. Open **Event queue**, filter by **Modbus lab**, and expand **Modbus evidence** to compare the transaction ID and request/response bytes.

You can run the same requests from a second PowerShell window in `local-windows` while the app is running:

```powershell
node modbus-client.mjs write 0 65
node modbus-client.mjs read 0
node modbus-client.mjs write 1 0
node modbus-client.mjs read 1
```

The third command returns Modbus exception `02` and exits with code 2. The final read confirms the protected register remains unchanged. The same request sequence is documented in the [main README](../README.md).

## Capture a Modbus request in Wireshark

1. Start ICS Sentinel and open Wireshark.
2. Select the Npcap loopback adapter.
3. Start a capture, then run the Modbus commands above from a second terminal.
4. Apply the display filter `tcp.port == 1502`.
5. If Wireshark displays plain TCP, choose **Analyze > Decode As**, then select **Modbus/TCP** for the relevant port.
6. Compare the transaction ID and response bytes with the evidence shown in **Event queue**.

The virtual PLC binds to loopback. Its default port is `1502`; see the configuration table below for supported settings. If you change the Modbus port, pass the new port as the final argument to `modbus-client.mjs`.

## Persistence, configuration, and backups

The launcher stores its database at:

```text
%LOCALAPPDATA%\ICSSentinel\data\ics-sentinel.sqlite
```

The SQLite schema is maintained by ordered SQL migrations in `src/migrations/`. Starting the app does not delete event history or sensor samples. Back up the database while the app is stopped. Copy it to a protected location, and verify a backup by opening a copy with the same app version. To use another data folder, set `ICS_SENTINEL_DATA_DIR` before starting the app.

Optional environment variables can be configured by copying `.env.example` to `.env` in this directory. Never put passwords, API keys, or credentials in `.env.example`, and do not commit a real `.env` file.

| Setting | Default | Purpose |
| --- | --- | --- |
| `ICS_SENTINEL_HOST` | `127.0.0.1` | Bind address. Keep loopback for a single-computer installation. |
| `ICS_SENTINEL_PORT` | `4173` | Local HTTP port. |
| `ICS_SENTINEL_MODBUS_PORT` | `1502` | Virtual PLC port, bound to loopback. |
| `ICS_SENTINEL_DATA_DIR` | OS-specific | Directory containing the persistent SQLite database. |
| `ICS_SENTINEL_NETWORK_POLL_MS` | `5000` | Poll interval for supported OS interface counters. |
| `ICS_SENTINEL_SESSION_TTL_HOURS` | `12` | Authenticated session lifetime, from 1 to 168 hours. |
| `ICS_SENTINEL_COOKIE_SECURE` | `0` | Set to `1` only behind correctly configured HTTPS. The default loopback server uses HTTP. |

> **Keep this build local.** Do not bind the unaudited local HTTP app to `0.0.0.0` or expose it to a network. A production or shared deployment requires TLS, hardened cookie settings, account lifecycle controls, a reviewed network boundary, and an appropriate database and backup strategy.

## Code layout

| File | Responsibility |
| --- | --- |
| `src/server.mjs` | Starts the local app, opens protocol listeners, and checks login sessions. |
| `src/monitoring-routes.mjs` | Login, sensor streams, and OS interface endpoints. |
| `src/soc-routes.mjs` | Dashboard counts, events, incidents, and rules. |
| `src/lab-routes.mjs` | Protocol Lab actions and training scenarios. |
| `src/modbus-lab.mjs`, `src/protocol-labs.mjs` | Parse and reply to Modbus TCP, EtherNet/IP, and MQTT messages. |
| `public/js/main.js` | Login, navigation, and live event notifications. |
| `public/js/overview.js`, `public/js/protocol-page.js` | Overview and Protocol Lab controls. |
| `public/js/soc-pages.js`, `public/js/network-pages.js` | SOC records, reports, network, and settings pages. |
| `test/*.test.mjs` | Server, monitoring, and protocol tests. |

## Tests

Run the suite from this directory:

```powershell
npm test
```

The suite covers first-run setup, password hashing, API route protection, audit records, event triage, simulated scenario labels, persisted server-side sensor samples, SSE readings, OS interface inventory and counter status, database history across reopen, and session expiration.

## Troubleshooting

- **`node:sqlite` is missing:** install Node.js 24 or newer and confirm the version with `node --version`.
- **The first page shows unavailable:** verify that `public/index.html` exists and that the startup console reports the local URL.
- **You cannot sign in:** use the administrator created for this database. There is no built-in password reset or default account. Back up the database before attempting administrative recovery.
- **Network counters are unavailable:** interface discovery can work while byte or packet statistics are unavailable. Check the interface name and the output of Windows PowerShell’s `Get-NetAdapterStatistics`; the app does not claim packet capture.
- **You need a fresh demo dataset:** seeded training rows are created only for a new or empty event database. They are not a live feed and are not reinserted on every restart.
- **The port is already in use:** ICS Sentinel may already be running. Open the local URL printed by the other server window, or close that window and start the app once. The default port is `4173`; set `ICS_SENTINEL_PORT` in `.env` to choose another local port.
- **You need to protect existing history:** do not delete `ics-sentinel.sqlite`. Make a copy before attempting recovery.

## Source map

- `src/server.mjs` — local HTTP server, session-gated API routes, SSE endpoints, and static UI.
- `src/auth.mjs` — scrypt password verification, one-time setup, and opaque expiring sessions.
- `src/store.mjs` and `src/migrations/` — SQLite persistence, schema upgrades, filters, and audit data.
- `src/sensor-engine.mjs` — server-side process model, controls, statistics, history, and SSE publishing.
- `src/network-monitor.mjs` — host address discovery and OS-specific interface counters.
- `src/security-detection.mjs` — cooldown-aware local-login, process, and network-counter rules and event persistence.
- `src/demo-data.mjs` — clearly labeled synthetic seed data.
- `public/` — HTML, CSS, and JavaScript dashboard served by the Windows launcher.
- `test/` — built-in Node.js test suite.

## UI interactions

Navigation and page controls are handled in the local JavaScript client. Dropdowns and filters update the current view without a full-page refresh. Incident, event, interface, and detection-rule changes are saved through the local API.
