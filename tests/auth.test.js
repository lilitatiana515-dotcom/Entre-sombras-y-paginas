const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  createAuthStore,
  createSessionToken,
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
    rol: "lector"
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
  await store.setUserRole(user.id, "administrador");
  const users = await store.listUsers();

  assert.equal(users[0].rol, "administrador");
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

  await store.saveReview(user.id, 3, 5, "Una lectura intensa y envolvente.");
  await store.saveReview(user.id, 3, 4, "Una lectura interesante.");

  const ownReview = await store.getUserReview(user.id, 3);
  assert.equal(ownReview.puntuacion, 4);
  assert.equal(ownReview.comentario, "Una lectura interesante.");

  const rating = await store.getBookRating(3);
  assert.equal(rating.promedio, 4);
  assert.equal(rating.cantidad, 1);

  await store.setReviewVisibility(3, user.id, 0);
  assert.equal((await store.getBookRating(3)).cantidad, 0);
});
