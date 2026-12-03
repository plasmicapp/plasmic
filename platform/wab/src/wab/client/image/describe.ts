import { normalizeError, reportError } from "@/wab/client/ErrorNotifications";
import { AppCtx } from "@/wab/client/app-ctx";
import {
  DESCRIBABLE_IMAGE_TYPES,
  DESCRIBE_IMAGE_MAX_DIM,
  DescribeImageRequest,
} from "@/wab/shared/ApiSchema";
import { ensure, withTimeout } from "@/wab/shared/common";

type ImageToDescribe =
  | { type: "blob"; blob: Blob; width: number; height: number }
  | { type: "url"; url: string };

export async function describeImage(appCtx: AppCtx, input: ImageToDescribe) {
  if (
    !appCtx.appConfig.enableImageDescriptions ||
    (input.type === "blob" &&
      !DESCRIBABLE_IMAGE_TYPES.includes(input.blob.type))
  ) {
    return undefined;
  }

  try {
    const request: DescribeImageRequest =
      input.type === "url"
        ? { imageUrl: input.url }
        : {
            imageFile:
              Math.max(input.width, input.height) <= DESCRIBE_IMAGE_MAX_DIM
                ? input.blob
                : await shrinkImageToPng(input.blob, input.width, input.height),
          };
    const { description } = await withTimeout(
      appCtx.api.describeImage(request),
      "Describing the image took too long",
      // Uploads wait for the description, so they give up sooner.
      input.type === "url" ? 15000 : 5000,
    );
    return description;
  } catch (e) {
    reportError(normalizeError(e), "Image description failed");
    return undefined;
  }
}

/**
 * Resizes an image to at most DESCRIBE_IMAGE_MAX_DIM pixels.
 */
async function shrinkImageToPng(blob: Blob, width: number, height: number) {
  const scale = DESCRIBE_IMAGE_MAX_DIM / Math.max(width, height);
  const resizeWidth = Math.round(width * scale);
  const resizeHeight = Math.round(height * scale);
  const bitmap = await createImageBitmap(blob, {
    resizeWidth,
    resizeHeight,
    resizeQuality: "high",
  });

  try {
    const canvas = new OffscreenCanvas(resizeWidth, resizeHeight);
    ensure(canvas.getContext("2d"), "Canvas has no 2D context").drawImage(
      bitmap,
      0,
      0,
    );
    return await canvas.convertToBlob({ type: "image/png" });
  } finally {
    bitmap.close();
  }
}
