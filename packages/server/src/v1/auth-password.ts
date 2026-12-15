import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

// OWASP Password Storage Cheat Sheet, scrypt profile using 32 MiB.
const options = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const prefix = `scrypt$${options.N}$${options.r}$${options.p}$`;
const saltBytes = 16;
const digestBytes = 32;
const derive = promisify(
  (password: string, salt: Buffer, done: (error: Error | null, key: Buffer) => void) => {
    scrypt(password, salt, digestBytes, options, done);
  },
);

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(saltBytes);
  const digest = await derive(password, salt);
  return `${prefix}${salt.toString('base64url')}$${digest.toString('base64url')}`;
}

/** Unknown accounts still perform the same KDF as existing accounts before returning 401. */
export async function passwordMatches(password: string, stored: string | undefined): Promise<boolean> {
  const parts = stored?.startsWith(prefix) ? stored.slice(prefix.length).split('$') : [];
  const parsedSalt = Buffer.from(parts[0] ?? '', 'base64url');
  const parsedDigest = Buffer.from(parts[1] ?? '', 'base64url');
  const valid = parts.length === 2 && parsedSalt.length === saltBytes && parsedDigest.length === digestBytes;
  const actual = await derive(password, valid ? parsedSalt : Buffer.alloc(saltBytes));
  return timingSafeEqual(actual, valid ? parsedDigest : Buffer.alloc(digestBytes)) && valid;
}
