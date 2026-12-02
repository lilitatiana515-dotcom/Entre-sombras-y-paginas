const crypto = require("node:crypto");

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const MFA_ISSUER = "Entre Sombras y Páginas";

function isMfaConfigured() {
  return /^[a-f0-9]{64}$/i.test(process.env.MFA_ENCRYPTION_KEY || "");
}

function encryptionKey() {
  const encoded = process.env.MFA_ENCRYPTION_KEY || "";
  if (!/^[a-f0-9]{64}$/i.test(encoded)) {
    throw new Error("MFA_ENCRYPTION_KEY debe contener 64 caracteres hexadecimales.");
  }
  return Buffer.from(encoded, "hex");
}

function encryptSecret(secret) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

function decryptSecret(encoded) {
  const data = Buffer.from(encoded || "", "base64url");
  if (data.length < 29) throw new Error("El secreto MFA guardado no es válido.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}

function createTotpSecret() {
  const bytes = crypto.randomBytes(20);
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function decodeBase32(value) {
  const normalized = String(value || "").replace(/=+$/g, "").toUpperCase();
  if (!normalized || !/^[A-Z2-7]+$/.test(normalized)) return null;
  let bits = 0;
  let current = 0;
  const output = [];
  for (const character of normalized) {
    current = (current << 5) | BASE32_ALPHABET.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      output.push((current >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

function codeForCounter(secret, counter) {
  const key = decodeBase32(secret);
  if (!key) return null;
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac("sha1", key).update(counterBytes).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1_000_000).padStart(6, "0");
}

function verifyTotp(secret, code, now = Date.now()) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return null;
  const currentCounter = Math.floor(now / 30_000);
  for (const counter of [currentCounter, currentCounter - 1]) {
    if (counter < 0) continue;
    const expected = Buffer.from(codeForCounter(secret, counter));
    const actual = Buffer.from(code);
    if (expected.length === actual.length && crypto.timingSafeEqual(expected, actual)) {
      return counter;
    }
  }
  return null;
}

function normalizeRecoveryCode(code) {
  if (typeof code !== "string") return "";
  const normalized = code.toUpperCase().replace(/[\s-]/g, "");
  return /^[A-F0-9]{24}$/.test(normalized) ? normalized : "";
}

function createRecoveryCodes(count = 8) {
  return Array.from({ length: count }, () => {
    const value = crypto.randomBytes(12).toString("hex").toUpperCase();
    return value.match(/.{1,4}/g).join("-");
  });
}

function hashRecoveryCode(code, userId) {
  const normalized = normalizeRecoveryCode(code);
  if (!normalized) return null;
  return crypto.createHash("sha256").update(`mfa-recovery:${userId}:${normalized}`).digest("hex");
}

module.exports = {
  MFA_ISSUER,
  createRecoveryCodes,
  createTotpSecret,
  decryptSecret,
  encryptSecret,
  hashRecoveryCode,
  isMfaConfigured,
  normalizeRecoveryCode,
  verifyTotp
};
