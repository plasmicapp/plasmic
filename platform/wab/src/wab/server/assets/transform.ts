import { ImgTransforms, imgTransformQuery } from "@plasmic-shared/assets/urls";
import { Readable } from "stream";
import type { ReadableStream as WebReadableStream } from "stream/web";

export type TransformResult = {
  body: Readable;
  contentType: string;
  size?: number;
};

export type AssetTransformer = (
  key: string,
  transforms: ImgTransforms,
  signal: AbortSignal,
) => Promise<TransformResult>;

export class TransformError extends Error {
  constructor(readonly status: number) {
    super(`Image transform failed with ${status}`);
  }
}

export function makeAssetTransformer(internalOrigin: string): AssetTransformer {
  return async (key, transforms, signal) => {
    const url = new URL(`/internal/transform/${key}`, internalOrigin);
    url.search = imgTransformQuery(transforms).toString();
    const res = await fetch(url, { signal });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      throw new TransformError(res.status);
    }
    const length = res.headers.get("content-length");
    return {
      body: Readable.fromWeb(res.body as WebReadableStream),
      contentType:
        res.headers.get("content-type") ?? "application/octet-stream",
      size: length ? Number(length) : undefined,
    };
  };
}
