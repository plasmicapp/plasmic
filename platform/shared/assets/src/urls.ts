import {
  DEFAULT_IMG_FORMAT,
  ImgTransforms,
  imgTransformQuery,
  parseImgTransforms,
} from "./transforms";

export * from "./transforms";

export const IMG_OPTIMIZER_PATH = "/img-optimizer/v1/img";

export type AssetId = string;
export type AssetInfo = {
  owner: string;
  assetId: AssetId;
  transforms?: ImgTransforms;
};

const SAFE_SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

export function isScopedAssetPath(url: URL): boolean {
  return url.pathname.startsWith("/i/") && url.searchParams.has("o");
}

// Check the supplied path before URL normalization removes dot segments.
export function parseAssetLocation(
  input: string,
  allowedOrigins: readonly string[],
): URL | null {
  const match = /^https?:\/\/[^/?#]+(\/[^?#]*)/.exec(input);
  if (!match || /[\\\s#]/.test(input) || match[1].includes("%")) {
    return null;
  }
  try {
    const url = new URL(input);
    return allowedOrigins.includes(url.origin) &&
      !url.username &&
      !url.password &&
      url.pathname === match[1]
      ? url
      : null;
  } catch {
    return null;
  }
}

/** Parse the original request target before any path normalization. */
export function parseAssetPath(path: string): AssetInfo | null {
  const split = path.indexOf("?");
  if (!path.startsWith("/i/") || split < 0) {
    return null;
  }
  const assetId = path.slice(3, split);
  const query = new URLSearchParams(path.slice(split));
  const owners = query.getAll("o");
  const owner = owners[0];
  if (
    owners.length !== 1 ||
    !SAFE_SEGMENT.test(assetId) ||
    !SAFE_SEGMENT.test(owner)
  ) {
    return null;
  }
  query.delete("o");
  if (!query.size) {
    return { assetId, owner };
  }
  const transforms = parseImgTransforms(query);
  return transforms && { assetId, owner, transforms };
}

export function toRawUrl(
  { assetId, owner }: AssetInfo,
  origin: string,
): string {
  if (!SAFE_SEGMENT.test(assetId) || !SAFE_SEGMENT.test(owner)) {
    throw new Error("Invalid asset URL");
  }
  return `${new URL(origin).origin}/i/${assetId}?o=${owner}`;
}

export function parseScopedAssetUrl(
  input: string,
  allowedOrigins: readonly string[],
): AssetInfo | null {
  const wrapper = parseAssetLocation(input, allowedOrigins);
  if (!wrapper) {
    return null;
  }
  if (wrapper.pathname !== IMG_OPTIMIZER_PATH) {
    return parseAssetPath(wrapper.pathname + wrapper.search);
  }
  const query = wrapper.searchParams;
  const sources = query.getAll("src");
  if (sources.length !== 1) {
    return null;
  }
  query.delete("src");
  // Older SDKs send q=0 for default quality.
  if (query.getAll("q").length === 1 && query.get("q") === "0") {
    query.delete("q");
  }
  const url = parseAssetLocation(sources[0], allowedOrigins);
  const asset = url && parseAssetPath(url.pathname + url.search);
  const overrides = parseImgTransforms(query);
  return (
    asset &&
    overrides && {
      ...asset,
      transforms: { ...asset.transforms, ...overrides },
    }
  );
}

export function toImgOptimizerUrl(value: AssetInfo, origin: string): string {
  const query = imgTransformQuery(value.transforms ?? {});
  // A transform URL always has a parameter, so it never parses as raw.
  if (!query.size) {
    query.set("f", DEFAULT_IMG_FORMAT);
  }
  return `${toRawUrl(value, origin)}&${query}`;
}
