import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const SESSION_COOKIE = "ics_sentinel_session";
const hashToken = (token) => createHash("sha256").update(token).digest("hex");
const publicUser = (row) => ({ id: row.id, username: row.username, role: row.role, createdAt: row.createdAt ?? row.created_at });

function readCookie(header = "", name = SESSION_COOKIE) {
  for (const part of header.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return decodeURIComponent(value.join("="));
  }
  return null;
}

export class AuthService {
  #store;
  #ttlMs;
  #secureCookie;

  constructor(store, { sessionTtlMs = 12 * 60 * 60 * 1000, secureCookie = false } = {}) {
    this.#store = store;
    this.#ttlMs = sessionTtlMs;
    this.#secureCookie = secureCookie;
  }

  setupStatus() {
    return { needsSetup: this.#store.auth.userCount() === 0 };
  }

  setup({ username, password }) {
    if (!this.setupStatus().needsSetup) throw new Error("Initial administrator setup has already been completed.");
    const account = this.#validateCredentials(username, password);
    const salt = randomBytes(16).toString("hex");
    const now = new Date().toISOString();
    const user = {
      id: randomBytes(16).toString("hex"),
      username: account.username,
      role: "admin",
      passwordSalt: salt,
      passwordHash: scryptSync(account.password, salt, 64).toString("hex"),
      createdAt: now,
    };
    this.#store.auth.createUser(user);
    return this.#newSession(this.#store.auth.getUserById(user.id));
  }

  login({ username, password }) {
    if (typeof username !== "string" || typeof password !== "string") throw new Error("Invalid username or password.");
    const user = this.#store.auth.getUserByName(username.trim());
    if (!user || password.length > 1024) throw new Error("Invalid username or password.");
    const actual = scryptSync(password, user.password_salt, 64);
    const expected = Buffer.from(user.password_hash, "hex");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error("Invalid username or password.");
    return this.#newSession(this.#store.auth.getUserById(user.id));
  }

  authenticate(cookieHeader) {
    const token = readCookie(cookieHeader);
    if (!token) return null;
    const tokenHash = hashToken(token);
    const session = this.#store.auth.getSession(tokenHash);
    if (!session || Date.parse(session.expiresAt) <= Date.now()) {
      this.#store.auth.deleteSession(tokenHash);
      return null;
    }
    const user = this.#store.auth.getUserById(session.userId);
    return user ? publicUser(user) : null;
  }

  logout(cookieHeader) {
    const token = readCookie(cookieHeader);
    if (token) this.#store.auth.deleteSession(hashToken(token));
  }

  cookie(sessionToken, maxAgeSeconds = Math.floor(this.#ttlMs / 1000)) {
    return `${SESSION_COOKIE}=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${this.#secureCookie ? "; Secure" : ""}`;
  }

  clearCookie() {
    return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${this.#secureCookie ? "; Secure" : ""}`;
  }

  #validateCredentials(username, password) {
    if (typeof username !== "string" || !/^[A-Za-z0-9._-]{3,48}$/.test(username.trim())) {
      throw new Error("Choose a username with 3–48 letters, numbers, dots, underscores, or hyphens.");
    }
    if (typeof password !== "string" || password.length < 12 || password.length > 1024) {
      throw new Error("Use a password between 12 and 1024 characters.");
    }
    return { username: username.trim(), password };
  }

  #newSession(user) {
    const token = randomBytes(32).toString("base64url");
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + this.#ttlMs);
    const tokenHash = hashToken(token);
    this.#store.auth.deleteExpiredSessions(createdAt.toISOString());
    this.#store.auth.addSession({
      tokenHash,
      userId: user.id,
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
    return { user: publicUser(user), cookie: this.cookie(token) };
  }
}
