import { makeS3Client } from "@/wab/server/util/s3-util";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { AssetId } from "@plasmic-shared/assets/urls";
import { Readable } from "stream";

export type AssetObject = {
  body: Readable;
  size: number;
  contentType: string;
  etag?: string;
  lastModified?: Date;
  disposition?: string;
};

export type AssetStorage = (
  key: AssetId,
  signal: AbortSignal,
) => Promise<AssetObject>;

export function makeAssetStorage(bucket: string): AssetStorage {
  const s3 = makeS3Client();
  return async (key, signal) => {
    // HEAD loses the error code that distinguishes a missing key from a missing bucket.
    const meta = await s3.send(
      new GetObjectCommand({ Bucket: bucket, Key: key }),
      { abortSignal: signal },
    );
    if (!(meta.Body instanceof Readable)) {
      throw new Error("Unexpected asset body");
    }
    if (meta.ContentLength === undefined) {
      meta.Body.destroy();
      throw new Error("Missing asset size");
    }
    return {
      body: meta.Body,
      size: meta.ContentLength,
      contentType: meta.ContentType ?? "application/octet-stream",
      etag: meta.ETag,
      lastModified: meta.LastModified,
      disposition: meta.ContentDisposition,
    };
  };
}
