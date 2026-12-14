import { getLoaderChunk } from "@/wab/server/routes/loader";
import { BadRequestError } from "@/wab/shared/ApiErrors/errors";
import type { Request, Response } from "express-serve-static-core";
import { mock, mockDeep } from "vitest-mock-extended";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/wab/server/util/s3-util", () => ({
  makeS3Client: () => ({ send }),
}));

describe("getLoaderChunk", () => {
  const key =
    "bundle/cb=19/loaderVersion=10/ps=p1@1.0.0,p2@2.0.0/platform=nextjs/browserOnly=false/opts=" +
    "a".repeat(64);
  const fileName = "chunk.js";
  const request = (bundleKey: string) =>
    mockDeep<Request>({ query: { bundleKey, fileName } });

  beforeEach(() => send.mockReset());

  it.each([
    "",
    "bundle/cb=23/ps=p@1.0.0",
    key.replace("/loader", "/mode=development/loader"),
  ])("rejects %j before reading storage", async (bundleKey) => {
    await expect(
      getLoaderChunk(request(bundleKey), mock<Response>()),
    ).rejects.toThrow(
      new BadRequestError("Invalid `bundleKey` param: " + bundleKey),
    );
    expect(send).not.toHaveBeenCalled();
  });

  it("serves a published chunk from an earlier cache version", async () => {
    const modules = [{ type: "code", fileName, code: "published code" }];
    send.mockResolvedValue({
      Body: { transformToString: async () => JSON.stringify({ modules }) },
    });
    const res = mock<Response>();
    await getLoaderChunk(request(key), res);
    expect(send.mock.calls[0][0].input.Key).toBe(key);
    expect(res.send).toHaveBeenCalledWith(
      expect.stringContaining("published code"),
    );
  });
});
