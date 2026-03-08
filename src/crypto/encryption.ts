import * as crypto from 'crypto';

export interface CryptoSession {
  publicKey: crypto.KeyObject;
  privateKey: crypto.KeyObject;
  publicKeyDer: Buffer;
  sharedSecret: Buffer | null;
  encryptionKey: Buffer | null;
  verificationCode: string | null;
  destroyed: boolean;
}

export interface EncryptedPayload {
  nonce: Buffer;
  ciphertext: Buffer;
  authTag: Buffer;
}

const HKDF_INFO = 'envdrop-v1-enc';
const NONCE_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

export function createSession(): CryptoSession {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const publicKeyDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;

  return {
    publicKey,
    privateKey,
    publicKeyDer: Buffer.from(publicKeyDer),
    sharedSecret: null,
    encryptionKey: null,
    verificationCode: null,
    destroyed: false,
  };
}

export function completeKeyExchange(session: CryptoSession, remotePublicKeyDer: Buffer): string {
  if (session.destroyed) {
    throw new Error('Session has been destroyed');
  }

  const remoteKey = crypto.createPublicKey({
    key: remotePublicKeyDer,
    format: 'der',
    type: 'spki',
  });

  const sharedSecret = crypto.diffieHellman({
    privateKey: session.privateKey,
    publicKey: remoteKey,
  });
  session.sharedSecret = Buffer.from(sharedSecret);

  // Derive encryption key via HKDF — salt is sorted concat of both public keys
  const salt = Buffer.concat(
    [session.publicKeyDer, remotePublicKeyDer].sort(Buffer.compare)
  );
  const derived = crypto.hkdfSync('sha256', session.sharedSecret, salt, HKDF_INFO, 32);
  session.encryptionKey = Buffer.from(derived);

  // Generate 4-digit verification code
  const combined = Buffer.concat(
    [session.publicKeyDer, remotePublicKeyDer].sort(Buffer.compare)
  );
  const hash = crypto.createHash('sha256').update(combined).digest();
  const code = (hash.readUInt16BE(0) % 10000).toString().padStart(4, '0');
  session.verificationCode = code;

  return code;
}

export function encrypt(session: CryptoSession, plaintext: Buffer): EncryptedPayload {
  if (session.destroyed) {
    throw new Error('Session has been destroyed');
  }
  if (!session.encryptionKey) {
    throw new Error('Key exchange not completed');
  }

  const nonce = crypto.randomBytes(NONCE_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', session.encryptionKey, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return { nonce, ciphertext, authTag };
}

export function decrypt(session: CryptoSession, payload: EncryptedPayload): Buffer {
  if (session.destroyed) {
    throw new Error('Session has been destroyed');
  }
  if (!session.encryptionKey) {
    throw new Error('Key exchange not completed');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', session.encryptionKey, payload.nonce);
  decipher.setAuthTag(payload.authTag);

  try {
    const plaintext = Buffer.concat([decipher.update(payload.ciphertext), decipher.final()]);
    return plaintext;
  } catch {
    throw new Error('Decryption failed: data may have been tampered with');
  }
}

export function serializePayload(payload: EncryptedPayload): Buffer {
  return Buffer.concat([
    payload.nonce,     // 12 bytes
    payload.authTag,   // 16 bytes
    payload.ciphertext // variable
  ]);
}

export function deserializePayload(buffer: Buffer): EncryptedPayload {
  if (buffer.length < NONCE_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error('Buffer too short to contain a valid payload');
  }

  const nonce = buffer.subarray(0, NONCE_LENGTH);
  const authTag = buffer.subarray(NONCE_LENGTH, NONCE_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = buffer.subarray(NONCE_LENGTH + AUTH_TAG_LENGTH);

  return {
    nonce: Buffer.from(nonce),
    authTag: Buffer.from(authTag),
    ciphertext: Buffer.from(ciphertext),
  };
}

export function destroySession(session: CryptoSession): void {
  if (session.sharedSecret) {
    session.sharedSecret.fill(0);
    session.sharedSecret = null;
  }
  if (session.encryptionKey) {
    session.encryptionKey.fill(0);
    session.encryptionKey = null;
  }
  session.verificationCode = null;
  session.destroyed = true;
}
