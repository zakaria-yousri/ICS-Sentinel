import { defaultModbusPort, sendModbusRequest } from "./src/modbus-lab.mjs";

const [command, address, inputValue, inputPort, ...extra] = process.argv.slice(2);
const register = Number(address);
const value = Number(inputValue);
const port = Number(inputPort ?? process.env.ICS_SENTINEL_MODBUS_PORT ?? defaultModbusPort);
const isWord = (number) => Number.isInteger(number) && number >= 0 && number <= 65535;

if (!["read", "write"].includes(command) || !address || !isWord(register)
    || (command === "write" && (!inputValue || !isWord(value)))
    || (command === "read" && inputValue !== undefined && inputValue !== "-")
    || !isWord(port) || port === 0 || extra.length) {
  console.error("Usage: node modbus-client.mjs read <address> [- <port>] | write <address> <value> [port]");
  process.exitCode = 1;
} else {
  try {
    const result = await sendModbusRequest(port, command === "read" ? 3 : 6, register, command === "read" ? 1 : value);
    console.log(JSON.stringify(result, null, 2));
    if (result.exceptionCode) process.exitCode = 2;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

