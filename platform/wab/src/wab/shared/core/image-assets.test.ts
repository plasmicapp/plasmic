import { ImageAssetType } from "@/wab/shared/core/image-asset-type";
import {
  getDescribableImageUrl,
  mkImageAsset,
} from "@/wab/shared/core/image-assets";

const SITE_ASSETS = "https://site-assets.example.com/";

describe("getDescribableImageUrl", () => {
  function mkPicture(dataUri: string) {
    return mkImageAsset({
      name: "image",
      type: ImageAssetType.Picture,
      dataUri,
    });
  }

  it("returns the URL of a PNG, JPEG, WebP or GIF picture", () => {
    for (const file of ["a.png", "a.jpg", "a.jpeg", "a.webp", "a.gif"]) {
      const url = `${SITE_ASSETS}${file}`;
      expect(getDescribableImageUrl(mkPicture(url))).toBe(url);
    }
  });

  it("returns nothing for an SVG picture", () => {
    expect(
      getDescribableImageUrl(mkPicture(`${SITE_ASSETS}a.svg`)),
    ).toBeUndefined();
  });

  it("returns nothing for a picture stored as a data URL", () => {
    expect(
      getDescribableImageUrl(mkPicture("data:image/png;base64,iVBORw0KGgo=")),
    ).toBeUndefined();
  });

  it("returns nothing for an icon or a picture with no image", () => {
    const icon = mkImageAsset({
      name: "icon",
      type: ImageAssetType.Icon,
      dataUri: `${SITE_ASSETS}a.png`,
    });
    const empty = mkImageAsset({ name: "image", type: ImageAssetType.Picture });
    expect(getDescribableImageUrl(icon)).toBeUndefined();
    expect(getDescribableImageUrl(empty)).toBeUndefined();
  });
});
