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
    email: "lectora@example.com"
  });
  assert.equal(await store.findSessionUser(tokenHash, expiry + 1), null);
});

test("session token hashes reject malformed cookie values", () => {
  const token = createSessionToken();

  assert.match(hashSessionToken(token), /^[a-f0-9]{64}$/);
  assert.equal(hashSessionToken("not-a-session-token"), null);
});
