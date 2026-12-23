const FORMATS = ["avif", "gif", "jpeg", "png", "tiff", "webp"] as const;
export type ImgFormat = (typeof FORMATS)[number];
export type ImgTransforms = {
  /** Output width in pixels. Height follows the original aspect ratio. */
  w?: number;
  /** Encoding quality from 1 to 100. */
  q?: number;
  /** Output image format. */
  f?: ImgFormat;
};

export const DEFAULT_IMG_FORMAT = "png";

export function parseImgTransforms(
  query: URLSearchParams,
): ImgTransforms | null {
  const result: ImgTransforms = {};
  for (const [key, value] of query) {
    if (key === "w" || key === "q") {
      if (
        result[key] !== undefined ||
        !/^[1-9][0-9]*$/.test(value) ||
        Number(value) > (key === "w" ? 4096 : 100)
      ) {
        return null;
      }
      result[key] = Number(value);
    } else if (key === "f") {
      const format = value === "jpg" ? "jpeg" : value;
      if (result.f || !FORMATS.includes(format as ImgFormat)) {
        return null;
      }
      result.f = format as ImgFormat;
    } else {
      return null;
    }
  }
  return result;
}

export function imgTransformQuery(transforms: ImgTransforms): URLSearchParams {
  const query = new URLSearchParams();
  for (const key of ["w", "q", "f"] as const) {
    if (transforms[key] !== undefined) {
      query.set(key, String(transforms[key]));
    }
  }
  if (!parseImgTransforms(query)) {
    throw new Error("Invalid image transforms");
  }
  return query;
}
