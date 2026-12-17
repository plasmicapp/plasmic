import { logger } from "@/wab/server/observability";
import { md5 } from "@/wab/server/util/hash";
import { makeS3Client } from "@/wab/server/util/s3-util";
import { BadRequestError, NotFoundError } from "@/wab/shared/ApiErrors/errors";
import { ensure } from "@/wab/shared/common";
import { parseDataUrl } from "@/wab/shared/data-urls";
import { isSVG } from "@/wab/shared/svg-utils";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import * as Sentry from "@sentry/node";
import { UploadedFile } from "express-fileupload";
import FileType from "file-type";
import { extension } from "mime-types";
import { Result, err, ok } from "neverthrow";
import sharp from "sharp";
import { Readable } from "stream";

const siteAssetsBucket = process.env.SITE_ASSETS_BUCKET as string;
const siteAssetsBaseUrl = process.env.SITE_ASSETS_BASE_URL as string;

export interface ImageBuffer {
  buffer: Buffer;
  /** The media type read from the bytes such as "image/png". */
  type: string;
}

export async function loadSiteAssetUrl(
  url: string,
  opts: { maxBytes: number },
): Promise<Result<ImageBuffer, Error>> {
  if (!siteAssetsBaseUrl || !url.startsWith(siteAssetsBaseUrl)) {
    return err(new BadRequestError("Expected a site asset URL"));
  }

  try {
    const res = await makeS3Client().send(
      new GetObjectCommand({
        Bucket: siteAssetsBucket,
        Key: url.slice(siteAssetsBaseUrl.length),
      }),
    );
    const body = ensure(res.Body, "Site asset has no body");
    if ((res.ContentLength ?? Infinity) > opts.maxBytes) {
      // Close the download without reading it.
      if (body instanceof Readable) {
        body.destroy();
      }
      return err(new BadRequestError("Image is too large"));
    }

    const buffer = Buffer.from(await body.transformToByteArray());
    const type = (await getFileType(buffer))?.mime;
    return type?.startsWith("image/")
      ? ok({ buffer, type })
      : err(new BadRequestError("Expected an image"));
  } catch (e: unknown) {
    if (e instanceof Error && e.name === "NoSuchKey") {
      return err(new NotFoundError("Site asset not found"));
    }
    throw e;
  }
}

export async function loadUploadedImage(
  upload: UploadedFile,
): Promise<Result<ImageBuffer, Error>> {
  if (upload.truncated) {
    return err(new BadRequestError("Image is too large"));
  }

  const type = (await getFileType(upload.data))?.mime;
  return type?.startsWith("image/")
    ? ok({ buffer: upload.data, type })
    : err(new BadRequestError("Expected an image"));
}

async function getFileType(buffer: Buffer | ArrayBuffer) {
  let fileType = await FileType.fromBuffer(buffer);
  if ((!fileType || fileType.mime === "application/xml") && isSVG(buffer)) {
    fileType = {
      mime: "image/svg+xml" as FileType.MimeType,
      ext: "svg" as FileType.FileExtension,
    };
  }
  return fileType;
}

export async function uploadDataUriToS3(
  dataUri: string,
  opts?: { imageOnly?: boolean },
): Promise<Result<string, Error>> {
  if (!dataUri.startsWith("data:")) {
    // Already on S3
    return ok(dataUri);
  }
  const parsed = parseDataUrl(dataUri);
  const contentType = parsed.contentType;
  const fileBuffer = parsed.toBuffer();

  return (await uploadFileToS3(fileBuffer, { ...opts, contentType })).map(
    (res) => res.url,
  );
}

export const jpegOptions = { quality: 80, progressive: true, mozjpeg: true };

export async function uploadFileToS3(
  fileBuffer: Buffer,
  opts?: {
    imageOnly?: boolean;
    contentType?: string;
    jpegAlreadyOptimized?: boolean;
  },
): Promise<Result<{ url: string; mimeType: string | undefined }, Error>> {
  const imageOnly = opts?.imageOnly ?? true;

  const fileType = await getFileType(fileBuffer);
  const mime = fileType?.mime ?? opts?.contentType;
  const ext = fileType?.ext ?? (mime && extension(mime));

  let optimizedBuffer = fileBuffer;
  const isJpeg = fileType?.mime === "image/jpeg";
  if (
    (isJpeg && !opts?.jpegAlreadyOptimized) ||
    fileType?.mime === "image/png"
  ) {
    try {
      optimizedBuffer = await sharp(fileBuffer)
        .jpeg({ ...jpegOptions, force: false })
        .png({ progressive: true, force: false })
        .toBuffer();
    } catch (e) {
      return err(new BadRequestError(`Could not read image: ${e.message}`));
    }
  }

  if (!fileType && (imageOnly || !mime || !ext)) {
    return err(new BadRequestError("Unsupported file type"));
  }

  const fileHash = md5(isJpeg ? optimizedBuffer : fileBuffer);
  const storagePath = `${fileHash}.${ext}`;

  try {
    const { Location } = await new Upload({
      client: makeS3Client(),
      params: {
        Bucket: siteAssetsBucket,
        Key: storagePath,
        Body: optimizedBuffer,
        ContentType: mime,
        ACL: !process.env.S3_ENDPOINT ? "public-read" : undefined, // TODO: Remove this when we migrate to GCS,
        CacheControl: `max-age=3600, s-maxage=31536000`,
      },
    }).done();

    // Replace dataUri by the URL of the just uploaded asset.
    // The value of siteAssetBaseUrl is expected to be the CDN base URL,
    // but if it's not available, we simply use the plain S3 URL.
    return ok({
      url: siteAssetsBaseUrl
        ? `${siteAssetsBaseUrl}${storagePath}`
        : ensure(Location, "Upload reported no Location for the asset"),
      mimeType: mime,
    });
  } catch (e) {
    logger.error(`Could not upload asset to S3.`, e);
    Sentry.captureMessage(`Could not upload asset to S3 (${e.message}).`);
    return err(e);
  }
}
