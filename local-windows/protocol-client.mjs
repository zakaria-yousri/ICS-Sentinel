import { protocolPorts, runProtocolClient } from "./src/protocol-labs.mjs";

const [protocol, action, portArg] = process.argv.slice(2);
const port = Number(portArg ?? protocolPorts[protocol]);
if (!Object.hasOwn(protocolPorts, protocol) || !["allowed", "blocked"].includes(action)
    || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("Usage: node protocol-client.mjs <enip|mqtt> <allowed|blocked> [port]");
  process.exitCode = 1;
} else {
  try {
    console.log(JSON.stringify(await runProtocolClient(protocol, port, action), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

