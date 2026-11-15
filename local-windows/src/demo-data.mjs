const ago = (minutes, now) => new Date(now - minutes * 60_000).toISOString();

export function makeDemoData(now = Date.now()) {
  const assets = [
    { id: "plc-line-01", name: "PLC · Line 01", type: "Programmable logic controller", ip: "10.20.3.21", protocol: "Modbus TCP", zone: "Cell / Area 1", criticality: "critical", status: "online", vendor: "Siemens", firmware: "V4.5.2" },
    { id: "hmi-operator-01", name: "HMI · Operator 01", type: "Operator workstation", ip: "10.20.1.18", protocol: "OPC UA", zone: "Operations", criticality: "high", status: "online", vendor: "Rockwell Automation", firmware: "FactoryTalk 13.0" },
    { id: "eng-ws-01", name: "ENG-WS-01", type: "Engineering workstation", ip: "10.20.1.50", protocol: "SSH / Modbus TCP", zone: "Engineering", criticality: "high", status: "online", vendor: "Dell", firmware: "Windows 10 IoT" },
    { id: "sensor-tank-04", name: "Tank 04 · Sensor", type: "Process sensor", ip: "10.20.3.44", protocol: "MQTT", zone: "Cell / Area 1", criticality: "medium", status: "online", vendor: "Endress+Hauser", firmware: "1.8.7" },
    { id: "hist-01", name: "HIST-01", type: "Historian", ip: "10.20.2.15", protocol: "OPC UA", zone: "Supervisory", criticality: "high", status: "degraded", vendor: "AVEVA", firmware: "2023 R2" },
    { id: "broker-01", name: "MQTT Broker", type: "Message broker", ip: "10.20.2.30", protocol: "MQTT", zone: "Supervisory", criticality: "medium", status: "online", vendor: "Eclipse Mosquitto", firmware: "2.0.18" },
    { id: "fw-ot-01", name: "OT-FW-01", type: "Industrial firewall", ip: "10.20.0.1", protocol: "EtherNet/IP", zone: "Purdue L3.5", criticality: "critical", status: "online", vendor: "Fortinet", firmware: "7.2.8" },
  ];
  const rules = [
    { id: "rule-auth-burst", name: "Repeated authentication failures", description: "Flags clustered failed logins against OT access points.", severity: "high", protocol: "SSH", enabled: true, detections: 7 },
    { id: "rule-port-sweep", name: "OT subnet port sweep", description: "Detects sequential probes crossing an OT zone boundary.", severity: "high", protocol: "TCP", enabled: true, detections: 3 },
    { id: "rule-new-peer", name: "Unapproved Modbus peer", description: "Flags a new source initiating control-protocol traffic.", severity: "critical", protocol: "Modbus TCP", enabled: true, detections: 2 },
    { id: "rule-beaconing", name: "Potential outbound beacon", description: "Highlights repeated outbound connections from an OT asset.", severity: "critical", protocol: "DNS / HTTPS", enabled: true, detections: 1 },
    { id: "rule-register-write", name: "Unexpected PLC register write", description: "Compares controller writes with approved engineering windows.", severity: "critical", protocol: "Modbus TCP", enabled: true, detections: 1 },
    { id: "rule-mqtt-publisher", name: "Unknown MQTT publisher", description: "Detects telemetry from an unregistered broker publisher.", severity: "medium", protocol: "MQTT", enabled: true, detections: 2 },
  ];
  const events = [
    { id: "evt-demo-auth-01", offset: 3, severity: "high", category: "Credential access", title: "Repeated login failures on ENG-WS-01", description: "12 failed authentication attempts observed in a 90-second window.", sourceIp: "198.51.100.29", destinationIp: "10.20.1.50", asset: "ENG-WS-01", protocol: "SSH", status: "new", confidence: 96, ruleName: "Repeated authentication failures", mitreTechnique: "T1110 · Brute Force", detail: "Simulation baseline record. Source address is in the RFC 5737 TEST-NET-2 documentation range; no external host was contacted." },
    { id: "evt-demo-write-01", offset: 11, severity: "critical", category: "Unauthorized control", title: "Unapproved Modbus write attempt", description: "Write-single-register request targeted a restricted PLC address.", sourceIp: "10.20.1.50", destinationIp: "10.20.3.21", asset: "PLC · Line 01", protocol: "Modbus TCP", status: "investigating", confidence: 91, ruleName: "Unapproved Modbus peer", mitreTechnique: "T0855 · Unauthorized Command Message", detail: "Recorded as a simulated lab event for analyst workflow demonstration. No PLC register was changed." },
    { id: "evt-demo-mqtt-01", offset: 24, severity: "medium", category: "Telemetry integrity", title: "Unregistered MQTT publisher", description: "A non-inventory publisher attempted to publish to the tank telemetry topic.", sourceIp: "10.20.3.90", destinationIp: "10.20.2.30", asset: "MQTT Broker", protocol: "MQTT", status: "acknowledged", confidence: 83, ruleName: "Unknown MQTT publisher", mitreTechnique: "T0830 · Adversary-in-the-Middle", detail: "Publisher ID is not present in the simulated asset inventory. This event was seeded for demonstration." },
    { id: "evt-demo-scan-01", offset: 49, severity: "high", category: "Discovery", title: "Sequential connection attempts across OT zone", description: "A single source probed multiple services on the PLC subnet.", sourceIp: "198.51.100.44", destinationIp: "10.20.3.21", asset: "PLC · Line 01", protocol: "TCP", status: "closed", confidence: 88, ruleName: "OT subnet port sweep", mitreTechnique: "T0846 · Remote System Discovery", detail: "Test-range address used in seeded lab data. No network scan was run." },
    { id: "evt-demo-beacon-01", offset: 95, severity: "critical", category: "Potential malware", title: "Potential outbound beacon from HIST-01", description: "Periodic outbound DNS activity deviated from the historian baseline.", sourceIp: "10.20.2.15", destinationIp: "203.0.113.18", asset: "HIST-01", protocol: "DNS", status: "new", confidence: 76, ruleName: "Potential outbound beacon", mitreTechnique: "T1071 · Application Layer Protocol", detail: "Destination is in the RFC 5737 TEST-NET-3 documentation range. This is a simulated indicator, not threat-intelligence enrichment." },
    { id: "evt-demo-thermal-01", offset: 177, severity: "low", category: "Process anomaly", title: "Process temperature nearing advisory threshold", description: "Tank 04 temperature reached 72.4°C; advisory threshold is 70°C.", sourceIp: "10.20.3.44", destinationIp: "10.20.2.30", asset: "Tank 04 · Sensor", protocol: "MQTT", status: "acknowledged", confidence: 69, ruleName: "Process telemetry threshold", mitreTechnique: "Operational anomaly", detail: "Synthetic telemetry point generated by the local simulation dataset." },
  ].map(({ offset, ...event }) => ({ ...event, timestamp: ago(offset, now), origin: "simulated" }));
  const incidents = [
    { id: "inc-demo-001", title: "Unapproved write attempt · Line 01", severity: "critical", status: "investigating", owner: "A. Rahman", summary: "Validate the engineering workstation session and preserve the simulated event context. No controller state changed.", eventCount: 1, createdAt: ago(11, now), updatedAt: ago(7, now), origin: "simulated" },
    { id: "inc-demo-002", title: "Repeated access attempts · ENG-WS-01", severity: "high", status: "open", owner: "Unassigned", summary: "Review the authentication burst and confirm the workstation access policy.", eventCount: 1, createdAt: ago(3, now), updatedAt: ago(3, now), origin: "simulated" },
  ];
  const audit = [
    { id: "audit-demo-01", timestamp: ago(7, now), actor: "A. Rahman", action: "Incident moved to investigating", target: "inc-demo-001", origin: "simulated" },
    { id: "audit-demo-02", timestamp: ago(12, now), actor: "Detection engine", action: "Detection rule matched", target: "evt-demo-write-01", origin: "simulated" },
    { id: "audit-demo-03", timestamp: ago(49, now), actor: "Detection engine", action: "Port sweep alert closed", target: "evt-demo-scan-01", origin: "simulated" },
  ];
  return { assets, rules, events, incidents, audit };
}
