import {
  IMG_OPTIMIZER_PATH,
  parseAssetPath,
  parseScopedAssetUrl,
  toImgOptimizerUrl,
  toRawUrl,
} from "./urls";
import { expect, it } from "vitest";

const origin = "https://assets.example";
const asset = { assetId: "file.png", owner: "shop_A" };
const raw = "/i/file.png?o=shop_A";

it("round-trips opaque IDs with and without transforms", () => {
  expect(toRawUrl(asset, origin)).toBe(origin + raw);
  expect(parseAssetPath(raw)).toEqual(asset);
  const image = {
    ...asset,
    transforms: { w: 4096, q: 100, f: "webp" },
  } as const;
  const path = raw + "&w=4096&q=100&f=webp";
  expect(toImgOptimizerUrl(image, origin)).toBe(origin + path);
  expect(parseScopedAssetUrl(origin + path, [origin])).toEqual(image);
  expect(toImgOptimizerUrl(asset, origin)).toBe(origin + raw + "&f=png");
});

function wrapped(src: string, params = "") {
  return parseScopedAssetUrl(
    `${origin}${IMG_OPTIMIZER_PATH}?src=${encodeURIComponent(src)}${params}`,
    [origin],
  );
}

it("applies wrapper overrides and normalizes jpg", () => {
  expect(wrapped(origin + raw + "&w=320&f=png", "&f=jpg")).toEqual({
    ...asset,
    transforms: { w: 320, f: "jpeg" },
  });
});

it.each(["&src=x", "&q=0&q=75"])(
  "rejects duplicate wrapper values %s",
  (query) => {
    expect(wrapped(origin + raw, query)).toBeNull();
  },
);

it.each([
  "/x/file?o=a",
  "/i/file",
  "/i/file?o=",
  "/i/../file?o=a",
  "/i/%2efile?o=a",
  raw + "&o=b",
  raw + "%2fA",
  raw + "%252fA",
  raw + "#x",
])("rejects malformed paths %s", (path) => {
  expect(parseAssetPath(path)).toBeNull();
});

it.each([
  "w=0",
  "w=4097",
  "w=1.5",
  "w=1x",
  "w=01",
  "q=0",
  "q=101",
  "w=1&w=2",
  "f=raw",
  "f=jpg&f=png",
  "src=x",
  "w[]=2",
])("rejects invalid transforms %s", (query) => {
  expect(parseAssetPath(raw + "&" + query)).toBeNull();
});

it.each([
  origin + "/x/.." + raw,
  "https://user@assets.example" + raw,
  "https://assets.example.evil" + raw,
  origin + "/\\p" + raw,
])("rejects ambiguous or untrusted sources %s", (src) => {
  expect(wrapped(src)).toBeNull();
});

it("rejects unsafe IDs during serialization", () => {
  expect(() => toRawUrl({ ...asset, assetId: "../file" }, origin)).toThrow();
  expect(() => toRawUrl({ ...asset, owner: "a&w=1" }, origin)).toThrow();
});
