const crypto = require("node:crypto");
const sqlite3 = require("sqlite3").verbose();

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const PASSWORD_KEY_LENGTH = 64;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function createAuthStore(databasePath) {
  const database = new sqlite3.Database(databasePath);
  database.configure("busyTimeout", 5000);

  function run(sql, parameters = []) {
    return new Promise((resolve, reject) => {
      database.run(sql, parameters, function(error) {
        if (error) {
          reject(error);
          return;
        }
        resolve({ lastID: this.lastID, changes: this.changes });
      });
    });
  }

  function get(sql, parameters = []) {
    return new Promise((resolve, reject) => {
      database.get(sql, parameters, (error, row) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(row);
      });
    });
  }

  async function initialize() {
    await run("PRAGMA foreign_keys = ON");
    await run(`
      CREATE TABLE IF NOT EXISTS usuarios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nombre TEXT NOT NULL CHECK(length(nombre) BETWEEN 1 AND 80),
        email TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await run(`
      CREATE TABLE IF NOT EXISTS sesiones (
        token_hash TEXT PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )
    `);
    await run("CREATE INDEX IF NOT EXISTS idx_sesiones_expira ON sesiones(expires_at)");
    await run("DELETE FROM sesiones WHERE expires_at <= ?", [Date.now()]);
  }

  return {
    initialize,
    async createUser(nombre, email, passwordHash) {
      const result = await run(
        "INSERT INTO usuarios (nombre, email, password_hash) VALUES (?, ?, ?)",
        [nombre, email, passwordHash]
      );
      return { id: result.lastID, nombre, email };
    },
    findUserByEmail(email) {
      return get(
        "SELECT id, nombre, email, password_hash FROM usuarios WHERE email = ?",
        [email]
      );
    },
    async createSession(tokenHash, userId, expiresAt) {
      await run(
        "INSERT INTO sesiones (token_hash, usuario_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
        [tokenHash, userId, expiresAt, Date.now()]
      );
    },
    async findSessionUser(tokenHash, now = Date.now()) {
      const user = await get(
        `SELECT usuarios.id, usuarios.nombre, usuarios.email
         FROM sesiones
         JOIN usuarios ON usuarios.id = sesiones.usuario_id
         WHERE sesiones.token_hash = ? AND sesiones.expires_at > ?`,
        [tokenHash, now]
      );
      if (!user) {
        await run("DELETE FROM sesiones WHERE token_hash = ?", [tokenHash]);
      }
      return user || null;
    },
    deleteSession(tokenHash) {
      return run("DELETE FROM sesiones WHERE token_hash = ?", [tokenHash]);
    },
    close() {
      return new Promise((resolve, reject) => {
        database.close(error => error ? reject(error) : resolve());
      });
    }
  };
}

function derivePassword(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, PASSWORD_KEY_LENGTH, SCRYPT_OPTIONS, (error, key) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(key);
    });
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await derivePassword(password, salt);
  return `scrypt$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

async function verifyPassword(password, encodedHash) {
  if (typeof encodedHash !== "string") return false;
  const [algorithm, saltValue, keyValue, ...extra] = encodedHash.split("$");
  if (algorithm !== "scrypt" || !saltValue || !keyValue || extra.length > 0) return false;

  const salt = Buffer.from(saltValue, "base64url");
  const expectedKey = Buffer.from(keyValue, "base64url");
  if (salt.length !== 16 || expectedKey.length !== PASSWORD_KEY_LENGTH) return false;

  const actualKey = await derivePassword(password, salt);
  return crypto.timingSafeEqual(expectedKey, actualKey);
}

function createSessionToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function hashSessionToken(token) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return crypto.createHash("sha256").update(token).digest("hex");
}

module.exports = {
  SESSION_DURATION_MS,
  createAuthStore,
  createSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword
};
