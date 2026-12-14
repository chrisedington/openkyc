import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ALGO = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;
const DEV_MASTER_KEY_RAW = 'openkyc-dev-insecure-master-key-do-not-use-in-production-0001';

function deriveKey(secret: string): Buffer {
  const trimmed = secret.trim();
  const base64Buf = Buffer.from(trimmed, 'base64');
  if (base64Buf.length === KEY_BYTES && /^[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return base64Buf;
  }
  const hexBuf = Buffer.from(trimmed, 'hex');
  if (hexBuf.length === KEY_BYTES && /^[0-9a-fA-F]+$/.test(trimmed)) {
    return hexBuf;
  }
  return createHash('sha256').update(trimmed, 'utf8').digest();
}

export class EnvelopeCrypto {
  private readonly primaryKek: Buffer;
  private readonly readKeks: Buffer[];

  constructor(options?: { primaryKey?: string; readKeys?: string[] }) {
    const isProd = process.env['APP_ENV'] === 'production' || process.env['NODE_ENV'] === 'production';
    const rawPrimary =
      options?.primaryKey ?? process.env['OPENKYC_MASTER_KEY'] ?? process.env['KMS_LOCAL_MASTER_KEY'] ?? '';

    if (!rawPrimary.trim() || rawPrimary.trim() === DEV_MASTER_KEY_RAW) {
      if (isProd) {
        throw new Error(
          'OPENKYC_MASTER_KEY (or KMS_LOCAL_MASTER_KEY) must be set to a unique high-entropy secret in production.',
        );
      }
    }

    const effective = rawPrimary.trim() || DEV_MASTER_KEY_RAW;
    this.primaryKek = deriveKey(effective);

    const extraRaw =
      options?.readKeys ??
      (process.env['OPENKYC_MASTER_KEY_READ_KEYS'] ?? process.env['KMS_READ_KEYS'] ?? '')
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);
    this.readKeks = [this.primaryKek, ...extraRaw.map((k) => deriveKey(k))];
  }

  generateWrappedDek(tenantId: string): { dek: Buffer; wrappedDek: string } {
    const dek = randomBytes(KEY_BYTES);
    const wrappedDek = this.wrapDek(tenantId, dek);
    return { dek, wrappedDek };
  }

  wrapDek(tenantId: string, dek: Buffer): string {
    return encryptBuffer(this.primaryKek, dek, `dek:${tenantId}`);
  }

  unwrapDek(tenantId: string, wrappedDek: string): Buffer {
    let lastError: unknown;
    for (const kek of this.readKeks) {
      try {
        return decryptBuffer(kek, wrappedDek, `dek:${tenantId}`);
      } catch (err) {
        lastError = err;
      }
    }
    throw new Error(
      `Failed to unwrap tenant data key: ${lastError instanceof Error ? lastError.message : 'unknown error'}`,
    );
  }

  encryptString(dek: Buffer, tenantId: string, plaintext: string): string {
    return encryptBuffer(dek, Buffer.from(plaintext, 'utf8'), `tenant:${tenantId}`);
  }

  decryptString(dek: Buffer, tenantId: string, ciphertext: string): string {
    return decryptBuffer(dek, ciphertext, `tenant:${tenantId}`).toString('utf8');
  }

  encryptJson(dek: Buffer, tenantId: string, value: unknown): string {
    return this.encryptString(dek, tenantId, JSON.stringify(value));
  }

  decryptJson<T>(dek: Buffer, tenantId: string, ciphertext: string): T {
    return JSON.parse(this.decryptString(dek, tenantId, ciphertext)) as T;
  }

  encryptBytes(dek: Buffer, tenantId: string, bytes: Buffer): Buffer {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGO, dek, iv);
    cipher.setAAD(Buffer.from(`blob:${tenantId}`, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([Buffer.from('OKYC1', 'ascii'), iv, tag, encrypted]);
  }

  decryptBytes(dek: Buffer, tenantId: string, sealed: Buffer): Buffer {
    const header = sealed.subarray(0, 5).toString('ascii');
    if (header !== 'OKYC1') {
      throw new Error('Unrecognized encrypted blob envelope version.');
    }
    const iv = sealed.subarray(5, 5 + IV_BYTES);
    const tag = sealed.subarray(5 + IV_BYTES, 5 + IV_BYTES + 16);
    const data = sealed.subarray(5 + IV_BYTES + 16);
    const decipher = createDecipheriv(ALGO, dek, iv);
    decipher.setAAD(Buffer.from(`blob:${tenantId}`, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]);
  }
}

function encryptBuffer(key: Buffer, plaintext: Buffer, aad: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGO, key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

function decryptBuffer(key: Buffer, envelope: string, aad: string): Buffer {
  const parts = envelope.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted envelope format.');
  }
  const iv = Buffer.from(parts[1] ?? '', 'base64url');
  const tag = Buffer.from(parts[2] ?? '', 'base64url');
  const data = Buffer.from(parts[3] ?? '', 'base64url');
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}
