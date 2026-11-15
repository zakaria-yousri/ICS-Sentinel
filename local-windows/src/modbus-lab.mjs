import { createConnection, createServer } from "node:net";
import { once } from "node:events";
import { randomInt } from "node:crypto";

export const modbusHost = "127.0.0.1";
export const defaultModbusPort = 1502;

function frameWithPdu(request, pdu) {
  const header = Buffer.from(request.subarray(0, 7));
  header.writeUInt16BE(1 + pdu.length, 4);
  return Buffer.concat([header, pdu]);
}

function receiveFrames(socket, handleFrame) {
  let pending = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 7) {
      const length = pending.readUInt16BE(4);
      if (length < 2 || length > 254 || pending.readUInt16BE(2) !== 0) {
        socket.destroy(new Error("Invalid Modbus TCP header."));
        return;
      }
      if (pending.length < 6 + length) return;
      const frame = pending.subarray(0, 6 + length);
      pending = pending.subarray(6 + length);
      handleFrame(frame);
    }
  });
}

export function createModbusLab(onBlockedWrite) {
  // Address 0 is the setpoint. Address 1 is the read-only pump enable flag.
  const registers = [50, 1];
  const sockets = new Set();
  let lastRequest = null;

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.setTimeout(5000, () => socket.destroy());

    receiveFrames(socket, (request) => {
      const fn = request[7];
      const transaction = request.readUInt16BE(0);
      const exception = (code) => frameWithPdu(request, Buffer.from([fn | 128, code]));
      const register = request.length === 12 ? request.readUInt16BE(8) : null;
      const argument = request.length === 12 ? request.readUInt16BE(10) : null;
      let response;
      let outcome;
      if (fn !== 3 && fn !== 6) {
        response = exception(1);
        outcome = "unsupported function";
      } else if (request.length !== 12 || request[6] !== 1 || (fn === 3 && argument !== 1)) {
        response = exception(3);
        outcome = "invalid request";
      } else if (register >= registers.length) {
        response = exception(2);
        outcome = "invalid address";
      } else if (fn === 3) {
        const pdu = Buffer.from([3, 2, 0, 0]);
        pdu.writeUInt16BE(registers[register], 2);
        response = frameWithPdu(request, pdu);
        outcome = "read";
      } else if (register === 1) {
        response = exception(2);
        outcome = "blocked";
      } else {
        registers[register] = argument;
        response = request;
        outcome = "written";
      }
      const evidence = {
        transaction, unit: request[6], functionCode: fn, register, outcome,
        timestamp: new Date().toISOString(),
        sourceIp: socket.remoteAddress, sourcePort: socket.remotePort,
        destinationIp: socket.localAddress, destinationPort: socket.localPort,
        requestHex: request.toString("hex"), responseHex: response.toString("hex"),
      };
      if (outcome === "blocked") {
        try {
          onBlockedWrite({
            ...evidence, attemptedValue: argument, exceptionCode: 2,
            before: registers[register], after: registers[register],
          });
        } catch (error) {
          console.error("Could not save the Modbus alert:", error.message);
          response = exception(4);
          evidence.outcome = "alert storage failed";
          evidence.responseHex = response.toString("hex");
        }
      }
      lastRequest = evidence;
      socket.write(response);
    });
  });
  server.maxConnections = 32;

  return {
    async listen(port) {
      server.listen(port, modbusHost);
      await once(server, "listening");
    },
    status() {
      return { host: modbusHost, port: server.address()?.port ?? null, lastRequest };
    },
    close() {
      for (const socket of sockets) socket.destroy();
      if (server.listening) server.close();
    },
  };
}

export async function sendModbusRequest(port, functionCode, register, argument, transaction = randomInt(65536)) {
  const request = Buffer.alloc(12);
  request.writeUInt16BE(transaction, 0);
  request.writeUInt16BE(6, 4);
  request[6] = 1;
  request[7] = functionCode;
  request.writeUInt16BE(register, 8);
  request.writeUInt16BE(argument, 10);

  const socket = createConnection({ host: modbusHost, port });
  const started = performance.now();
  try {
    const response = await new Promise((resolve, reject) => {
      socket.once("error", reject);
      socket.once("close", () => reject(new Error("PLC closed before replying.")));
      socket.setTimeout(2000, () => socket.destroy(new Error("Modbus request timed out.")));
      receiveFrames(socket, resolve);
      socket.write(request);
    });
    if (response.readUInt16BE(0) !== transaction || response[6] !== request[6]) {
      throw new Error("PLC response does not match the request.");
    }
    const result = {
      transaction, functionCode, register,
      requestHex: request.toString("hex"), responseHex: response.toString("hex"),
      roundTripMs: Number((performance.now() - started).toFixed(2)),
    };
    if (response.length === 9 && response[7] === (functionCode | 128)) {
      return { ...result, exceptionCode: response[8] };
    }
    if (functionCode === 3 && response.length === 11 && response[7] === 3 && response[8] === 2) {
      return { ...result, value: response.readUInt16BE(9) };
    }
    if (functionCode === 6 && response.equals(request)) return { ...result, value: argument };
    throw new Error("Invalid PLC response.");
  } finally {
    socket.destroy();
  }
}

