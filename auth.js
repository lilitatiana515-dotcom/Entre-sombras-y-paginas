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

  function all(sql, parameters = []) {
    return new Promise((resolve, reject) => {
      database.all(sql, parameters, (error, rows) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(rows);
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
    const columnasUsuario = await all("PRAGMA table_info(usuarios)");
    if (!columnasUsuario.some(columna => columna.name === 'rol')) {
      await run("ALTER TABLE usuarios ADD COLUMN rol TEXT NOT NULL DEFAULT 'lector'");
    }
    await run(`
      CREATE TABLE IF NOT EXISTS sesiones (
        token_hash TEXT PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )
    `);
    await run("CREATE INDEX IF NOT EXISTS idx_sesiones_expira ON sesiones(expires_at)");
    await run(`
      CREATE TABLE IF NOT EXISTS estanteria (
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        libro_id INTEGER NOT NULL,
        estado TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (usuario_id, libro_id),
        CHECK (estado IN ('por_leer', 'leyendo', 'leidos', 'favoritos'))
      )
    `);
    await run("CREATE INDEX IF NOT EXISTS idx_estanteria_usuario ON estanteria(usuario_id)");
    await run(`
      CREATE TABLE IF NOT EXISTS resenas (
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        libro_id INTEGER NOT NULL,
        puntuacion INTEGER NOT NULL CHECK(puntuacion BETWEEN 1 AND 5),
        comentario TEXT NOT NULL CHECK(length(comentario) BETWEEN 1 AND 600),
        visible INTEGER NOT NULL DEFAULT 1 CHECK(visible IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (usuario_id, libro_id)
      )
    `);
    await run("CREATE INDEX IF NOT EXISTS idx_resenas_libro ON resenas(libro_id)");
    await run("DELETE FROM sesiones WHERE expires_at <= ?", [Date.now()]);
  }

  return {
    initialize,
    async createUser(nombre, email, passwordHash, role = 'lector') {
      const result = await run(
        "INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES (?, ?, ?, ?)",
        [nombre, email, passwordHash, role]
      );
      return { id: result.lastID, nombre, email, rol: role };
    },
    findUserByEmail(email) {
      return get(
        "SELECT id, nombre, email, password_hash, rol FROM usuarios WHERE email = ?",
        [email]
      );
    },
    listUsers() {
      return all("SELECT id, nombre, email, rol, created_at FROM usuarios ORDER BY id");
    },
    setUserRole(userId, role) {
      return run(
        "UPDATE usuarios SET rol = ? WHERE id = ?",
        [role, userId]
      );
    },
    getShelf(userId) {
      return all(
        "SELECT libro_id, estado, updated_at FROM estanteria WHERE usuario_id = ? ORDER BY updated_at DESC",
        [userId]
      );
    },
    async setShelfEntry(userId, bookId, state) {
      await run(
        `INSERT INTO estanteria (usuario_id, libro_id, estado, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(usuario_id, libro_id)
         DO UPDATE SET estado = excluded.estado, updated_at = CURRENT_TIMESTAMP`,
        [userId, bookId, state]
      );
    },
    deleteShelfEntry(userId, bookId) {
      return run(
        "DELETE FROM estanteria WHERE usuario_id = ? AND libro_id = ?",
        [userId, bookId]
      );
    },
    getBookReviews(bookId) {
      return all(
        `SELECT resenas.usuario_id, usuarios.nombre, resenas.puntuacion,
                resenas.comentario, resenas.updated_at
         FROM resenas
         JOIN usuarios ON usuarios.id = resenas.usuario_id
         WHERE resenas.libro_id = ? AND resenas.visible = 1
         ORDER BY resenas.updated_at DESC`,
        [bookId]
      );
    },
    getBookRating(bookId) {
      return get(
        `SELECT COALESCE(ROUND(AVG(puntuacion), 1), 0) AS promedio,
                COUNT(*) AS cantidad
         FROM resenas
         WHERE libro_id = ? AND visible = 1`,
        [bookId]
      );
    },
    getUserReview(userId, bookId) {
      return get(
        `SELECT usuario_id, libro_id, puntuacion, comentario, visible, updated_at
         FROM resenas
         WHERE usuario_id = ? AND libro_id = ?`,
        [userId, bookId]
      );
    },
    async saveReview(userId, bookId, rating, comment) {
      await run(
        `INSERT INTO resenas (usuario_id, libro_id, puntuacion, comentario, visible, updated_at)
         VALUES (?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
         ON CONFLICT(usuario_id, libro_id)
         DO UPDATE SET puntuacion = excluded.puntuacion,
                       comentario = excluded.comentario,
                       visible = 1,
                       updated_at = CURRENT_TIMESTAMP`,
        [userId, bookId, rating, comment]
      );
    },
    deleteReview(userId, bookId) {
      return run(
        "DELETE FROM resenas WHERE usuario_id = ? AND libro_id = ?",
        [userId, bookId]
      );
    },
    setReviewVisibility(bookId, userId, visible) {
      return run(
        "UPDATE resenas SET visible = ?, updated_at = CURRENT_TIMESTAMP WHERE libro_id = ? AND usuario_id = ?",
        [visible, bookId, userId]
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
        `SELECT usuarios.id, usuarios.nombre, usuarios.email, usuarios.rol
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
