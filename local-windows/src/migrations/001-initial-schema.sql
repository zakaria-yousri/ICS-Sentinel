CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, severity TEXT NOT NULL,
  status TEXT NOT NULL, origin TEXT NOT NULL, asset TEXT NOT NULL,
  protocol TEXT NOT NULL, payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY, updated_at TEXT NOT NULL, status TEXT NOT NULL,
  severity TEXT NOT NULL, payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rules (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sensors (
  id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sensor_readings (
  id TEXT PRIMARY KEY, sensor_id TEXT NOT NULL REFERENCES sensors(id),
  timestamp TEXT NOT NULL, value REAL NOT NULL, origin TEXT NOT NULL, payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS network_samples (
  id TEXT PRIMARY KEY, interface_name TEXT NOT NULL, timestamp TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, role TEXT NOT NULL,
  password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_timestamp_idx ON events(timestamp DESC);
CREATE INDEX IF NOT EXISTS events_severity_status_idx ON events(severity, status);
CREATE INDEX IF NOT EXISTS events_asset_idx ON events(asset);
CREATE INDEX IF NOT EXISTS incidents_updated_idx ON incidents(updated_at DESC);
CREATE INDEX IF NOT EXISTS audit_timestamp_idx ON audit(timestamp DESC);
CREATE INDEX IF NOT EXISTS sensor_readings_time_idx ON sensor_readings(sensor_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS network_samples_time_idx ON network_samples(interface_name, timestamp DESC);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
