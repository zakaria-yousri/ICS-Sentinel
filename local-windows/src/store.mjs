import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { makeDemoData } from "./demo-data.mjs";

const json = (value) => JSON.stringify(value);
const parse = (value) => JSON.parse(value);

export function openStore(databasePath = ":memory:") {
  const db = new DatabaseSync(databasePath);
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);");
  const migrationsDirectory = new URL("./migrations/", import.meta.url);
  for (const file of readdirSync(migrationsDirectory).filter((name) => name.endsWith(".sql")).sort()) {
    const version = file.replace(/\.sql$/, "");
    if (db.prepare("SELECT 1 FROM schema_migrations WHERE version=?").get(version)) continue;
    db.exec("BEGIN EXCLUSIVE");
    try {
      db.exec(readFileSync(new URL(`./migrations/${file}`, import.meta.url), "utf8"));
      db.prepare("INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)").run(version, new Date().toISOString());
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const assetInsert = db.prepare("INSERT OR IGNORE INTO assets(id,payload) VALUES(?,?)");
  const eventInsert = db.prepare("INSERT OR IGNORE INTO events(id,timestamp,severity,status,origin,asset,protocol,payload) VALUES(?,?,?,?,?,?,?,?)");
  const incidentInsert = db.prepare("INSERT OR IGNORE INTO incidents(id,updated_at,status,severity,payload) VALUES(?,?,?,?,?)");
  const ruleInsert = db.prepare("INSERT OR IGNORE INTO rules(id,name,enabled,payload) VALUES(?,?,?,?)");
  const auditInsert = db.prepare("INSERT OR IGNORE INTO audit(id,timestamp,payload) VALUES(?,?,?)");
  const eventPayload = (event) => event;
  const incidentPayload = (incident) => incident;

  function seed() {
    if (db.prepare("SELECT COUNT(*) AS count FROM events").get().count > 0) return;
    const demo = makeDemoData();
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of demo.assets) assetInsert.run(row.id, json(row));
      for (const row of demo.events) eventInsert.run(row.id, row.timestamp, row.severity, row.status, row.origin, row.asset, row.protocol, json(eventPayload(row)));
      for (const row of demo.incidents) incidentInsert.run(row.id, row.updatedAt, row.status, row.severity, json(incidentPayload(row)));
      for (const row of demo.rules) ruleInsert.run(row.id, row.name, row.enabled ? 1 : 0, json(row));
      for (const row of demo.audit) auditInsert.run(row.id, row.timestamp, json(row));
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  seed();

  return {
    db,
    close: () => db.close(),
    assets: {
      list: () => db.prepare("SELECT payload FROM assets ORDER BY id").all().map((r) => parse(r.payload)),
    },
    events: {
      list: ({ severity, status, origin, search, limit = 50, offset = 0 } = {}) => {
        const where = [];
        const values = [];
        for (const [column, value] of [["severity", severity], ["status", status], ["origin", origin]]) {
          if (value && value !== "all") { where.push(`${column} = ?`); values.push(value); }
        }
        if (search?.trim()) {
          const term = `%${search.trim().toLowerCase()}%`;
          where.push("(lower(payload) LIKE ?)");
          values.push(term);
        }
        const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
        const boundedLimit = Math.max(1, Math.min(500, Number(limit) || 50));
        const boundedOffset = Math.max(0, Math.min(1_000_000, Number(offset) || 0));
        const items = db.prepare(`SELECT payload FROM events ${clause} ORDER BY timestamp DESC,id DESC LIMIT ? OFFSET ?`).all(...values, boundedLimit, boundedOffset).map((r) => parse(r.payload));
        const total = db.prepare(`SELECT COUNT(*) AS count FROM events ${clause}`).get(...values).count;
        return { items, total, limit: boundedLimit, offset: boundedOffset };
      },
      get: (id) => {
        const row = db.prepare("SELECT payload FROM events WHERE id = ?").get(id);
        return row ? parse(row.payload) : undefined;
      },
      add: (row) => eventInsert.run(row.id, row.timestamp, row.severity, row.status, row.origin, row.asset, row.protocol, json(row)),
      update: (id, update) => {
        const current = db.prepare("SELECT payload FROM events WHERE id = ?").get(id);
        if (!current) return undefined;
        const next = { ...parse(current.payload), ...update };
        db.prepare("UPDATE events SET status = ?, payload = ? WHERE id = ?").run(next.status, json(next), id);
        return next;
      },
      recent: (limit = 500) => db.prepare("SELECT payload FROM events ORDER BY timestamp DESC LIMIT ?").all(Math.min(limit, 1000)).map((r) => parse(r.payload)),
      countSince: (iso) => db.prepare("SELECT COUNT(*) AS count FROM events WHERE timestamp >= ?").get(iso).count,
      countBetween: (from, to) => db.prepare("SELECT COUNT(*) AS count FROM events WHERE timestamp >= ? AND timestamp < ?").get(from, to).count,
      summarySince: (iso) => {
        const totals = db.prepare(
          "SELECT COUNT(*) AS total, SUM(CASE WHEN severity='critical' AND status!='closed' THEN 1 ELSE 0 END) AS openCritical, SUM(CASE WHEN severity='high' AND status!='closed' THEN 1 ELSE 0 END) AS openHigh FROM events WHERE timestamp >= ?",
        ).get(iso);
        const severityCounts = db.prepare(
          "SELECT severity,COUNT(*) AS count FROM events WHERE timestamp >= ? GROUP BY severity",
        ).all(iso);
        const protocolCounts = db.prepare(
          "SELECT protocol,COUNT(*) AS count FROM events WHERE timestamp >= ? GROUP BY protocol",
        ).all(iso);
        return {
          total: totals.total,
          openCritical: totals.openCritical ?? 0,
          openHigh: totals.openHigh ?? 0,
          severityCounts: Object.fromEntries(severityCounts.map(({ severity, count }) => [severity, count])),
          protocolCounts,
        };
      },
    },
    incidents: {
      list: () => db.prepare("SELECT payload FROM incidents ORDER BY updated_at DESC").all().map((r) => parse(r.payload)),
      get: (id) => {
        const row = db.prepare("SELECT payload FROM incidents WHERE id = ?").get(id);
        return row ? parse(row.payload) : undefined;
      },
      add: (row) => incidentInsert.run(row.id, row.updatedAt, row.status, row.severity, json(row)),
      update: (id, update) => {
        const current = db.prepare("SELECT payload FROM incidents WHERE id = ?").get(id);
        if (!current) return undefined;
        const next = { ...parse(current.payload), ...update, updatedAt: new Date().toISOString() };
        db.prepare("UPDATE incidents SET updated_at = ?, status = ?, payload = ? WHERE id = ?").run(next.updatedAt, next.status, json(next), id);
        return next;
      },
    },
    rules: {
      list: () => db.prepare("SELECT payload FROM rules ORDER BY name").all().map((r) => parse(r.payload)),
      get: (id) => {
        const row = db.prepare("SELECT payload FROM rules WHERE id = ?").get(id);
        return row ? parse(row.payload) : undefined;
      },
      ensure: (row) => ruleInsert.run(row.id, row.name, row.enabled ? 1 : 0, json(row)),
      configure: (id, patch) => {
        const current = db.prepare("SELECT payload FROM rules WHERE id = ?").get(id);
        if (!current) return undefined;
        const next = { ...parse(current.payload), ...patch };
        db.prepare("UPDATE rules SET enabled = ?, payload = ? WHERE id = ?").run(next.enabled ? 1 : 0, json(next), id);
        return next;
      },
      increment: (id) => {
        const current = db.prepare("SELECT payload FROM rules WHERE id = ?").get(id);
        if (!current) return;
        const next = parse(current.payload);
        next.detections += 1;
        db.prepare("UPDATE rules SET payload = ? WHERE id = ?").run(json(next), id);
      },
    },
    sensors: {
      list: () => db.prepare("SELECT payload FROM sensors ORDER BY id").all().map((r) => parse(r.payload)),
      get: (id) => {
        const row = db.prepare("SELECT payload FROM sensors WHERE id = ?").get(id);
        return row ? parse(row.payload) : undefined;
      },
      save: (sensor) => db.prepare(
        "INSERT INTO sensors(id,enabled,payload) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,payload=excluded.payload",
      ).run(sensor.id, sensor.enabled ? 1 : 0, json(sensor)),
    },
    readings: {
      add: (row) => db.prepare(
        "INSERT INTO sensor_readings(id,sensor_id,timestamp,value,origin,payload) VALUES(?,?,?,?,?,?)",
      ).run(row.id, row.sensorId, row.timestamp, row.value, row.origin, json(row)),
      list: (sensorId, limit = 120, since) => {
        const boundedLimit = Math.max(1, Math.min(5000, Number(limit) || 120));
        const where = since ? "WHERE sensor_id=? AND timestamp>=?" : "WHERE sensor_id=?";
        const values = since ? [sensorId, since] : [sensorId];
        const count = db.prepare(`SELECT COUNT(*) AS count FROM sensor_readings ${where}`).get(...values).count;
        if (!count) return [];
        const stride = Math.max(1, Math.ceil(count / boundedLimit));
        const offset = (count - 1) % stride;
        return db.prepare(
          `SELECT payload FROM (
             SELECT payload,ROW_NUMBER() OVER (ORDER BY timestamp ASC,id ASC) AS row_num,COUNT(*) OVER () AS total
             FROM sensor_readings ${where}
           ) WHERE row_num > ? AND (row_num - 1 - ?) % ? = 0 ORDER BY row_num`,
        ).all(...values, offset, offset, stride).map((r) => parse(r.payload));
      },
      statistics: (sensorId, since) => {
        const where = since ? "WHERE sensor_id=? AND timestamp>=?" : "WHERE sensor_id=?";
        const values = since ? [sensorId, since] : [sensorId];
        const aggregate = db.prepare(
          `SELECT COUNT(*) AS count,MIN(value) AS min,MAX(value) AS max,AVG(value) AS average FROM sensor_readings ${where}`,
        ).get(...values);
        if (!aggregate.count) return { ...aggregate, first: null, latest: null };
        const first = db.prepare(
          `SELECT payload FROM sensor_readings ${where} ORDER BY timestamp ASC,id ASC LIMIT 1`,
        ).get(...values);
        const latest = db.prepare(
          `SELECT payload FROM sensor_readings ${where} ORDER BY timestamp DESC,id DESC LIMIT 1`,
        ).get(...values);
        return { ...aggregate, first: parse(first.payload), latest: parse(latest.payload) };
      },
      latest: (sensorId) => {
        const row = db.prepare("SELECT payload FROM sensor_readings WHERE sensor_id=? ORDER BY timestamp DESC LIMIT 1").get(sensorId);
        return row ? parse(row.payload) : undefined;
      },
      count: (sensorId) => db.prepare("SELECT COUNT(*) AS count FROM sensor_readings WHERE sensor_id=?").get(sensorId).count,
    },
    network: {
      add: (row) => db.prepare(
        "INSERT INTO network_samples(id,interface_name,timestamp,payload) VALUES(?,?,?,?)",
      ).run(row.id, row.interfaceName, row.timestamp, json(row)),
      recent: (interfaceName, limit = 120) => db.prepare(
        "SELECT payload FROM network_samples WHERE interface_name=? ORDER BY timestamp DESC LIMIT ?",
      ).all(interfaceName, Math.max(1, Math.min(5000, Number(limit) || 120))).map((r) => parse(r.payload)).reverse(),
      latest: (interfaceName) => {
        const row = db.prepare("SELECT payload FROM network_samples WHERE interface_name=? ORDER BY timestamp DESC LIMIT 1").get(interfaceName);
        return row ? parse(row.payload) : undefined;
      },
    },
    settings: {
      get: (key) => {
        const row = db.prepare("SELECT value FROM app_settings WHERE key=?").get(key);
        return row ? parse(row.value) : undefined;
      },
      set: (key, value) => db.prepare(
        "INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(key, json(value)),
    },
    auth: {
      userCount: () => db.prepare("SELECT COUNT(*) AS count FROM users").get().count,
      createUser: (user) => db.prepare(
        "INSERT INTO users(id,username,role,password_salt,password_hash,created_at) VALUES(?,?,?,?,?,?)",
      ).run(user.id, user.username, user.role, user.passwordSalt, user.passwordHash, user.createdAt),
      getUserByName: (username) => db.prepare("SELECT * FROM users WHERE username=?").get(username),
      getUserById: (id) => db.prepare("SELECT id,username,role,created_at AS createdAt FROM users WHERE id=?").get(id),
      addSession: (session) => db.prepare(
        "INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)",
      ).run(session.tokenHash, session.userId, session.expiresAt, session.createdAt),
      getSession: (tokenHash) => db.prepare(
        "SELECT user_id AS userId, expires_at AS expiresAt FROM sessions WHERE token_hash=?",
      ).get(tokenHash),
      deleteSession: (tokenHash) => db.prepare("DELETE FROM sessions WHERE token_hash=?").run(tokenHash),
      deleteExpiredSessions: (now) => db.prepare("DELETE FROM sessions WHERE expires_at<=?").run(now),
    },
    audit: {
      list: (limit = 40) => db.prepare("SELECT payload FROM audit ORDER BY timestamp DESC LIMIT ?").all(Math.min(limit, 200)).map((r) => parse(r.payload)),
      add: (row) => auditInsert.run(row.id, row.timestamp, json(row)),
    },
  };
}
