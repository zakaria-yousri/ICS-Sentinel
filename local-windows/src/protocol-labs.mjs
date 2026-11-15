import { createConnection, createServer } from "node:net";
import { once } from "node:events";
import { randomInt } from "node:crypto";

const host = "127.0.0.1";
export const protocolPorts = { enip: 44818, mqtt: 1883 };
const identityPath = Buffer.from("200124013001", "hex");

function enipFrame(command, session, body) {
  const header = Buffer.alloc(24);
  header.writeUInt16LE(command, 0);
  header.writeUInt16LE(body.length, 2);
  header.writeUInt32LE(session, 4);
  return Buffer.concat([header, body]);
}

function rrData(cip) {
  const header = Buffer.from("000000000000020000000000b2000000", "hex");
  header.writeUInt16LE(cip.length, 14);
  return Buffer.concat([header, cip]);
}

function mqttFrame(type, payload) {
  if (payload.length > 127) throw new Error("Lab MQTT payload exceeds 127 bytes.");
  return Buffer.concat([Buffer.from([type, payload.length]), payload]);
}

function mqttString(value) {
  const bytes = Buffer.from(value);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(bytes.length);
  return Buffer.concat([length, bytes]);
}

function mqttConnect() {
  return mqttFrame(0x10, Buffer.concat([
    Buffer.from("00044d51545404020000", "hex"), mqttString("ics-lab-client"),
  ]));
}

function attachParser(socket, protocol, onFrame) {
  let buffer = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= (protocol === "enip" ? 24 : 2)) {
      if (protocol === "mqtt" && buffer[1] >= 128) {
        socket.destroy();
        return;
      }
      const size = protocol === "enip" ? 24 + buffer.readUInt16LE(2) : 2 + buffer[1];
      if (size > 4096) {
        socket.destroy();
        return;
      }
      if (buffer.length < size) return;
      const frame = buffer.subarray(0, size);
      buffer = buffer.subarray(size);
      onFrame(frame);
      if (socket.destroyed || socket.writableEnded) return;
    }
  });
}

function handleEnip(request, state) {
  const command = request.readUInt16LE(0);
  const session = request.readUInt32LE(4);
  const body = request.subarray(24);
  if (command === 0x65 && !session && body.equals(Buffer.from("01000000", "hex"))) {
    state.session = randomInt(1, 0xffffffff);
    return { response: enipFrame(command, state.session, body), detail: "Session registered" };
  }
  if (command === 0x66 && session && session === state.session) return { close: true };
  if (command !== 0x6f || !session || session !== state.session || body.length < 18) return;
  const cip = body.subarray(16);
  if (!body.equals(rrData(cip)) || (cip[0] !== 0x0e && cip[0] !== 0x10)) return;
  if (cip[1] !== 3 || !cip.subarray(2, 8).equals(identityPath)) return;
  const reading = cip[0] === 0x0e;
  if (cip.length !== (reading ? 8 : 10)) return;
  const reply = reading ? [0x8e, 0, 0, 0, 0, 0] : [0x90, 0, 0x0e, 0];
  return {
    response: enipFrame(command, session, rrData(Buffer.from(reply))),
    blocked: !reading,
    detail: reading ? "CIP Identity Vendor ID read" : "CIP Identity class 1, instance 1, attribute 1 is read-only (status 0x0E)",
  };
}

function handleMqtt(request, state) {
  const type = request[0];
  const body = request.subarray(2);
  if (!state.connected) {
    const header = Buffer.from("00044d51545404020000", "hex");
    if (type !== 0x10 || body.length < 13 || !body.subarray(0, 8).equals(header.subarray(0, 8))
      || body.readUInt16BE(10) !== body.length - 12) return;
    state.connected = true;
    return { response: Buffer.from("20020000", "hex"), detail: "MQTT session accepted" };
  }
  if (type === 0xe0 && !body.length) return { close: true };
  if (type === 0xc0 && !body.length) return { response: Buffer.from("d000", "hex"), detail: "Ping acknowledged" };
  if (type === 0x82 && body.length >= 6 && body[body.length - 1] === 0
    && body.readUInt16BE(0) !== 0 && body.readUInt16BE(2) === body.length - 5) {
    const topic = body.subarray(4, -1).toString();
    const allowed = topic === "lab/temperature";
    const code = allowed ? 0 : 0x80;
    const ack = mqttFrame(0x90, Buffer.from([body[0], body[1], code]));
    return {
      response: ack,
      followup: allowed ? mqttFrame(0x31, Buffer.concat([mqttString(topic), Buffer.from("22.5")])) : null,
      blocked: !allowed,
      detail: allowed ? "Subscribed to the lab temperature topic" : `Subscription to "${topic}" denied (SUBACK 0x80)`,
    };
  }
}

export function createProtocolLab(protocol, onBlocked) {
  const sockets = new Set();
  let lastRequest = null;
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.setTimeout(5000, () => socket.destroy());
    const state = {};
    attachParser(socket, protocol, (request) => {
      const result = protocol === "enip" ? handleEnip(request, state) : handleMqtt(request, state);
      if (!result || result.close) return socket.end();
      if (protocol === "enip") request.copy(result.response, 12, 12, 20);
      const evidence = {
        timestamp: new Date().toISOString(), detail: result.detail,
        sourceIp: socket.remoteAddress, sourcePort: socket.remotePort,
        destinationIp: socket.localAddress, destinationPort: socket.localPort,
        requestHex: request.toString("hex"), responseHex: result.response.toString("hex"),
      };
      if (result.blocked) {
        try { onBlocked(evidence); }
        catch (error) {
          console.error("Could not save protocol alert:", error.message);
          socket.destroy();
          return;
        }
      }
      lastRequest = evidence;
      socket.write(result.response);
      if (result.followup) socket.write(result.followup);
    });
  });
  server.maxConnections = 32;
  return {
    async listen(port) {
      server.listen(port, host);
      await once(server, "listening");
    },
    status() { return { host, port: server.address()?.port ?? null, lastRequest }; },
    close() {
      for (const socket of sockets) socket.destroy();
      if (server.listening) server.close();
    },
  };
}

export async function runProtocolClient(protocol, port, action) {
  const socket = createConnection({ host, port });
  const frames = [];
  const queue = [];
  let ready;
  const stopped = new Promise((_, reject) => {
    socket.once("error", reject);
    socket.once("close", () => reject(new Error("Protocol connection closed.")));
  });
  stopped.catch(() => {});
  socket.setTimeout(2500, () => socket.destroy(new Error("Protocol request timed out.")));
  attachParser(socket, protocol, (frame) => {
    if (ready) {
      const resolve = ready;
      ready = null;
      resolve(frame);
    } else queue.push(frame);
  });
  const receive = () => Promise.race([stopped, queue.length ? Promise.resolve(queue.shift()) :
    new Promise((resolve) => { ready = resolve; })]);
  const exchange = async (request) => {
    socket.write(request);
    const response = await receive();
    frames.push({ requestHex: request.toString("hex"), responseHex: response.toString("hex") });
    return response;
  };
  try {
    if (protocol === "enip") {
      const registration = await exchange(enipFrame(0x65, 0, Buffer.from("01000000", "hex")));
      if (registration.length !== 28 || registration.readUInt16LE(0) !== 0x65
        || registration.readUInt32LE(8) !== 0) throw new Error("Invalid EtherNet/IP registration response.");
      const session = registration.readUInt32LE(4);
      const reading = action === "allowed";
      const cip = Buffer.concat([Buffer.from([reading ? 0x0e : 0x10, 3]), identityPath,
        reading ? Buffer.alloc(0) : Buffer.from([1, 0])]);
      const reply = await exchange(enipFrame(0x6f, session, rrData(cip)));
      if (reply.length < 44 || reply.readUInt16LE(0) !== 0x6f || reply.readUInt32LE(4) !== session
        || reply.readUInt32LE(8) !== 0 || reply[40] !== (reading ? 0x8e : 0x90)) {
        throw new Error("Invalid CIP response.");
      }
      if (reading && reply.length === 46 && reply[42] === 0) return { frames, value: reply.readUInt16LE(44) };
      if (!reading && reply[42] === 0x0e) return { frames, blocked: true, code: "0x0E" };
      throw new Error("Unexpected CIP status.");
    }
    const connected = await exchange(mqttConnect());
    if (!connected.equals(Buffer.from("20020000", "hex"))) throw new Error("MQTT CONNECT failed.");
    const reading = action === "allowed";
    const topic = reading ? "lab/temperature" : "lab/control";
    const sub = mqttFrame(0x82, Buffer.concat([Buffer.from([0, 1]), mqttString(topic), Buffer.from([0])]));
    const reply = await exchange(sub);
    if (reading && reply.equals(Buffer.from("9003000100", "hex"))) {
      const publication = await receive();
      const topicBytes = mqttString(topic);
      if (publication[0] !== 0x31 || !publication.subarray(2, 2 + topicBytes.length).equals(topicBytes)) {
        throw new Error("Invalid MQTT publication.");
      }
      return { frames, value: publication.subarray(2 + topicBytes.length).toString(), publicationHex: publication.toString("hex") };
    }
    if (!reading && reply.equals(Buffer.from("9003000180", "hex"))) return { frames, blocked: true, code: "0x80" };
    throw new Error("Unexpected MQTT subscription response.");
  } finally {
    socket.destroy();
  }
}

