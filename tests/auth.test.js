const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const sqlite3 = require("sqlite3").verbose();
const {
  createAuthStore,
  createSessionToken,
  esContrasenaSegura,
  hashPassword,
  hashSessionToken,
  verifyPassword
} = require("../auth");

test("passwords are hashed and only the matching password verifies", async () => {
  const hash = await hashPassword("LecturaSegura123");

  assert.notEqual(hash, "LecturaSegura123");
  assert.equal(await verifyPassword("LecturaSegura123", hash), true);
  assert.equal(await verifyPassword("OtraContraseña123", hash), false);
  assert.equal(await verifyPassword("LecturaSegura123", "invalid"), false);
});

test("new passwords require length, uppercase, lowercase, number, and symbol", () => {
  assert.equal(esContrasenaSegura("ClaveSegura123!"), true);
  assert.equal(esContrasenaSegura("Clave123!"), true);
  assert.equal(esContrasenaSegura("clave segura123!"), false);
  assert.equal(esContrasenaSegura("CLAVESEGURA123!"), false);
  assert.equal(esContrasenaSegura("ClaveSegura!"), false);
  assert.equal(esContrasenaSegura("ClaveSegura123"), false);
  assert.equal(esContrasenaSegura("Aa1!abc"), false);
  assert.equal(esContrasenaSegura(`Aa1!${"x".repeat(125)}`), false);
});

test("account sessions persist across database reopen and expire", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "entre-sombras-auth-"));
  const databasePath = path.join(directory, "test.db");
  const stores = new Set();
  t.after(async () => {
    for (const store of stores) await store.close();
    await rm(directory, { recursive: true, force: true });
  });

  let store = createAuthStore(databasePath);
  stores.add(store);
  await store.initialize();
  const user = await store.createUser(
    "Lectora de prueba",
    "lectora@example.com",
    await hashPassword("LecturaSegura123")
  );
  const tokenHash = hashSessionToken(createSessionToken());
  const expiry = Date.now() + 60_000;
  await store.createSession(tokenHash, user.id, expiry);
  await store.close();
  stores.delete(store);

  store = createAuthStore(databasePath);
  stores.add(store);
  await store.initialize();

  assert.deepEqual(await store.findSessionUser(tokenHash), {
    id: user.id,
    nombre: "Lectora de prueba",
    email: "lectora@example.com",
    rol: "lector",
    genero_favorito: "",
    generos_favoritos: "[]",
    mfa_enabled: 0,
    mfa_email_enabled: 0
  });
  assert.equal(await store.findSessionUser(tokenHash, expiry + 1), null);
});

test("session token hashes reject malformed cookie values", () => {
  const token = createSessionToken();

  assert.match(hashSessionToken(token), /^[a-f0-9]{64}$/);
  assert.equal(hashSessionToken("not-a-session-token"), null);
});

test("user roles can be stored and changed", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "entre-sombras-role-"));
  const databasePath = path.join(directory, "role.db");
  const store = createAuthStore(databasePath);
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });

  await store.initialize();
  const user = await store.createUser(
    "Editora",
    "editora@example.com",
    await hashPassword("LecturaSegura123"),
    "editor"
  );
  const updated = await store.setUserRole(user.id, "administrador");
  const users = await store.listUsers();

  assert.equal(updated.changes, 1);
  assert.equal(users[0].rol, "administrador");
});

test("favorite genres remain attached to the account session", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "entre-sombras-genres-"));
  const databasePath = path.join(directory, "genres.db");
  const store = createAuthStore(databasePath);
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });

  await store.initialize();
  const favorites = ["Dark Romance", "Misterio"];
  const user = await store.createUser(
    "Lectora",
    "lectora-generos@example.com",
    await hashPassword("LecturaSegura123"),
    "lector",
    favorites
  );
  const tokenHash = hashSessionToken(createSessionToken());
  await store.createSession(tokenHash, user.id, Date.now() + 60_000);

  const sessionUser = await store.findSessionUser(tokenHash);
  assert.deepEqual(JSON.parse(sessionUser.generos_favoritos), favorites);
});

test("existing accounts can update and persist favorite genres", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "entre-sombras-update-genres-"));
  const databasePath = path.join(directory, "genres.db");
  const store = createAuthStore(databasePath);
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });

  await store.initialize();
  const user = await store.createUser(
    "Lectora existente",
    "lectora-existente@example.com",
    await hashPassword("LecturaSegura123")
  );
  const updated = await store.updateUserFavoriteGenres(user.id, ["Fantasía", "Misterio", "Fantasía"]);
  const storedUser = await store.findUserByEmail(user.email);

  assert.equal(updated.changes, 1);
  assert.equal(storedUser.genero_favorito, "Fantasía");
  assert.deepEqual(JSON.parse(storedUser.generos_favoritos), ["Fantasía", "Misterio"]);
});

test("password reset links are single-use, expire, and invalidate account sessions", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "entre-sombras-reset-"));
  const databasePath = path.join(directory, "reset.db");
  const store = createAuthStore(databasePath);
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });

  await store.initialize();
  const originalPasswordHash = await hashPassword("LecturaSegura123");
  const user = await store.createUser(
    "Lectora",
    "lectora-reset@example.com",
    originalPasswordHash
  );
  const sessionTokenHash = hashSessionToken(createSessionToken());
  await store.createSession(sessionTokenHash, user.id, Date.now() + 60_000);

  const replacedTokenHash = hashSessionToken(createSessionToken());
  const expiredTokenHash = hashSessionToken(createSessionToken());
  const validTokenHash = hashSessionToken(createSessionToken());
  await store.createPasswordReset(user.id, replacedTokenHash, Date.now() + 60_000);
  await store.createPasswordReset(user.id, expiredTokenHash, Date.now() - 1);
  assert.equal(await store.consumePasswordReset(replacedTokenHash, "unused"), false);
  assert.equal(await store.consumePasswordReset(expiredTokenHash, "unused"), false);
  assert.equal(await verifyPassword("LecturaSegura123", (await store.findUserByEmail(user.email)).password_hash), true);

  await store.createPasswordReset(user.id, validTokenHash, Date.now() + 60_000);
  const newPasswordHash = await hashPassword("OtraLecturaSegura456");
  assert.equal(await store.consumePasswordReset(validTokenHash, newPasswordHash), true);
  assert.equal(await store.consumePasswordReset(validTokenHash, newPasswordHash), false);
  assert.equal(await verifyPassword("OtraLecturaSegura456", (await store.findUserByEmail(user.email)).password_hash), true);
  assert.equal(await store.findSessionUser(sessionTokenHash), null);
});

test("shelf entries persist by user and book state", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "entre-sombras-shelf-"));
  const databasePath = path.join(directory, "shelf.db");
  const store = createAuthStore(databasePath);
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });

  await store.initialize();
  const user = await store.createUser(
    "Lectora",
    "lectora-shelf@example.com",
    await hashPassword("LecturaSegura123")
  );

  await store.setShelfEntry(user.id, 7, "por_leer");
  await store.setShelfEntry(user.id, 7, "favoritos");
  await store.setShelfEntry(user.id, 12, "leyendo");

  const shelf = await store.getShelf(user.id);
  assert.equal(shelf.length, 2);
  assert.ok(shelf.some(entry => entry.libro_id === 7 && entry.estado === "favoritos"));
  assert.ok(shelf.some(entry => entry.libro_id === 12 && entry.estado === "leyendo"));

  await store.deleteShelfEntry(user.id, 7);
  assert.deepEqual(await store.getShelf(user.id), [
    {
      libro_id: 12,
      estado: "leyendo",
      updated_at: (await store.getShelf(user.id))[0].updated_at
    }
  ]);
});

test("book reviews persist one rating per user and can be moderated", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "entre-sombras-review-"));
  const databasePath = path.join(directory, "review.db");
  const store = createAuthStore(databasePath);
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });

  await store.initialize();
  const user = await store.createUser(
    "Lectora de reseñas",
    "reseñas@example.com",
    await hashPassword("LecturaSegura123")
  );

  await store.saveReview(user.id, 3, 5, "Una lectura intensa y envolvente.", "Tensión");
  await store.saveReview(user.id, 3, 4, "Una lectura interesante.", "Curiosidad");

  const ownReview = await store.getUserReview(user.id, 3);
  assert.equal(ownReview.puntuacion, 4);
  assert.equal(ownReview.comentario, "Una lectura interesante.");
  assert.equal(ownReview.impacto_emocional, "Curiosidad");

  const rating = await store.getBookRating(3);
  assert.equal(rating.promedio, 4);
  assert.equal(rating.cantidad, 1);

  await store.setReviewVisibility(3, user.id, 0);
  assert.equal((await store.getBookRating(3)).cantidad, 0);
  const [moderatedReview] = await store.listReviewsForModeration();
  assert.equal(moderatedReview.visible, 0);
  assert.equal(moderatedReview.impacto_emocional, "Curiosidad");
});

test("existing review databases gain the emotional impact field without losing reviews", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "entre-sombras-review-migration-"));
  const databasePath = path.join(directory, "legacy-review.db");
  const legacyDatabase = new sqlite3.Database(databasePath);
  await new Promise((resolve, reject) => {
    legacyDatabase.exec(`
      CREATE TABLE usuarios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nombre TEXT NOT NULL,
        email TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO usuarios (nombre, email, password_hash)
      VALUES ('Lectora existente', 'lectora-migration@example.com', 'legacy-hash');
      CREATE TABLE resenas (
        usuario_id INTEGER NOT NULL,
        libro_id INTEGER NOT NULL,
        puntuacion INTEGER NOT NULL,
        comentario TEXT NOT NULL,
        visible INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (usuario_id, libro_id)
      );
      INSERT INTO resenas (usuario_id, libro_id, puntuacion, comentario)
      VALUES (1, 2, 4, 'Una reseña anterior a la migración.');
    `, error => error ? reject(error) : resolve());
  });
  await new Promise((resolve, reject) => {
    legacyDatabase.close(error => error ? reject(error) : resolve());
  });

  const store = createAuthStore(databasePath);
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });

  await store.initialize();
  const oldReview = await store.getUserReview(1, 2);
  assert.equal(oldReview.comentario, "Una reseña anterior a la migración.");
  assert.equal(oldReview.impacto_emocional, "");
  await store.saveReview(1, 2, 4, "Una reseña actualizada.", "Esperanza");

  assert.equal((await store.getUserReview(1, 2)).impacto_emocional, "Esperanza");
});

test("catalog seeding preserves full book records and admin CRUD persists in SQLite", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "entre-sombras-catalog-"));
  const databasePath = path.join(directory, "catalog.db");
  const store = createAuthStore(databasePath);
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });

  const seed = [{
    id: 8,
    titulo: "El archivo secreto",
    autor: "A. Escritora",
    genero: "Dark Academia",
    intensidad: 4,
    tropes: ["Sociedad secreta"],
    animo: "Nostálgico",
    efecto: "Intriga",
    sinopsis: "Una sinopsis.",
    advertencias: "Violencia."
  }];
  await store.initialize(seed);
  assert.deepEqual(await store.getCatalog(), seed);

  const created = await store.createCatalogBook({
    titulo: "La biblioteca nocturna",
    autor: "B. Autora",
    genero: "Fantasía",
    intensidad: 3,
    tropes: ["Magia"]
  });
  assert.equal(created.id, 9);

  const updated = await store.updateCatalogBook(9, { intensidad: 5, efecto: "Asombro" });
  assert.equal(updated.intensidad, 5);
  assert.equal(updated.efecto, "Asombro");

  await store.initialize([{ id: 1, titulo: "No reemplazar", autor: "N", genero: "G", intensidad: 1 }]);
  assert.equal((await store.getCatalog()).length, 2);

  const deletion = await store.deleteCatalogBook(9);
  assert.equal(deletion.changes, 1);
  assert.equal((await store.getCatalog()).length, 1);
});
