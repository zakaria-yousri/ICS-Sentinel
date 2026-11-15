import assert from "node:assert/strict";
import { createLocalApplication } from "../src/server.mjs";

export async function withServer(run, options = {}) {
  const app = createLocalApplication({ startCollectors: false, ...options });
  await new Promise((resolve, reject) => {
    app.server.once("error", reject);
    app.server.listen(0, "127.0.0.1", resolve);
  });
  const address = app.server.address();
  try {
    return await run(`http://127.0.0.1:${address.port}`, app);
  } finally {
    app.close();
  }
}

export async function jsonRequest(base, route, { cookie, method = "GET", body } = {}) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { response, data: await response.json().catch(() => ({})) };
}

export async function setup(base, options = {}) {
  const { response, data } = await jsonRequest(base, "/api/auth/setup", {
    method: "POST",
    body: { username: "operator", password: "local-passphrase-42" },
  });
  assert.equal(response.status, 201);
  return { cookie: response.headers.get("set-cookie").split(";")[0], user: data.user, ...options };
}
