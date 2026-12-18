import { getEncryptionKeys } from "@/wab/server/secrets";
import { makeSivEncryptor, makeStableEncryptor } from "@/wab/server/util/crypt";
import crypto from "crypto";
import Cryptr from "cryptr";
import memoizeOne from "memoize-one";

const prefix = "v2:";

export function isV2(value: string) {
  return value.startsWith(prefix);
}

export function deriveKey(purpose: string, length: number) {
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      Buffer.from(getEncryptionKeys().v2, "hex"),
      "",
      "plasmic/v2/" + purpose,
      length,
    ),
  );
}

interface Cipher {
  to(value: string): string;
  from(value: string): string;
}

function versionedTransformer({
  legacy,
  v2,
}: {
  legacy: () => Cipher;
  v2: () => Cipher;
}) {
  return {
    to(value: string | null) {
      return value == null ? value : prefix + v2().to(value);
    },
    from(value: string | null) {
      if (value == null) {
        return value;
      }
      const current = typeof value === "string" && isV2(value);
      const hex = current ? value.slice(prefix.length) : value;
      if (
        typeof hex !== "string" ||
        hex.length % 2 ||
        !/^[0-9a-f]+$/i.test(hex) ||
        (current && hex !== hex.toLowerCase())
      ) {
        throw new Error("Invalid credential ciphertext");
      }
      return (current ? v2() : legacy()).from(hex);
    },
  };
}

function randomized(key: string): Cipher {
  const cipher = new Cryptr(key);
  return { to: cipher.encrypt, from: cipher.decrypt };
}

// Pruning jobs import entity metadata without access to secrets.
const legacyRandomized = memoizeOne(() =>
  randomized(getEncryptionKeys().legacy),
);
const legacyStable = memoizeOne(() =>
  makeStableEncryptor(getEncryptionKeys().legacy),
);
const stableV2 = memoizeOne(() => makeSivEncryptor(deriveKey("tokens", 64)));

export const randomizedTransformer = versionedTransformer({
  legacy: legacyRandomized,
  v2: memoizeOne(() =>
    randomized(deriveKey("credentials", 32).toString("hex")),
  ),
});

export const stableTransformer = versionedTransformer({
  legacy: legacyStable,
  v2: stableV2,
});

export function tokenVariants(token: string) {
  return [legacyStable().to(token), stableTransformer.to(token)!];
}

export const _testonly = { legacyRandomized, legacyStable };
