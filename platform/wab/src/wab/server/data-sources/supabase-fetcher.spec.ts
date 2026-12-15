import {
  setupSsrfTestServers,
  SsrfTestServers,
  startTestServer,
} from "@/wab/server/__testonly__/test-server";
import { makeSupabaseFetcher } from "@/wab/server/data-sources/supabase-fetcher";
import { DataSourceError } from "@/wab/shared/data-sources-meta/data-sources";
import { SupabaseDataSource } from "@/wab/shared/data-sources-meta/supabase-meta";

function mkFetcher(url: string) {
  return makeSupabaseFetcher({
    source: "supabase",
    credentials: { apiKey: "key" },
    settings: { url },
  } as SupabaseDataSource);
}

const BYTES = Buffer.from([0xff, 0x00, 0xfe, 0x80]);

const uploadOpts = {
  bucket: "b",
  path: "p",
  content: BYTES.toString("base64"),
  contentType: "application/octet-stream",
};

describe("makeSupabaseFetcher", () => {
  let ssrf: SsrfTestServers | undefined;

  beforeEach(async () => {
    ssrf = await setupSsrfTestServers();
  });

  afterEach(async () => {
    await ssrf?.dispose();
  });

  it("sends the upload bytes and auth headers to an external IP", async () => {
    let body: Buffer | undefined;
    let headers: Record<string, unknown> = {};
    const server = await startTestServer("127.0.0.1", (req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        body = Buffer.concat(chunks);
        headers = req.headers;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ Key: "b/p" }));
      });
    });
    try {
      await mkFetcher(server.url).uploadFile(uploadOpts);
    } finally {
      await server.dispose();
    }
    expect(body).toEqual(BYTES);
    expect(headers).toMatchObject({
      authorization: "Bearer key",
      apikey: "key",
    });
  });

  it("surfaces an HTTP error from an external IP", async () => {
    const server = await startTestServer("127.0.0.1", (_req, res) => {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ statusCode: "403", message: "denied" }));
    });
    const err = await mkFetcher(server.url)
      .uploadFile(uploadOpts)
      .catch((e) => e)
      .finally(() => server.dispose());
    expect(err).toBeInstanceOf(DataSourceError);
    expect(err).toMatchObject({ message: "denied", statusCode: "403" });
  });

  it("does not fetch an internal IP", async () => {
    await expect(
      mkFetcher(ssrf!.internalServer.url).uploadFile(uploadOpts),
    ).rejects.toThrow(DataSourceError);
    expect(ssrf!.internalServer.requestCount()).toBe(0);
  });

  it("does not fetch an internal IP via external redirect", async () => {
    await expect(
      mkFetcher(ssrf!.externalBadServer.url).uploadFile(uploadOpts),
    ).rejects.toThrow(DataSourceError);
    expect(ssrf!.externalBadServer.requestCount()).toBe(1);
    expect(ssrf!.internalServer.requestCount()).toBe(0);
  });
});
