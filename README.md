ICS Sentinel
============

ICS Sentinel is a small lab for testing industrial network traffic on one computer. You can send a request to a virtual device, see its reply, and check what the dashboard records when a request is blocked.

Run it
------

Install Node.js 24 or newer. On Windows, open the `local-windows` folder and run `start_windows.bat`. Keep that terminal open and visit [http://127.0.0.1:4173](http://127.0.0.1:4173). The first run asks you to create an account.

If you prefer to start it from a terminal, run `npm start` inside `local-windows`. There are no packages to install.

Try a blocked write
-------------------

Go to **Protocol Lab** and click **Set setpoint to 65**, then **Read setpoint**. The read should return `65`. Next, click **Attempt to stop pump**. That write targets register 1, which is read-only. The virtual PLC rejects it.

To see what happened, open **Event queue**, choose **Modbus lab** in the origin filter, and expand **Modbus evidence**. Compare the transaction ID and the TX and RX bytes with the output in Protocol Lab.

You can run the same test from a second terminal in `local-windows`:

```powershell
node modbus-client.mjs write 0 65
node modbus-client.mjs read 0
node modbus-client.mjs write 1 0
node modbus-client.mjs read 1
```

The third command returns Modbus exception `02` and exits with code 2. The last command reads back `1`, so you can check that the blocked write did not change the pump setting. The setpoint starts at `50` when the server restarts. Alerts are kept in SQLite.

Other protocol demos
--------------------

| Protocol | Local port | What to try |
| --- | ---: | --- |
| Modbus TCP | 1502 | Read or change register 0, then try writing to the protected register 1. |
| EtherNet/IP | 44818 | Read the virtual device's CIP Vendor ID, then try writing to that read-only attribute. |
| MQTT 3.1.1 | 1883 | Subscribe to `lab/temperature` for a sample of `22.5` °C. A subscription to `lab/control` is denied. |

The last two demos also work from the terminal:

```powershell
node protocol-client.mjs enip allowed
node protocol-client.mjs enip blocked
node protocol-client.mjs mqtt allowed
node protocol-client.mjs mqtt blocked
```

For these alerts, choose **EtherNet/IP and MQTT lab** in **Event queue** and open **Protocol evidence**.

The protocol requests are sent over TCP to listeners on `127.0.0.1`. The PLC, CIP device, and MQTT sample are part of the lab. The dashboard also includes training scenarios and generated sensor charts, which are separate from the protocol exchanges.

Tests and code
--------------

Run `npm test` in `local-windows`. The tests use local connections and cover login, event storage, and allowed and blocked protocol operations.

Start with [server.mjs](local-windows/src/server.mjs) to see how the app starts. [lab-routes.mjs](local-windows/src/lab-routes.mjs) connects the dashboard buttons to the protocol clients. The message handling is in [modbus-lab.mjs](local-windows/src/modbus-lab.mjs) and [protocol-labs.mjs](local-windows/src/protocol-labs.mjs).

For port settings, the database location, and the Wireshark walkthrough, see the [local setup notes](local-windows/README.md).

