import {
  loadSiteAssetUrl,
  loadUploadedImage,
  uploadDataUriToS3,
  uploadFileToS3,
} from "@/wab/server/cdn/images";
import { md5 } from "@/wab/server/util/hash";
import { BadRequestError, NotFoundError } from "@/wab/shared/ApiErrors/errors";
import { UploadedFile } from "express-fileupload";
import sharp from "sharp";
import { Readable } from "stream";

const SITE_ASSETS_BASE_URL = "https://site-assets.example.com/";
// The module reads the env when it is imported.
vi.hoisted(() => {
  process.env.SITE_ASSETS_BASE_URL = "https://site-assets.example.com/";
  process.env.SITE_ASSETS_BUCKET = "site-assets";
});

const mockUploadDone = vi.fn();
const mockS3Send = vi.fn();
vi.mock("@aws-sdk/lib-storage", () => ({
  Upload: vi.fn().mockImplementation(function () {
    return { done: mockUploadDone };
  }),
}));
vi.mock("@/wab/server/util/s3-util", () => ({
  makeS3Client: () => ({ send: mockS3Send }),
}));

async function makeJpeg() {
  return sharp({
    create: {
      width: 64,
      height: 64,
      channels: 3,
      background: { r: 255, g: 0, b: 0 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe("uploadFileToS3", () => {
  beforeEach(() => {
    mockUploadDone.mockReset();
    mockUploadDone.mockResolvedValue({ Location: "https://s3/x.jpg" });
  });

  it("compresses JPEG data URIs and hashes the stored bytes", async () => {
    const input = await makeJpeg();
    const expected = await sharp(input)
      .jpeg({ quality: 80, progressive: true, mozjpeg: true })
      .toBuffer();
    const result = await uploadDataUriToS3(
      `data:image/jpeg;base64,${input.toString("base64")}`,
    );
    expect(result._unsafeUnwrap()).toBe(
      `${SITE_ASSETS_BASE_URL}${md5(expected)}.jpg`,
    );
    expect(mockUploadDone).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "a truncated jpeg",
      async () => {
        const jpeg = await makeJpeg();
        return jpeg.subarray(0, jpeg.length / 2);
      },
    ],
    ["an unsupported file type", async () => Buffer.from("not an image")],
  ] as const)(
    "rejects %s as a bad request without uploading",
    async (_, makeBuffer) => {
      const result = await uploadFileToS3(await makeBuffer());
      expect(result._unsafeUnwrapErr()).toBeInstanceOf(BadRequestError);
      expect(mockUploadDone).not.toHaveBeenCalled();
    },
  );
});

describe("loadSiteAssetUrl", () => {
  const opts = { maxBytes: 1024 * 1024 };

  beforeEach(() => {
    mockS3Send.mockReset();
  });

  it("reads the image stored under the URL's file name", async () => {
    const jpeg = await makeJpeg();
    mockS3Send.mockResolvedValue({
      ContentLength: jpeg.length,
      Body: { transformToByteArray: async () => jpeg },
    });

    const result = await loadSiteAssetUrl(
      `${SITE_ASSETS_BASE_URL}abc.jpg`,
      opts,
    );

    expect(result._unsafeUnwrap()).toEqual({
      buffer: jpeg,
      type: "image/jpeg",
    });
    expect(mockS3Send.mock.calls[0][0].input).toEqual({
      Bucket: "site-assets",
      Key: "abc.jpg",
    });
  });

  it("rejects a URL outside site assets without asking S3", async () => {
    const result = await loadSiteAssetUrl("https://example.com/abc.jpg", opts);
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(BadRequestError);
    expect(mockS3Send).not.toHaveBeenCalled();
  });

  it("rejects an image over maxBytes without downloading it", async () => {
    const body = Object.assign(Readable.from([]), {
      transformToByteArray: vi.fn(),
    });
    mockS3Send.mockResolvedValue({
      ContentLength: opts.maxBytes + 1,
      Body: body,
    });

    const result = await loadSiteAssetUrl(
      `${SITE_ASSETS_BASE_URL}big.jpg`,
      opts,
    );

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(BadRequestError);
    expect(body.transformToByteArray).not.toHaveBeenCalled();
    expect(body.destroyed).toBe(true);
  });

  it("reports a missing file as not found", async () => {
    mockS3Send.mockRejectedValue(
      Object.assign(new Error("missing"), { name: "NoSuchKey" }),
    );
    const result = await loadSiteAssetUrl(
      `${SITE_ASSETS_BASE_URL}gone.jpg`,
      opts,
    );
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError);
  });
});

describe("loadUploadedImage", () => {
  function makeUpload(fields: Partial<UploadedFile>) {
    return { truncated: false, ...fields } as UploadedFile;
  }

  it("reads the type from the bytes, not from the upload's label", async () => {
    const jpeg = await makeJpeg();
    const result = await loadUploadedImage(
      makeUpload({ data: jpeg, mimetype: "image/png" }),
    );
    expect(result._unsafeUnwrap()).toEqual({
      buffer: jpeg,
      type: "image/jpeg",
    });
  });

  it("rejects an upload that was cut short at the size limit", async () => {
    const result = await loadUploadedImage(
      makeUpload({ data: await makeJpeg(), truncated: true }),
    );
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(BadRequestError);
  });

  it("rejects a file that is not an image", async () => {
    const result = await loadUploadedImage(
      makeUpload({ data: Buffer.from("not an image"), mimetype: "image/png" }),
    );
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(BadRequestError);
  });
});
