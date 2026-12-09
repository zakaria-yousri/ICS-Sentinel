# ICS Sentinel

![ICS Sentinel dashboard](doc/overview.png)

ICS Sentinel is a local lab for trying a few industrial network protocols. The devices are virtual and run on the same computer.

## What you can try

- Read and write example Modbus registers.
- Try EtherNet/IP and MQTT examples.
- See allowed and blocked actions in the event list.
- Look at the asset list, rules, and reports.

## Screenshots

### Protocol lab
![Protocol lab](doc/Protocol%20Lab.png)

### Event list
![Event queue](doc/event-queue.png)

### Protocol examples
![Protocols](doc/Protocols.png)

### Asset list
![Assets](doc/Asset%20inventory.png)

### Detection rules
![Rules](doc/Detection%20rules.png)

### Incidents
![Incidents](doc/Incidents.png)

### Reports
![Reports](doc/Reports.png)

## Start on Windows

Requires Windows and Node.js 24 or newer.

1. Open local-windows.
2. Run start_windows.bat.
3. Visit http://127.0.0.1:4173.
4. Create a local account when asked.

Keep the terminal open while the app runs. Press Ctrl+C to stop it. No npm install is needed.

## Try a blocked Modbus write

In Protocol Lab, set register 0 to 65 and read it. Then try writing to register 1, which is read-only. Open Event queue to see the request and response.

More setup details are in [local-windows/README.md](local-windows/README.md). Run npm test from local-windows to run the test suite.

This lab uses virtual services on localhost. It does not connect to a real industrial controller.

## License

See LICENSE.