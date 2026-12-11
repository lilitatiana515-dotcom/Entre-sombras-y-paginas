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

  async function initialize(catalogSeed = []) {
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
    const columnasMfa = [
      ["genero_favorito", "TEXT NOT NULL DEFAULT ''"],
      ["generos_favoritos", "TEXT NOT NULL DEFAULT '[]'"],
      ["mfa_secret_enc", "TEXT"],
      ["mfa_enabled", "INTEGER NOT NULL DEFAULT 0"],
      ["mfa_email_enabled", "INTEGER NOT NULL DEFAULT 0"],
      ["mfa_last_counter", "INTEGER NOT NULL DEFAULT -1"],
      ["mfa_pending_secret_enc", "TEXT"],
      ["mfa_pending_expires_at", "INTEGER"]
    ];
    for (const [name, definition] of columnasMfa) {
      if (!columnasUsuario.some(columna => columna.name === name)) {
        await run(`ALTER TABLE usuarios ADD COLUMN ${name} ${definition}`);
      }
    }
    if (!columnasUsuario.some(columna => columna.name === 'supabase_uid')) {
      await run("ALTER TABLE usuarios ADD COLUMN supabase_uid TEXT");
    }
    await run("CREATE UNIQUE INDEX IF NOT EXISTS idx_usuarios_supabase_uid ON usuarios(supabase_uid) WHERE supabase_uid IS NOT NULL");
    if (!columnasUsuario.some(columna => columna.name === 'firebase_uid')) {
      await run("ALTER TABLE usuarios ADD COLUMN firebase_uid TEXT");
    }
    await run("CREATE UNIQUE INDEX IF NOT EXISTS idx_usuarios_firebase_uid ON usuarios(firebase_uid) WHERE firebase_uid IS NOT NULL");
    await run(`
      CREATE TABLE IF NOT EXISTS perfiles_firebase_pendientes (
        firebase_uid TEXT PRIMARY KEY,
        email TEXT NOT NULL COLLATE NOCASE UNIQUE,
        nombre TEXT NOT NULL,
        generos_favoritos TEXT NOT NULL DEFAULT '[]',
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
    await run(`
      CREATE TABLE IF NOT EXISTS codigos_recuperacion_mfa (
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        code_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (usuario_id, code_hash)
      )
    `);
    await run(`
      CREATE TABLE IF NOT EXISTS desafios_inicio_mfa (
        token_hash TEXT PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        email_code_hash TEXT,
        email_code_expires_at INTEGER,
        created_at INTEGER NOT NULL
      )
    `);
    const columnasDesafioMfa = await all("PRAGMA table_info(desafios_inicio_mfa)");
    if (!columnasDesafioMfa.some(columna => columna.name === "email_code_hash")) {
      await run("ALTER TABLE desafios_inicio_mfa ADD COLUMN email_code_hash TEXT");
    }
    if (!columnasDesafioMfa.some(columna => columna.name === "email_code_expires_at")) {
      await run("ALTER TABLE desafios_inicio_mfa ADD COLUMN email_code_expires_at INTEGER");
    }
    await run("CREATE INDEX IF NOT EXISTS idx_desafios_mfa_expira ON desafios_inicio_mfa(expires_at)");
    await run(`
      CREATE TABLE IF NOT EXISTS configuraciones_mfa_correo (
        usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
        code_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )
    `);
    await run(`
      CREATE TABLE IF NOT EXISTS restablecimientos_contrasena (
        usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )
    `);
    await run("CREATE INDEX IF NOT EXISTS idx_restablecimientos_expira ON restablecimientos_contrasena(expires_at)");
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
        impacto_emocional TEXT NOT NULL DEFAULT '',
        visible INTEGER NOT NULL DEFAULT 1 CHECK(visible IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (usuario_id, libro_id)
      )
    `);
    const columnasResenas = await all("PRAGMA table_info(resenas)");
    if (!columnasResenas.some(columna => columna.name === "impacto_emocional")) {
      await run("ALTER TABLE resenas ADD COLUMN impacto_emocional TEXT NOT NULL DEFAULT ''");
    }
    await run("CREATE INDEX IF NOT EXISTS idx_resenas_libro ON resenas(libro_id)");
    await run(`
      CREATE TABLE IF NOT EXISTS catalogo_libros (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        titulo TEXT NOT NULL,
        autor TEXT NOT NULL,
        genero TEXT NOT NULL,
        intensidad INTEGER NOT NULL CHECK(intensidad BETWEEN 1 AND 5),
        datos_json TEXT NOT NULL
      )
    `);
    await run("CREATE INDEX IF NOT EXISTS idx_catalogo_genero ON catalogo_libros(genero)");
    const catalogCount = await get("SELECT COUNT(*) AS cantidad FROM catalogo_libros");
    if (catalogCount.cantidad === 0 && Array.isArray(catalogSeed) && catalogSeed.length) {
      await run("BEGIN IMMEDIATE");
      try {
        for (const libro of catalogSeed) {
          await insertCatalogBook(libro);
        }
        await run("COMMIT");
      } catch (error) {
        await run("ROLLBACK");
        throw error;
      }
    }
    await run("DELETE FROM sesiones WHERE expires_at <= ?", [Date.now()]);
    await run("DELETE FROM desafios_inicio_mfa WHERE expires_at <= ?", [Date.now()]);
    await run("DELETE FROM configuraciones_mfa_correo WHERE expires_at <= ?", [Date.now()]);
    await run(
      `UPDATE usuarios SET mfa_pending_secret_enc = NULL, mfa_pending_expires_at = NULL
       WHERE mfa_pending_expires_at IS NOT NULL AND mfa_pending_expires_at <= ?`,
      [Date.now()]
    );
    await run("DELETE FROM restablecimientos_contrasena WHERE expires_at <= ?", [Date.now()]);
  }

  async function insertCatalogBook(book) {
    const fields = [
      String(book.titulo || ""),
      String(book.autor || ""),
      String(book.genero || ""),
      Number(book.intensidad),
      JSON.stringify(book)
    ];
    if (Number.isSafeInteger(Number(book.id)) && Number(book.id) > 0) {
      return run(
        `INSERT INTO catalogo_libros (id, titulo, autor, genero, intensidad, datos_json)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [Number(book.id), ...fields]
      );
    }
    return run(
      `INSERT INTO catalogo_libros (titulo, autor, genero, intensidad, datos_json)
       VALUES (?, ?, ?, ?, ?)`,
      fields
    );
  }

  return {
    initialize,
    async getCatalog() {
      const rows = await all("SELECT datos_json FROM catalogo_libros ORDER BY id");
      return rows.map(row => JSON.parse(row.datos_json));
    },
    async getCatalogBook(bookId) {
      const row = await get("SELECT datos_json FROM catalogo_libros WHERE id = ?", [bookId]);
      return row ? JSON.parse(row.datos_json) : null;
    },
    async createCatalogBook(book) {
      const result = await insertCatalogBook(book);
      const savedBook = { ...book, id: result.lastID };
      return savedBook;
    },
    async updateCatalogBook(bookId, changes) {
      const currentBook = await this.getCatalogBook(bookId);
      if (!currentBook) return null;
      const updatedBook = { ...currentBook, ...changes, id: bookId };
      await run(
        `UPDATE catalogo_libros
         SET titulo = ?, autor = ?, genero = ?, intensidad = ?, datos_json = ?
         WHERE id = ?`,
        [
          String(updatedBook.titulo || ""),
          String(updatedBook.autor || ""),
          String(updatedBook.genero || ""),
          Number(updatedBook.intensidad),
          JSON.stringify(updatedBook),
          bookId
        ]
      );
      return updatedBook;
    },
    deleteCatalogBook(bookId) {
      return run("DELETE FROM catalogo_libros WHERE id = ?", [bookId]);
    },
    async createUser(nombre, email, passwordHash, role = 'lector', generosFavoritos = []) {
      const generos = [...new Set((Array.isArray(generosFavoritos)
        ? generosFavoritos
        : typeof generosFavoritos === 'string' ? [generosFavoritos] : [])
        .filter(genero => typeof genero === 'string')
        .map(genero => genero.trim())
        .filter(Boolean))];
      const result = await run(
        "INSERT INTO usuarios (nombre, email, password_hash, rol, genero_favorito, generos_favoritos) VALUES (?, ?, ?, ?, ?, ?)",
        [nombre, email, passwordHash, role, generos[0] || '', JSON.stringify(generos)]
      );
      return {
        id: result.lastID,
        nombre,
        email,
        rol: role,
        genero_favorito: generos[0] || '',
        generos_favoritos: JSON.stringify(generos)
      };
    },
    updateUserFavoriteGenres(userId, generosFavoritos) {
      const generos = [...new Set((Array.isArray(generosFavoritos) ? generosFavoritos : [])
        .filter(genero => typeof genero === 'string')
        .map(genero => genero.trim())
        .filter(Boolean))];
      return run(
        "UPDATE usuarios SET genero_favorito = ?, generos_favoritos = ? WHERE id = ?",
        [generos[0] || '', JSON.stringify(generos), userId]
      );
    },
    findUserByEmail(email) {
      return get(
        `SELECT id, nombre, email, password_hash, rol, genero_favorito, generos_favoritos, supabase_uid, firebase_uid, mfa_enabled, mfa_email_enabled, mfa_secret_enc,
                mfa_last_counter FROM usuarios WHERE email = ?`,
        [email]
      );
    },
    async linkFirebaseUser(userId, firebaseUid) {
      const existing = await get("SELECT id FROM usuarios WHERE firebase_uid = ?", [firebaseUid]);
      if (existing && existing.id !== userId) {
        throw new Error('Esta identidad de Firebase ya está vinculada a otra cuenta local.');
      }
      return run("UPDATE usuarios SET firebase_uid = ? WHERE id = ?", [firebaseUid, userId]);
    },
    savePendingFirebaseProfile(firebaseUid, email, nombre, generosFavoritos) {
      return run(
        `INSERT INTO perfiles_firebase_pendientes (firebase_uid, email, nombre, generos_favoritos)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(firebase_uid) DO UPDATE SET email = excluded.email, nombre = excluded.nombre, generos_favoritos = excluded.generos_favoritos`,
        [firebaseUid, email, nombre, JSON.stringify(generosFavoritos)]
      );
    },
    getPendingFirebaseProfile(firebaseUid) {
      return get("SELECT firebase_uid, email, nombre, generos_favoritos FROM perfiles_firebase_pendientes WHERE firebase_uid = ?", [firebaseUid]);
    },
    deletePendingFirebaseProfile(firebaseUid) {
      return run("DELETE FROM perfiles_firebase_pendientes WHERE firebase_uid = ?", [firebaseUid]);
    },
    async linkSupabaseUser(userId, supabaseUid) {
      const existing = await get("SELECT id FROM usuarios WHERE supabase_uid = ?", [supabaseUid]);
      if (existing && existing.id !== userId) {
        throw new Error('Esta identidad de Supabase ya está vinculada a otra cuenta local.');
      }
      return run("UPDATE usuarios SET supabase_uid = ? WHERE id = ?", [supabaseUid, userId]);
    },
    getUserMfa(userId) {
      return get(
        `SELECT id, email, supabase_uid, firebase_uid, password_hash, mfa_enabled, mfa_email_enabled, mfa_secret_enc, mfa_last_counter,
                mfa_pending_secret_enc, mfa_pending_expires_at
         FROM usuarios WHERE id = ?`,
        [userId]
      );
    },
    saveMfaSetup(userId, encryptedSecret, expiresAt) {
      return run(
        `UPDATE usuarios
         SET mfa_pending_secret_enc = ?, mfa_pending_expires_at = ?
         WHERE id = ? AND mfa_enabled = 0`,
        [encryptedSecret, expiresAt, userId]
      );
    },
    clearMfaSetup(userId) {
      return run(
        `UPDATE usuarios SET mfa_pending_secret_enc = NULL, mfa_pending_expires_at = NULL
         WHERE id = ?`,
        [userId]
      );
    },
    async enableMfa(userId, encryptedSecret, counter, recoveryHashes, currentSessionHash) {
      await run("BEGIN IMMEDIATE");
      try {
        const updated = await run(
          `UPDATE usuarios
           SET mfa_secret_enc = ?, mfa_enabled = 1, mfa_last_counter = ?,
               mfa_pending_secret_enc = NULL, mfa_pending_expires_at = NULL
           WHERE id = ? AND mfa_enabled = 0`,
          [encryptedSecret, counter, userId]
        );
        if (!updated.changes) {
          await run("ROLLBACK");
          return false;
        }
        await run(
          "DELETE FROM sesiones WHERE usuario_id = ? AND token_hash != ?",
          [userId, currentSessionHash]
        );
        await run("DELETE FROM codigos_recuperacion_mfa WHERE usuario_id = ?", [userId]);
        for (const codeHash of recoveryHashes) {
          await run(
            "INSERT INTO codigos_recuperacion_mfa (usuario_id, code_hash, created_at) VALUES (?, ?, ?)",
            [userId, codeHash, Date.now()]
          );
        }
        await run("COMMIT");
        return true;
      } catch (error) {
        await run("ROLLBACK");
        throw error;
      }
    },
    consumeMfaCounter(userId, counter) {
      return run(
        "UPDATE usuarios SET mfa_last_counter = ? WHERE id = ? AND mfa_enabled = 1 AND mfa_last_counter < ?",
        [counter, userId, counter]
      );
    },
    async consumeRecoveryCode(userId, codeHash) {
      if (!codeHash) return false;
      const result = await run(
        "DELETE FROM codigos_recuperacion_mfa WHERE usuario_id = ? AND code_hash = ?",
        [userId, codeHash]
      );
      return result.changes === 1;
    },
    async createMfaChallenge(tokenHash, userId, expiresAt) {
      await run("DELETE FROM desafios_inicio_mfa WHERE expires_at <= ?", [Date.now()]);
      return run(
        `INSERT INTO desafios_inicio_mfa
         (token_hash, usuario_id, expires_at, email_code_hash, email_code_expires_at, created_at)
         VALUES (?, ?, ?, NULL, NULL, ?)`,
        [tokenHash, userId, expiresAt, Date.now()]
      );
    },
    saveMfaChallengeEmailCode(tokenHash, codeHash, expiresAt) {
      return run(
        `UPDATE desafios_inicio_mfa
         SET email_code_hash = ?, email_code_expires_at = ?
         WHERE token_hash = ? AND expires_at > ?`,
        [codeHash, expiresAt, tokenHash, Date.now()]
      );
    },
    deleteMfaChallenge(tokenHash) {
      return run("DELETE FROM desafios_inicio_mfa WHERE token_hash = ?", [tokenHash]);
    },
    saveEmailMfaSetup(userId, codeHash, expiresAt) {
      return run(
        `INSERT INTO configuraciones_mfa_correo (usuario_id, code_hash, expires_at, attempts, created_at)
         SELECT ?, ?, ?, 0, ? WHERE EXISTS (
           SELECT 1 FROM usuarios WHERE id = ? AND mfa_enabled = 0
         )
         ON CONFLICT(usuario_id) DO UPDATE SET code_hash = excluded.code_hash,
           expires_at = excluded.expires_at, attempts = 0, created_at = excluded.created_at`,
        [userId, codeHash, expiresAt, Date.now(), userId]
      );
    },
    deleteEmailMfaSetup(userId) {
      return run("DELETE FROM configuraciones_mfa_correo WHERE usuario_id = ?", [userId]);
    },
    findEmailMfaSetup(userId, now = Date.now()) {
      return get(
        `SELECT code_hash, expires_at, attempts FROM configuraciones_mfa_correo
         WHERE usuario_id = ? AND expires_at > ? AND attempts < 5`,
        [userId, now]
      );
    },
    async recordEmailMfaSetupFailure(userId) {
      const result = await run(
        `UPDATE configuraciones_mfa_correo SET attempts = attempts + 1
         WHERE usuario_id = ? AND expires_at > ? AND attempts < 5`,
        [userId, Date.now()]
      );
      await run("DELETE FROM configuraciones_mfa_correo WHERE usuario_id = ? AND attempts >= 5", [userId]);
      return result;
    },
    consumeEmailMfaSetup(userId, codeHash) {
      return run(
        `DELETE FROM configuraciones_mfa_correo
         WHERE usuario_id = ? AND code_hash = ? AND expires_at > ? AND attempts < 5`,
        [userId, codeHash, Date.now()]
      );
    },
    findMfaChallenge(tokenHash, now = Date.now()) {
      return get(
        `SELECT usuarios.id, usuarios.nombre, usuarios.email, usuarios.rol,
                usuarios.genero_favorito, usuarios.generos_favoritos,
                desafios_inicio_mfa.attempts, desafios_inicio_mfa.email_code_hash,
                desafios_inicio_mfa.email_code_expires_at, usuarios.mfa_enabled,
                usuarios.mfa_email_enabled, usuarios.mfa_secret_enc, usuarios.mfa_last_counter
         FROM desafios_inicio_mfa
         JOIN usuarios ON usuarios.id = desafios_inicio_mfa.usuario_id
         WHERE desafios_inicio_mfa.token_hash = ?
           AND desafios_inicio_mfa.expires_at > ?
           AND desafios_inicio_mfa.attempts < 5`,
        [tokenHash, now]
      );
    },
    async recordMfaChallengeFailure(tokenHash) {
      const result = await run(
        `UPDATE desafios_inicio_mfa SET attempts = attempts + 1
         WHERE token_hash = ? AND expires_at > ? AND attempts < 5`,
        [tokenHash, Date.now()]
      );
      await run("DELETE FROM desafios_inicio_mfa WHERE token_hash = ? AND attempts >= 5", [tokenHash]);
      return result;
    },
    consumeMfaChallenge(tokenHash) {
      return run(
        "DELETE FROM desafios_inicio_mfa WHERE token_hash = ? AND expires_at > ? AND attempts < 5",
        [tokenHash, Date.now()]
      );
    },
    countMfaRecoveryCodes(userId) {
      return get(
        "SELECT COUNT(*) AS count FROM codigos_recuperacion_mfa WHERE usuario_id = ?",
        [userId]
      );
    },
    async enableEmailMfa(userId, recoveryHashes, currentSessionHash) {
      await run("BEGIN IMMEDIATE");
      try {
        const setup = await get(
          "SELECT usuario_id FROM configuraciones_mfa_correo WHERE usuario_id = ? AND expires_at > ? AND attempts < 5",
          [userId, Date.now()]
        );
        if (!setup) {
          await run("ROLLBACK");
          return false;
        }
        const updated = await run(
          `UPDATE usuarios SET mfa_enabled = 1, mfa_email_enabled = 1,
             mfa_secret_enc = NULL, mfa_last_counter = -1,
             mfa_pending_secret_enc = NULL, mfa_pending_expires_at = NULL
           WHERE id = ? AND mfa_enabled = 0`,
          [userId]
        );
        if (!updated.changes) {
          await run("ROLLBACK");
          return false;
        }
        await run("DELETE FROM sesiones WHERE usuario_id = ? AND token_hash != ?", [userId, currentSessionHash]);
        await run("DELETE FROM codigos_recuperacion_mfa WHERE usuario_id = ?", [userId]);
        for (const codeHash of recoveryHashes) {
          await run(
            "INSERT INTO codigos_recuperacion_mfa (usuario_id, code_hash, created_at) VALUES (?, ?, ?)",
            [userId, codeHash, Date.now()]
          );
        }
        await run("DELETE FROM configuraciones_mfa_correo WHERE usuario_id = ?", [userId]);
        await run("COMMIT");
        return true;
      } catch (error) {
        await run("ROLLBACK");
        throw error;
      }
    },
    async disableMfa(userId) {
      await run("BEGIN IMMEDIATE");
      try {
        const updated = await run(
          `UPDATE usuarios
           SET mfa_secret_enc = NULL, mfa_enabled = 0, mfa_email_enabled = 0, mfa_last_counter = -1,
               mfa_pending_secret_enc = NULL, mfa_pending_expires_at = NULL
           WHERE id = ? AND mfa_enabled = 1`,
          [userId]
        );
        if (!updated.changes) {
          await run("ROLLBACK");
          return false;
        }
        await run("DELETE FROM codigos_recuperacion_mfa WHERE usuario_id = ?", [userId]);
        await run("DELETE FROM configuraciones_mfa_correo WHERE usuario_id = ?", [userId]);
        await run("DELETE FROM desafios_inicio_mfa WHERE usuario_id = ?", [userId]);
        await run("DELETE FROM sesiones WHERE usuario_id = ?", [userId]);
        await run("COMMIT");
        return true;
      } catch (error) {
        await run("ROLLBACK");
        throw error;
      }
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
    deleteUser(userId) {
      return run("DELETE FROM usuarios WHERE id = ?", [userId]);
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
                resenas.comentario, resenas.impacto_emocional, resenas.updated_at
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
        `SELECT usuario_id, libro_id, puntuacion, comentario,
                impacto_emocional, visible, updated_at
         FROM resenas
         WHERE usuario_id = ? AND libro_id = ?`,
        [userId, bookId]
      );
    },
    listReviewsForModeration() {
      return all(
        `SELECT resenas.usuario_id, resenas.libro_id, resenas.puntuacion,
                resenas.comentario, resenas.impacto_emocional, resenas.visible,
                resenas.updated_at, usuarios.nombre, catalogo_libros.titulo AS libro_titulo
         FROM resenas
         JOIN usuarios ON usuarios.id = resenas.usuario_id
         LEFT JOIN catalogo_libros ON catalogo_libros.id = resenas.libro_id
         ORDER BY resenas.updated_at DESC`
      );
    },
    async saveReview(userId, bookId, rating, comment, emotionalImpact) {
      await run(
        `INSERT INTO resenas
           (usuario_id, libro_id, puntuacion, comentario, impacto_emocional, visible, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
         ON CONFLICT(usuario_id, libro_id)
         DO UPDATE SET puntuacion = excluded.puntuacion,
                       comentario = excluded.comentario,
                       impacto_emocional = excluded.impacto_emocional,
                       visible = 1,
                       updated_at = CURRENT_TIMESTAMP`,
        [userId, bookId, rating, comment, emotionalImpact]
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
        `SELECT usuarios.id, usuarios.nombre, usuarios.email, usuarios.rol,
                usuarios.genero_favorito, usuarios.generos_favoritos,
                usuarios.mfa_enabled, usuarios.mfa_email_enabled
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
    deleteUserSessions(userId) {
      return run("DELETE FROM sesiones WHERE usuario_id = ?", [userId]);
    },
    createPasswordReset(userId, tokenHash, expiresAt) {
      return run(
        `INSERT INTO restablecimientos_contrasena (usuario_id, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(usuario_id)
         DO UPDATE SET token_hash = excluded.token_hash,
                       expires_at = excluded.expires_at,
                       created_at = excluded.created_at`,
        [userId, tokenHash, expiresAt, Date.now()]
      );
    },
    deletePasswordReset(userId, tokenHash) {
      return run(
        "DELETE FROM restablecimientos_contrasena WHERE usuario_id = ? AND token_hash = ?",
        [userId, tokenHash]
      );
    },
    async consumePasswordReset(tokenHash, passwordHash, now = Date.now()) {
      await run("BEGIN IMMEDIATE");
      try {
        const reset = await get(
          "SELECT usuario_id FROM restablecimientos_contrasena WHERE token_hash = ? AND expires_at > ?",
          [tokenHash, now]
        );
        if (!reset) {
          await run("DELETE FROM restablecimientos_contrasena WHERE token_hash = ?", [tokenHash]);
          await run("COMMIT");
          return false;
        }
        await run("UPDATE usuarios SET password_hash = ? WHERE id = ?", [passwordHash, reset.usuario_id]);
        await run("DELETE FROM sesiones WHERE usuario_id = ?", [reset.usuario_id]);
        await run("DELETE FROM restablecimientos_contrasena WHERE usuario_id = ?", [reset.usuario_id]);
        await run("COMMIT");
        return true;
      } catch (error) {
        await run("ROLLBACK");
        throw error;
      }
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

function esContrasenaSegura(password) {
  return typeof password === "string" &&
    password.length >= 8 && password.length <= 128 &&
    /\p{Lu}/u.test(password) &&
    /\p{Ll}/u.test(password) &&
    /\p{N}/u.test(password) &&
    /[\p{P}\p{S}]/u.test(password);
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
  esContrasenaSegura,
  hashPassword,
  hashSessionToken,
  verifyPassword
};
