import {
  startTestServer,
  TestServer,
} from "@/wab/server/__testonly__/test-server";
import {
  AssetDeps,
  MAX_ASSET_BYTES,
  addAssetRoutes,
} from "@/wab/server/assets/handler";
import { AssetStorage } from "@/wab/server/assets/storage";
import {
  AssetTransformer,
  makeAssetTransformer,
} from "@/wab/server/assets/transform";
import { logger } from "@/wab/server/observability";
import express from "express";
import { PassThrough, Readable } from "stream";

const assetId = "a".repeat(64) + ".png";
const url = `/i/${assetId}?o=proj_consumer`;
const body = Buffer.from("png bytes");

const grantState = vi.fn<AssetDeps["grantState"]>();
const readAsset = vi.fn<AssetStorage>();
const transform = vi.fn<AssetTransformer>();

const deps: AssetDeps = { grantState, readAsset, transform };
let server: TestServer;
let optimizer: TestServer;
let optimizerStatus: number | "stall";

beforeAll(async () => {
  optimizer = await startTestServer("127.0.0.1", (req, res) => {
    if (optimizerStatus === "stall") {
      return;
    }
    res.writeHead(optimizerStatus, { "Content-Type": "image/webp" });
    res.end(req.url);
  });
  const app = express();
  addAssetRoutes(app, deps);
  server = await startTestServer("127.0.0.1", app);
  return async () => {
    await server.dispose();
    await optimizer.dispose();
  };
});

const request = (path = url, init?: RequestInit) =>
  fetch(server.url + path, init);

beforeEach(() => {
  deps.deadlineMs = undefined;
  vi.spyOn(logger, "error").mockImplementation(() => undefined);
  grantState.mockReset().mockResolvedValue("granted");
  readAsset.mockReset().mockImplementation(async () => ({
    body: Readable.from(body),
    size: body.length,
    contentType: "image/png",
    etag: '"raw-etag"',
    lastModified: new Date("2026-01-01"),
  }));
  optimizerStatus = 200;
  transform.mockReset().mockImplementation(makeAssetTransformer(optimizer.url));
});

afterEach(() => vi.restoreAllMocks());

describe("asset service", () => {
  it("streams the original bytes with the owner tag for one day", async () => {
    const res = await request();
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(body);
    expect(grantState).toHaveBeenCalledWith({ projectId: "consumer" }, assetId);
    expect(res.headers.get("cache-tag")).toBe("asset-owner-p-consumer");
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=86400, s-maxage=86400",
    );
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("etag")).toBe('"raw-etag"');
    expect(res.headers.get("content-security-policy")).toBeNull();
  });

  it("tags CMS assets separately from projects with the same id", async () => {
    const res = await request(url.replace("proj_", "cmsdb_"));
    expect(grantState).toHaveBeenCalledWith(
      { cmsDatabaseId: "consumer" },
      assetId,
    );
    expect(res.headers.get("cache-tag")).toBe("asset-owner-cms-consumer");
  });

  it("answers OPTIONS without looking up the asset", async () => {
    const res = await request(url, { method: "OPTIONS" });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods")).toBe(
      "GET, HEAD, OPTIONS",
    );
    expect(grantState).not.toHaveBeenCalled();
  });

  it("rejects POST before looking up the asset", async () => {
    expect((await request(url, { method: "POST" })).status).toBe(404);
    expect(grantState).not.toHaveBeenCalled();
  });

  it("sends a transform request to img-optimizer", async () => {
    const res = await request(url + "&w=32&q=81&f=webp");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(
      `/internal/transform/${assetId}?w=32&q=81&f=webp`,
    );
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("etag")).toBeNull();
    expect((await readAsset.mock.results[0].value).body.destroyed).toBe(true);
  });

  it("serves SVG and non-image files raw, with SVG and HTML sandboxed", async () => {
    for (const [type, csp] of [
      ["image/svg+xml", "sandbox"],
      ["text/html; charset=utf-8", "sandbox"],
      ["application/pdf", null],
    ] as const) {
      readAsset.mockResolvedValueOnce({
        body: Readable.from(body),
        size: body.length,
        contentType: type,
      });
      const res = await request(url + "&w=32");
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer())).toEqual(body);
      expect(res.headers.get("content-security-policy")).toBe(csp);
    }
    expect(transform).not.toHaveBeenCalled();
  });

  it("rejects forged and malformed requests", async () => {
    for (const path of [
      url.replace(assetId, "b".repeat(32) + ".png"),
      url.replace(assetId, "%zz"),
      url.replace(".png", "%2Epng"),
      url.replace(".png", ".png/"),
      url.replace("i/", "I/"),
      url.replace("proj_", "unknown_"),
      url.replace("consumer", ""),
      url.replace("consumer", "a".repeat(129)),
      `${url}&x=1`,
      `${url}&o=proj_other`,
      `${url}&w=0`,
      `${url}&w=1&w=2`,
      `${url}&w[]=1`,
      `${url}&${"&".repeat(1000)}o=proj_other`,
    ]) {
      const res = await request(path);
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toBe("");
    }
    expect(grantState).not.toHaveBeenCalled();
  });

  it("caches blocked owners without reading the object", async () => {
    grantState.mockResolvedValueOnce("blocked");
    const blocked = await request(url + "&w=32");
    expect(blocked.status).toBe(403);
    expect(blocked.headers.get("cache-control")).toBe(
      "public, max-age=300, s-maxage=300",
    );
    expect(blocked.headers.get("cache-tag")).toBe("asset-owner-p-consumer");
    expect(readAsset).not.toHaveBeenCalled();
    expect(transform).not.toHaveBeenCalled();
  });

  it("checks the grant before reading storage", async () => {
    grantState.mockResolvedValueOnce("missing");
    expect((await request()).status).toBe(404);
    const error = new Error("db down");
    grantState.mockRejectedValueOnce(error);
    expect((await request()).status).toBe(503);
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), { error });
    expect(readAsset).not.toHaveBeenCalled();
  });

  it.each([
    [404, 404],
    [502, 503],
  ])("maps optimizer %i to %i", async (upstream, status) => {
    optimizerStatus = upstream;
    const res = await request(url + "&w=32");
    expect(res.status).toBe(status);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(logger.error).toHaveBeenCalledTimes(status === 503 ? 1 : 0);
  });

  it("rejects oversized objects without streaming them", async () => {
    readAsset.mockResolvedValueOnce({
      body: Readable.from(body),
      size: MAX_ASSET_BYTES + 1,
      contentType: "image/png",
    });
    expect((await request()).status).toBe(413);
    expect((await readAsset.mock.results[0].value).body.destroyed).toBe(true);
  });

  it.each([
    ["NoSuchKey", 404],
    ["NoSuchBucket", 503],
  ] as const)(
    "omits asset headers when the storage read fails with %s",
    async (name, status) => {
      readAsset.mockRejectedValueOnce(
        Object.assign(new Error(), {
          name,
          $metadata: { httpStatusCode: 404 },
        }),
      );
      const res = await request();
      expect(res.status).toBe(status);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("cache-tag")).toBeNull();
      expect(res.headers.get("etag")).toBeNull();
      expect(logger.error).toHaveBeenCalledTimes(status === 503 ? 1 : 0);
      expect(await res.text()).toBe("");
    },
  );

  it.each(["timeout", "upstream error", "disconnect"])(
    "stops a partially streamed response on %s",
    async (reason) => {
      const stream = new PassThrough();
      readAsset.mockResolvedValueOnce({
        body: stream,
        size: body.length,
        contentType: "image/png",
      });
      if (reason === "timeout") {
        deps.deadlineMs = 150;
      }
      stream.write(body.subarray(0, 1));
      const response = await request();
      expect(response.status).toBe(200);
      const reader = response.body!.getReader();
      expect((await reader.read()).value).toEqual(
        new Uint8Array(body.subarray(0, 1)),
      );
      if (reason === "disconnect") {
        await reader.cancel();
      } else {
        if (reason === "upstream error") {
          stream.destroy(new Error("read failed"));
        }
        await expect(reader.read()).rejects.toThrow();
      }
      await vi.waitFor(() => expect(stream.destroyed).toBe(true));
      expect(logger.error).toHaveBeenCalledTimes(
        reason === "disconnect" ? 0 : 1,
      );
    },
  );

  it("aborts a slow transform at the request deadline", async () => {
    deps.deadlineMs = 50;
    optimizerStatus = "stall";
    const response = await request(url + "&w=32");
    expect(response.status).toBe(503);
    expect(logger.error).toHaveBeenCalledOnce();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(transform.mock.calls[0][2].aborted).toBe(true);
  });
});
