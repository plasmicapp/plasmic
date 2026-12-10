/** @vitest-environment node */
import { LOADER_CACHE_BUST } from "@/wab/server/loader/gen-code-bundle";
import {
  buildLatestLoaderReprV3,
  buildVersionedLoaderReprV2,
  buildVersionedLoaderReprV3,
  checkEtagSkippable,
} from "@/wab/server/routes/loader";
import { superDbMgr, userDbMgr } from "@/wab/server/routes/util";

describe("checkEtagSkippable", () => {
  it("keeps preview cache headers for uptime checks without returning 304", () => {
    const req = {
      devflags: {
        disableETagCaching: false,
      },
      headers: {
        "x-plasmic-uptime-check": "1",
        "if-none-match": 'W/"preview-etag"',
      },
    } as any;
    const res = {
      setHeader: vi.fn(),
      status: vi.fn().mockReturnThis(),
      send: vi.fn(),
    } as any;

    expect(checkEtagSkippable(req, res, 'W/"preview-etag"')).toBe(false);
    expect(res.setHeader).toHaveBeenCalledWith("ETag", 'W/"preview-etag"');
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "max-age=5");
    expect(res.status).not.toHaveBeenCalled();
    expect(res.send).not.toHaveBeenCalled();
  });
});

vi.mock("@/wab/server/routes/util", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/wab/server/routes/util")>()),
  userDbMgr: vi.fn(),
  superDbMgr: vi.fn(),
}));

function loaderRequest(projectIdSpec = "project@1.2.3") {
  const mgr = {
    projectIdsAndTokens: [{ projectId: "project", projectApiToken: "token" }],
    checkProjectPerms: vi.fn(),
    getProjectById: vi
      .fn()
      .mockResolvedValue({ id: "project", name: "Project" }),
    listBranchesForProject: vi.fn().mockResolvedValue([]),
    getLatestProjectRevNumber: vi.fn().mockResolvedValue(42),
    tryGetPkgVersionByProjectVersionOrTag: vi
      .fn()
      .mockResolvedValue({ site: { components: [] }, pkgVersion: {} }),
  };
  vi.mocked(userDbMgr).mockReturnValue(mgr as any);
  vi.mocked(superDbMgr).mockReturnValue(mgr as any);
  const req = {
    params: { projectId: projectIdSpec },
    headers: {},
    devflags: {},
    analytics: { track: vi.fn() },
    promLabels: {},
  } as any;
  const res = {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    send: vi.fn(),
    vary: vi.fn(),
    type: vi.fn().mockReturnThis(),
  } as any;
  return { mgr, req, res };
}

it("quotes preview ETags and returns 304 without loading a matching bundle", async () => {
  const { mgr, req, res } = loaderRequest("project");
  const etag = `W/"${LOADER_CACHE_BUST}-project@42"`;
  req.headers["if-none-match"] = etag;
  await buildLatestLoaderReprV3(req, res);
  expect(res.setHeader).toHaveBeenCalledWith("ETag", etag);
  expect(res.status).toHaveBeenCalledWith(304);
  expect(mgr.tryGetPkgVersionByProjectVersionOrTag).not.toHaveBeenCalled();
});

it("caches exact versioned repr responses", async () => {
  const { req, res, mgr } = loaderRequest();
  await buildVersionedLoaderReprV2(req, res);
  expect(res.setHeader).toHaveBeenCalledWith(
    "Cache-Control",
    "max-age=3600, s-maxage=31536000",
  );
  expect(mgr.tryGetPkgVersionByProjectVersionOrTag).toHaveBeenCalledWith(
    expect.anything(),
    "project",
    "1.2.3",
  );
  expect(res.vary).toHaveBeenCalledWith("x-plasmic-api-project-tokens");
  expect(res.send).toHaveBeenCalledWith(
    JSON.stringify({ site: { components: {} } }),
  );
});

it.each([buildVersionedLoaderReprV2, buildVersionedLoaderReprV3])(
  "rejects tags without setting immutable cache headers",
  async (handler) => {
    const { req, res } = loaderRequest("project@stable");
    await expect(handler(req, res)).rejects.toThrow(
      "does not have specified version",
    );
    expect(res.setHeader).not.toHaveBeenCalled();
  },
);

it("leaves failed version lookups uncached", async () => {
  const { req, res, mgr } = loaderRequest();
  mgr.tryGetPkgVersionByProjectVersionOrTag.mockRejectedValue(
    new Error("missing"),
  );
  await expect(buildVersionedLoaderReprV3(req, res)).rejects.toThrow("missing");
  expect(res.setHeader).not.toHaveBeenCalled();
});

it("keeps session responses private", async () => {
  const { req, res } = loaderRequest();
  req.user = {};
  await buildVersionedLoaderReprV2(req, res);
  expect(res.setHeader).toHaveBeenCalledWith(
    "Cache-Control",
    "private, no-store",
  );
});
