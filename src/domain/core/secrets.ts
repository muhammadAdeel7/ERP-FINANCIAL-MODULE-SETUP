/**
 * Encryption for secrets kept in the database (authenticator-app keys). AES-256-GCM with a key
 * derived from APP_SECRET. A shared or production database must set APP_SECRET; the local
 * embedded database falls back to a development key.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

let key: Buffer | undefined;
function getKey() {
  if (key) return key;
  const secret = process.env.APP_SECRET;
  if (!secret && (process.env.NODE_ENV === "production" || process.env.DATABASE_URL)) {
    throw new Error("APP_SECRET is not set. Set a long random value before using two-factor sign-in on a shared database.");
  }
  key = createHash("sha256").update(secret ?? "asani-erp-local-development-only").digest();
  return key;
}

export function encryptSecret(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", getKey(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${data.toString("base64url")}`;
}

export function decryptSecret(stored: string) {
  const [v, iv, tag, data] = stored.split(".");
  if (v !== "v1") throw new Error("Unknown secret format.");
  const d = createDecipheriv("aes-256-gcm", getKey(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}
