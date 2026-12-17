import crypto from "crypto";

const encryptionAlgorithm = "aes-256-gcm";
const stableIv = "7b40ddbfd7b334bd9628a2ab624717f6";
const stableSalt =
  "82dfa5d0e69f74709499686119a46db3420ffc9e8703e1d2c0dc0b6e4049bd6aa55b84e393f8100e8754f76a2eabf718c58a7c06b4a5774130197dffc593aa1e";

/**
 * Legacy token lookups rely on the same token always producing the same ciphertext.
 * This implementation reuses a fixed IV with AES-GCM, which is unsafe.
 * During rollout, stableTransformer still writes this format for older servers.
 */
export function makeStableEncryptor(key: string) {
  const stableKey = crypto.pbkdf2Sync(key, stableSalt, 100000, 32, "sha512");
  return {
    /**
     * Encrypts `value`
     */
    to: (value: string): string => {
      const cipher = crypto.createCipheriv(
        encryptionAlgorithm,
        stableKey,
        stableIv,
      );
      const encrypted = Buffer.concat([
        cipher.update(String(value), "utf8"),
        cipher.final(),
      ]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([tag, encrypted]).toString("hex");
    },

    /**
     * Decrypts `value` string
     */
    from: (value: string): string => {
      const tagLength = 16;
      const bufferValue = Buffer.from(value, "hex");
      const tag = bufferValue.slice(0, tagLength);
      const encrypted = bufferValue.slice(tagLength);
      const decipher = crypto.createDecipheriv(
        encryptionAlgorithm,
        stableKey,
        stableIv,
      );
      decipher.setAuthTag(tag);
      return decipher.update(encrypted) + decipher.final("utf8");
    },
  };
}

// AES-SIV authenticates the entire token in one update. Store the 16-byte
// synthetic IV (authentication tag) before the ciphertext, as in RFC 5297.
export function makeSivEncryptor(key: Buffer) {
  return {
    to(value: string) {
      const cipher = crypto.createCipheriv("aes-256-siv", key, null);
      const encrypted = cipher.update(value, "utf8");
      const final = cipher.final();
      return Buffer.concat([cipher.getAuthTag(), encrypted, final]).toString(
        "hex",
      );
    },
    from(hex: string) {
      const bytes = Buffer.from(hex, "hex");
      const decipher = crypto.createDecipheriv("aes-256-siv", key, null);
      decipher.setAuthTag(bytes.subarray(0, 16));
      return Buffer.concat([
        decipher.update(bytes.subarray(16)),
        decipher.final(),
      ]).toString("utf8");
    },
  };
}
