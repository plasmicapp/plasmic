/** @vitest-environment node */

import { _testonly, uploadImage } from "@/wab/server/routes/image";
import { md5 } from "@/wab/server/util/hash";
import { BadRequestError } from "@/wab/shared/ApiErrors/errors";
import { Upload } from "@aws-sdk/lib-storage";
import { Request, Response } from "express-serve-static-core";
import sharp from "sharp";

const { downscaleImage } = _testonly;

function makeImage(width: number, height: number, background = "#888888") {
  return sharp({
    create: { width, height, channels: 3, background },
  })
    .png()
    .toBuffer();
}

async function makeAnimatedGif(width: number, height: number) {
  // Frames must differ, or the GIF encoder merges them into one.
  const frames = [
    await makeImage(width, height, "#ff0000"),
    await makeImage(width, height, "#0000ff"),
  ];
  return sharp(frames, { join: { animated: true } })
    .gif()
    .toBuffer();
}

// The dimensions of the encoded image, using the frame height of animations.
async function readDims(fileBuffer: Buffer) {
  const metadata = await sharp(fileBuffer, { pages: -1 }).metadata();
  return {
    width: metadata.width,
    height: metadata.pageHeight ?? metadata.height,
  };
}

describe("downscaleImage", () => {
  it("downscales a large image", async () => {
    const { fileBuffer, dims } = await downscaleImage(
      await makeImage(5000, 4000),
    );
    expect(dims).toEqual({ width: 4096, height: 3277 });
    expect(await readDims(fileBuffer)).toEqual(dims);
  });

  it("does not downscale an image within limits", async () => {
    const { fileBuffer, dims } = await downscaleImage(
      await makeImage(4096, 4096),
    );
    expect(dims).toEqual({ width: 4096, height: 4096 });
    expect(await readDims(fileBuffer)).toEqual(dims);
  });

  it("downscales a large animation", async () => {
    const { fileBuffer, dims } = await downscaleImage(
      await makeAnimatedGif(5000, 4000),
    );
    expect(dims).toEqual({ width: 4096, height: 3277 });
    expect(await readDims(fileBuffer)).toEqual(dims);
  });

  it("does not downscale an animation within limits", async () => {
    const { fileBuffer, dims } = await downscaleImage(
      await makeAnimatedGif(4096, 4096),
    );
    expect(dims).toEqual({ width: 4096, height: 4096 });
    expect(await readDims(fileBuffer)).toEqual(dims);
  });
});

vi.mock("@aws-sdk/lib-storage", () => ({
  Upload: vi.fn().mockImplementation(function () {
    return { done: async () => ({ Location: "https://s3/image.jpg" }) };
  }),
}));
vi.mock("@/wab/server/util/s3-util", () => ({ makeS3Client: vi.fn() }));

async function upload(data: Buffer) {
  const req = { files: { file: { data } } } as unknown as Request;
  const json = vi.fn();
  const res = { status: () => ({ json }) } as unknown as Response;
  await uploadImage(req, res);
  return json.mock.calls[0][0];
}

describe("uploadImage", () => {
  it.each([
    [320, 160, 320, 160],
    [128, 5120, 102, 4096],
  ])(
    "encodes a %i × %i JPEG once",
    async (width, height, outWidth, outHeight) => {
      const pixels = Buffer.alloc(width * height * 3);
      for (let i = 0; i < pixels.length; i++) {
        pixels[i] = i * 17;
      }
      const input = await sharp(pixels, { raw: { width, height, channels: 3 } })
        .jpeg({ quality: 95 })
        .toBuffer();
      const expected = await sharp(input)
        .resize(4096, 4096, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 80, progressive: true, mozjpeg: true })
        .toBuffer();

      expect(await upload(input)).toMatchObject({
        width: outWidth,
        height: outHeight,
        mimeType: "image/jpeg",
      });
      const params = vi.mocked(Upload).mock.lastCall?.[0].params;
      expect(params?.Key).toBe(`${md5(expected)}.jpg`);
      expect(params?.Body).toEqual(expected);
    },
  );

  it("does not enlarge a JPEG at the 4 MiB threshold", async () => {
    const input = Buffer.alloc(4 * 1024 * 1024);
    (
      await sharp(await makeImage(64, 32))
        .jpeg()
        .toBuffer()
    ).copy(input);
    expect(await upload(input)).toMatchObject({ width: 64, height: 32 });
  });

  it("uploads SVG bytes unchanged", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(await upload(svg)).toMatchObject({ mimeType: "image/svg+xml" });
    expect(vi.mocked(Upload).mock.lastCall?.[0].params.Body).toEqual(svg);
  });

  it("rejects a corrupt JPEG even after the fallback", async () => {
    const input = await sharp(await makeImage(64, 32))
      .jpeg()
      .toBuffer();
    await expect(upload(input.subarray(0, 64))).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });

  it("warns and compresses the original JPEG if resizing fails", async () => {
    const input = await sharp(await makeImage(5000, 20))
      .jpeg()
      .toBuffer();
    vi.spyOn(sharp.prototype, "resize").mockImplementationOnce(() => {
      throw new Error("Resize failed");
    });
    expect(await upload(input)).toMatchObject({
      warning: expect.stringContaining("could not be optimized"),
      mimeType: "image/jpeg",
    });
    const body = vi.mocked(Upload).mock.lastCall?.[0].params.Body as Buffer;
    expect(await sharp(body).metadata()).toMatchObject({
      width: 5000,
      isProgressive: true,
    });
  });
});
