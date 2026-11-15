import assert from "node:assert/strict";
import { test } from "node:test";
import { withServer, jsonRequest, setup } from "./test-server.mjs";

import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sendModbusRequest } from "../src/modbus-lab.mjs";

test("a separate Modbus client changes persistent state and blocked writes reach the event queue", async () => {
  await withServer(async (base, app) => {
    await app.services.modbusLab.listen(0);
    const { port } = app.services.modbusLab.status();
    const route = "/api/modbus-lab/run";
    const statusRoute = "/api/modbus-lab/status";
    assert.equal((await jsonRequest(base, statusRoute)).response.status, 401);
    const { cookie } = await setup(base);
    const run = (action) => jsonRequest(base, route, { method: "POST", cookie, body: { action } });
    assert.equal((await run("invalid")).response.status, 400);
    assert.equal((await run("read")).data.value, 50);

    const clientPath = fileURLToPath(new URL("../modbus-client.mjs", import.meta.url));
    const client = (args, expectedCode = 0) => new Promise((resolve, reject) => {
      execFile(process.execPath, [clientPath, ...args, String(port)], (error, stdout) => {
        try {
          assert.equal(error?.code ?? 0, expectedCode, error?.message);
          resolve(JSON.parse(stdout));
        } catch (failure) {
          reject(failure);
        }
      });
    });
    assert.equal((await client(["write", "0", "65"])).value, 65);
    assert.equal((await client(["read", "0", "-"])).value, 65);
    const blocked = await client(["write", "1", "0"], 2);
    assert.equal(blocked.exceptionCode, 2);
    assert.equal((await client(["read", "1", "-"])).value, 1);
    assert.equal((await run("read")).data.value, 65);

    const timings = { read: [], allowed: [], blocked: [], invalid: [] };
    for (let trial = 0; trial < 10; trial += 1) {
      const send = (fn, register, arg, offset) => sendModbusRequest(port, fn, register, arg, 100 + trial * 4 + offset);
      const read = await send(3, 0, 1, 0);
      const allowed = await send(6, 0, 60 + trial, 1);
      const denied = await send(6, 1, 0, 2);
      const invalid = await send(3, 0, 0, 3);
      assert.equal(allowed.value, 60 + trial);
      assert.equal(denied.exceptionCode, 2);
      assert.equal(invalid.exceptionCode, 3);
      for (const [key, result] of Object.entries({ read, allowed, blocked: denied, invalid })) {
        timings[key].push(result.roundTripMs);
      }
    }
    const status = (await jsonRequest(base, statusRoute, { cookie })).data;
    assert.equal(status.lastRequest.outcome, "invalid request");
    assert.equal((await client(["read", "0", "-"])).value, 69);

    const { data } = await jsonRequest(base, "/api/soc/events?origin=modbus-lab&limit=50", { cookie });
    assert.equal(data.total, 11);
    const event = data.items.find(({ evidence }) => evidence.requestHex === blocked.requestHex);
    assert.ok(event);
    assert.equal(event.evidence.transaction, blocked.transaction);
    assert.equal(event.evidence.sourceIp, "127.0.0.1");
    assert.equal(event.evidence.destinationPort, port);
    assert.equal(event.evidence.register, 1);
    assert.equal(event.evidence.functionCode, 6);
    assert.equal(event.evidence.responseHex, blocked.responseHex);
    assert.equal(event.evidence.before, 1);
    assert.equal(event.evidence.after, 1);
    console.log("Modbus round trip samples (ms):", JSON.stringify(timings));
  });
});

test("EtherNet/IP and MQTT accept baseline requests and persist rejected wire exchanges", async () => {
  await withServer(async (base, app) => {
    const { cookie } = await setup(base);
    for (const lab of Object.values(app.services.protocolLabs)) await lab.listen(0);
    const { data: listeners } = await jsonRequest(base, "/api/protocol-labs", { cookie });
    assert.ok(listeners.enip.port);
    assert.ok(listeners.mqtt.port);
    const expected = [
      ["enip", "EtherNet/IP", 0, "0x0E", "90000e00"],
      ["mqtt", "MQTT", "22.5", "0x80", "9003000180"],
    ];
    const attempts = [];
    for (const [key, protocol, value, code, replySuffix] of expected) {
      const run = async (action) => {
        const result = await jsonRequest(base, `/api/protocol-labs/${key}/run`, {
          method: "POST", cookie, body: { action },
        });
        assert.equal(result.response.status, 200, JSON.stringify(result.data));
        return result.data;
      };
      const allowed = await run("allowed");
      assert.equal(allowed.value, value);
      const blocked = await run("blocked");
      assert.equal(blocked.code, code);
      assert.ok(blocked.frames.at(-1).responseHex.endsWith(replySuffix));
      attempts.push([protocol, blocked.frames.at(-1)]);
    }
    const { data } = await jsonRequest(base, "/api/soc/events?origin=protocol-lab", { cookie });
    assert.equal(data.total, 2);
    for (const [protocol, frame] of attempts) {
      const event = data.items.find((item) => item.protocol === protocol);
      assert.equal(event.evidence.requestHex, frame.requestHex);
      assert.equal(event.evidence.responseHex, frame.responseHex);
    }
  });
});
