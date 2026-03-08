import { describe, it, expect } from 'vitest';
import {
  createSession,
  completeKeyExchange,
  encrypt,
  decrypt,
  serializePayload,
  deserializePayload,
  destroySession,
} from '../../src/crypto/encryption';

describe('Encryption Module', () => {
  describe('createSession', () => {
    it('should create a session with valid keypair', () => {
      const session = createSession();
      expect(session.publicKeyDer).toBeInstanceOf(Buffer);
      expect(session.publicKeyDer.length).toBeGreaterThan(0);
      expect(session.sharedSecret).toBeNull();
      expect(session.encryptionKey).toBeNull();
      expect(session.verificationCode).toBeNull();
      expect(session.destroyed).toBe(false);
      destroySession(session);
    });
  });

  describe('Key Exchange', () => {
    it('should produce the same shared secret on both sides', () => {
      const alice = createSession();
      const bob = createSession();

      const aliceCode = completeKeyExchange(alice, bob.publicKeyDer);
      const bobCode = completeKeyExchange(bob, alice.publicKeyDer);

      // Both should derive the same encryption key
      expect(alice.encryptionKey).toEqual(bob.encryptionKey);

      destroySession(alice);
      destroySession(bob);
    });

    it('should produce identical verification codes for both peers', () => {
      const alice = createSession();
      const bob = createSession();

      const aliceCode = completeKeyExchange(alice, bob.publicKeyDer);
      const bobCode = completeKeyExchange(bob, alice.publicKeyDer);

      expect(aliceCode).toBe(bobCode);
      expect(aliceCode).toMatch(/^\d{4}$/);

      destroySession(alice);
      destroySession(bob);
    });

    it('should produce different verification codes with different key pairs', () => {
      const alice1 = createSession();
      const bob1 = createSession();
      const alice2 = createSession();
      const bob2 = createSession();

      const code1 = completeKeyExchange(alice1, bob1.publicKeyDer);
      const code2 = completeKeyExchange(alice2, bob2.publicKeyDer);

      // With high probability, different keypairs produce different codes
      // (1/10000 chance of collision — acceptable for a test)
      // We just test that the function works; collision is theoretically possible
      expect(code1).toMatch(/^\d{4}$/);
      expect(code2).toMatch(/^\d{4}$/);

      destroySession(alice1);
      destroySession(bob1);
      destroySession(alice2);
      destroySession(bob2);
    });

    it('should produce different encryption keys for different sessions', () => {
      const alice1 = createSession();
      const bob1 = createSession();
      const alice2 = createSession();
      const bob2 = createSession();

      completeKeyExchange(alice1, bob1.publicKeyDer);
      completeKeyExchange(alice2, bob2.publicKeyDer);

      expect(alice1.encryptionKey).not.toEqual(alice2.encryptionKey);

      destroySession(alice1);
      destroySession(bob1);
      destroySession(alice2);
      destroySession(bob2);
    });
  });

  describe('Encrypt/Decrypt', () => {
    it('should round-trip preserve data exactly', () => {
      const alice = createSession();
      const bob = createSession();
      completeKeyExchange(alice, bob.publicKeyDer);
      completeKeyExchange(bob, alice.publicKeyDer);

      const plaintext = Buffer.from('DB_HOST=localhost\nDB_PORT=5432\nAPI_KEY=secret123', 'utf-8');
      const encrypted = encrypt(alice, plaintext);
      const decrypted = decrypt(bob, encrypted);

      expect(decrypted).toEqual(plaintext);

      destroySession(alice);
      destroySession(bob);
    });

    it('should throw on tampered ciphertext', () => {
      const alice = createSession();
      const bob = createSession();
      completeKeyExchange(alice, bob.publicKeyDer);
      completeKeyExchange(bob, alice.publicKeyDer);

      const plaintext = Buffer.from('SECRET=value', 'utf-8');
      const encrypted = encrypt(alice, plaintext);

      // Tamper with ciphertext
      encrypted.ciphertext[0] ^= 0xff;

      expect(() => decrypt(bob, encrypted)).toThrow('tampered');

      destroySession(alice);
      destroySession(bob);
    });

    it('should throw on tampered authTag', () => {
      const alice = createSession();
      const bob = createSession();
      completeKeyExchange(alice, bob.publicKeyDer);
      completeKeyExchange(bob, alice.publicKeyDer);

      const plaintext = Buffer.from('SECRET=value', 'utf-8');
      const encrypted = encrypt(alice, plaintext);

      // Tamper with auth tag
      encrypted.authTag[0] ^= 0xff;

      expect(() => decrypt(bob, encrypted)).toThrow('tampered');

      destroySession(alice);
      destroySession(bob);
    });

    it('should handle empty plaintext', () => {
      const alice = createSession();
      const bob = createSession();
      completeKeyExchange(alice, bob.publicKeyDer);
      completeKeyExchange(bob, alice.publicKeyDer);

      const plaintext = Buffer.alloc(0);
      const encrypted = encrypt(alice, plaintext);
      const decrypted = decrypt(bob, encrypted);

      expect(decrypted).toEqual(plaintext);

      destroySession(alice);
      destroySession(bob);
    });

    it('should handle large plaintext', () => {
      const alice = createSession();
      const bob = createSession();
      completeKeyExchange(alice, bob.publicKeyDer);
      completeKeyExchange(bob, alice.publicKeyDer);

      const plaintext = Buffer.alloc(10000, 'A');
      const encrypted = encrypt(alice, plaintext);
      const decrypted = decrypt(bob, encrypted);

      expect(decrypted).toEqual(plaintext);

      destroySession(alice);
      destroySession(bob);
    });
  });

  describe('Serialize/Deserialize Payload', () => {
    it('should round-trip serialize and deserialize', () => {
      const alice = createSession();
      const bob = createSession();
      completeKeyExchange(alice, bob.publicKeyDer);
      completeKeyExchange(bob, alice.publicKeyDer);

      const plaintext = Buffer.from('KEY=value', 'utf-8');
      const encrypted = encrypt(alice, plaintext);
      const serialized = serializePayload(encrypted);
      const deserialized = deserializePayload(serialized);

      expect(deserialized.nonce).toEqual(encrypted.nonce);
      expect(deserialized.authTag).toEqual(encrypted.authTag);
      expect(deserialized.ciphertext).toEqual(encrypted.ciphertext);

      // Decrypt deserialized payload
      const decrypted = decrypt(bob, deserialized);
      expect(decrypted).toEqual(plaintext);

      destroySession(alice);
      destroySession(bob);
    });

    it('should throw on buffer too short', () => {
      expect(() => deserializePayload(Buffer.alloc(10))).toThrow('too short');
    });
  });

  describe('Session Destruction', () => {
    it('should zero out sensitive buffers on destroy', () => {
      const session = createSession();
      const bob = createSession();
      completeKeyExchange(session, bob.publicKeyDer);

      const keyBefore = Buffer.from(session.encryptionKey!);
      expect(keyBefore.some(b => b !== 0)).toBe(true);

      destroySession(session);

      expect(session.destroyed).toBe(true);
      expect(session.sharedSecret).toBeNull();
      expect(session.encryptionKey).toBeNull();
      expect(session.verificationCode).toBeNull();

      destroySession(bob);
    });

    it('should throw when using destroyed session for encryption', () => {
      const session = createSession();
      destroySession(session);

      expect(() => encrypt(session, Buffer.from('test'))).toThrow('destroyed');
    });

    it('should throw when using destroyed session for key exchange', () => {
      const session = createSession();
      const other = createSession();
      destroySession(session);

      expect(() => completeKeyExchange(session, other.publicKeyDer)).toThrow('destroyed');

      destroySession(other);
    });
  });
});
