# ICS Sentinel

> A local industrial network security lab for exploring OT protocols, policy enforcement, and event evidence.

![ICS Sentinel dashboard overview](doc/overview.png)

## What is ICS Sentinel?

ICS Sentinel is a hands-on, single-computer lab for safely exploring industrial network traffic. Send requests to virtual devices, observe protocol replies, and inspect how the dashboard records allowed and blocked activity. The PLC, EtherNet/IP device, and MQTT sample run locally.

## Highlights

- **Protocol Lab:** exercise Modbus TCP, EtherNet/IP, and MQTT examples.
- **Policy enforcement:** try read-only registers and attributes, then inspect rejected writes.
- **Event queue:** review alerts and protocol evidence, including transaction IDs and TX/RX bytes.
- **Asset inventory and detection rules:** explore monitoring views.
- **Reports and training scenarios:** use generated examples.

## Screenshots

### Protocol Lab

![Protocol Lab](doc/Protocol%20Lab.png)

### Event queue

![Event queue](doc/event-queue.png)

### Protocols

![Protocols](doc/Protocols.png)

### Asset inventory

![Asset inventory](doc/Asset%20inventory.png)

### Detection rules

![Detection rules](doc/Detection%20rules.png)

### Incidents

![Incidents](doc/Incidents.png)

### Reports

![Reports](doc/Reports.png)

## Quick start (Windows)

**Requirements:** Node.js 24 or newer.

1. Open `local-windows`.
2. Run `start_windows.bat` and leave the terminal open.
3. Visit [http://127.0.0.1:4173](http://127.0.0.1:4173).
4. Create an account on first launch.

To start from a terminal, run `npm start` inside `local-windows`. No package installation is required. For port settings, database location, and the Wireshark walkthrough, see [`local-windows/README.md`](local-windows/README.md).

## Try a blocked Modbus write

1. In **Protocol Lab**, select **Set setpoint to 65**, then **Read setpoint**. The read should return `65`.
2. Select **Attempt to stop pump**. This targets register 1, which is read-only, so the virtual PLC rejects the write.
3. Open **Event queue**, choose **Modbus lab** in the origin filter, and expand **Modbus evidence**. Compare the transaction ID and TX/RX bytes with Protocol Lab.

## Other protocol demos

| Protocol | Local port | Try this |
| --- | ---: | --- |
| Modbus TCP | `1502` | Read or change register 0, then try writing protected register 1. |
| EtherNet/IP | `44818` | Read the virtual device’s CIP Vendor ID, then try writing to that read-only attribute. |
| MQTT 3.1.1 | `1883` | Subscribe to `lab/temperature` for a sample of 22.5 °C; a subscription to `lab/control` is denied. |

The protocol requests use TCP listeners on `127.0.0.1`. The dashboard also includes training scenarios and generated sensor charts, separate from the protocol exchanges.

## Tests and code map

Run `npm test` inside `local-windows`. Tests use local connections and cover login, event storage, and allowed and blocked protocol operations.

- [`server.mjs`](local-windows/src/server.mjs): application startup.
- [`lab-routes.mjs`](local-windows/src/lab-routes.mjs): dashboard actions and protocol clients.
- [`modbus-lab.mjs`](local-windows/src/modbus-lab.mjs) and [`protocol-labs.mjs`](local-windows/src/protocol-labs.mjs): protocol message handling.
- [`local-windows/README.md`](local-windows/README.md): setup and troubleshooting notes.
