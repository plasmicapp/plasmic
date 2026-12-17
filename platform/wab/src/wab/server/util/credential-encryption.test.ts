import {
  _testonly,
  randomizedTransformer,
  stableTransformer,
  tokenVariants,
} from "@/wab/server/util/credential-encryption";

const legacyStable = _testonly.legacyStable();
const legacyRandomized = _testonly.legacyRandomized();
const value = JSON.stringify({ secret: "α🗝" });
const [oldToken, currentToken] = tokenVariants(value);
const oldCredential = legacyRandomized.to(value);
// Fixed v2 fixtures using the test keys, independent of the current writer.
const currentCredential =
  "v2:755e12237ee5b712cab10a07ac3ccbb3504738ee160b17d6cfc5bf45604a5865e1d169cd45efb18d607fd3b9c9657462f85f51b7d984c4991bdf065ea58629ae3ececc7fa640d5ddea8e2d604715f7c25f9796145f5f5388e2a8f3b39537b04d0ebe68b5c07edaac2304cbd75664177b06eaee";

it("matches both token formats byte for byte", () => {
  expect(oldToken).toBe(legacyStable.to(value));
  expect(currentToken).toBe(
    "v2:e8700d57cc44e98715ef962d5a12576c89485c66a2ce1ce40951df9175ae79eeef1aca",
  );
});

it("keeps writes readable by the legacy transformers", () => {
  const token = stableTransformer.to(value)!;
  expect(token).toBe(oldToken);
  expect(legacyStable.from(token)).toBe(value);

  const credential = randomizedTransformer.to(value)!;
  expect(credential).not.toBe(randomizedTransformer.to(value));
  expect(legacyRandomized.from(credential)).toBe(value);
});

it.each([
  [stableTransformer, oldToken, currentToken],
  [randomizedTransformer, oldCredential, currentCredential],
] as const)(
  "authenticates only the indicated version",
  (cipher, old, current) => {
    expect(cipher.to(null)).toBeNull();
    expect(cipher.from(null)).toBeNull();
    for (const encoded of [old, current]) {
      expect(cipher.from(encoded)).toBe(value);
      const changed =
        encoded.slice(0, -1) + (encoded.endsWith("0") ? "1" : "0");
      for (const bad of [
        changed,
        encoded + "a",
        encoded + "zz",
        "v3:" + encoded,
      ]) {
        expect(() => cipher.from(bad)).toThrow();
      }
    }
    expect(() => cipher.from(current.slice(3))).toThrow();
  },
);
