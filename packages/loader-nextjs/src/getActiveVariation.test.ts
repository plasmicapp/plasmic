import { SPLIT_0, SPLIT_1 } from "./__testonly__/data";
import { NextJsPlasmicComponentLoader } from "./index";
import { initPlasmicLoader } from "./react-server";
import { LoaderBundleOutput } from "@plasmicapp/loader-core";
import { InternalPlasmicComponentLoader } from "@plasmicapp/loader-react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const EMPTY_BUNDLE: LoaderBundleOutput = {
  modules: {
    browser: [],
    server: [],
  },
  components: [],
  globalGroups: [],
  projects: [],
  activeSplits: [],
  bundleKey: null,
  deferChunksByDefault: false,
  disableRootLoadingBoundaryByDefault: false,
  filteredIds: {},
};

type GetActiveVariationParams = Parameters<
  NextJsPlasmicComponentLoader["getActiveVariation"]
>[0];

function createMockedLoader() {
  const internalLoader = new InternalPlasmicComponentLoader({
    projects: [],
  });

  const mockFetchAllData = vi.fn().mockReturnValue({
    ...EMPTY_BUNDLE,
    activeSplits: [SPLIT_0, SPLIT_1],
  });

  (internalLoader as any).fetcher = {
    fetchAllData: mockFetchAllData,
  };

  const loader = new NextJsPlasmicComponentLoader(internalLoader);

  return loader;
}

describe("SSR getActiveVariation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should use random values for A/B testing", async () => {
    const loader = createMockedLoader();

    const req = {
      headers: {},
      cookies: {},
    } as GetActiveVariationParams["req"];

    const getHeader = vi.fn();
    const setHeader = vi.fn();
    const res = {
      getHeader,
      setHeader,
    } as any;

    const spyMathRandom = vi
      .spyOn(Math, "random")
      .mockReturnValueOnce(0.3) // slice-0
      .mockReturnValueOnce(0.7) // slice-1
      .mockReturnValueOnce(0.85); // slice-2

    expect(
      await loader.getActiveVariation({
        req,
        res,
        traits: {
          age: 30,
        },
      }),
    ).toMatchObject({
      "exp.split-0": "slice-0",
      "seg.split-1": "slice-1",
    });

    expect(
      await loader.getActiveVariation({
        req,
        res,
        traits: {
          age: 50,
        },
      }),
    ).toMatchObject({
      "exp.split-0": "slice-1",
      "seg.split-1": "slice-2",
    });

    expect(
      await loader.getActiveVariation({
        req,
        res,
        traits: {
          age: 20,
        },
      }),
    ).toMatchObject({
      "exp.split-0": "slice-2",
      "seg.split-1": "slice-0",
    });

    expect(getHeader).toHaveBeenNthCalledWith(1, "Set-Cookie");
    expect(getHeader).toHaveBeenNthCalledWith(2, "Set-Cookie");
    expect(getHeader).toHaveBeenNthCalledWith(3, "Set-Cookie");

    expect(setHeader).toHaveBeenNthCalledWith(1, "Set-Cookie", [
      "plasmic:exp.split-0=slice-0",
    ]);
    expect(setHeader).toHaveBeenNthCalledWith(2, "Set-Cookie", [
      "plasmic:exp.split-0=slice-1",
    ]);
    expect(setHeader).toHaveBeenNthCalledWith(3, "Set-Cookie", [
      "plasmic:exp.split-0=slice-2",
    ]);

    expect(spyMathRandom).toHaveBeenCalledTimes(3);
  });

  it("should use known values and cookis for A/B testing", async () => {
    const loader = createMockedLoader();

    const spyMathRandom = vi.spyOn(Math, "random").mockReturnValue(1); // slice-2

    expect(
      await loader.getActiveVariation({
        traits: {},
        known: {
          "exp.split-0": "slice-0",
        },
      }),
    ).toMatchObject({
      "exp.split-0": "slice-0",
    });

    expect(
      await loader.getActiveVariation({
        traits: {},
        known: {
          "exp.split-0": "slice-1",
        },
      }),
    ).toMatchObject({
      "exp.split-0": "slice-1",
    });

    expect(
      await loader.getActiveVariation({
        req: {
          headers: {},
          cookies: {
            "plasmic:exp.split-0": "slice-0",
          },
        } as any,
        traits: {},
      }),
    ).toMatchObject({
      "exp.split-0": "slice-0",
    });

    expect(
      await loader.getActiveVariation({
        req: {
          headers: {},
          cookies: {
            "plasmic:exp.split-0": "slice-1",
          },
        } as any,
        traits: {},
      }),
    ).toMatchObject({
      "exp.split-0": "slice-1",
    });

    expect(spyMathRandom).not.toHaveBeenCalled();
  });
});

describe("RSC getActiveVariation", () => {
  const req = {
    url: "/sale",
    headers: { host: "example.org" },
    cookies: { "plasmic:exp.split-0": "slice-1" },
  } as GetActiveVariationParams["req"];

  function createLoader() {
    vi.stubEnv("NODE_ENV", "production");
    const loader = initPlasmicLoader({ projects: [] });
    vi.spyOn(loader["__internal"]["fetcher"], "fetchAllData").mockResolvedValue(
      {
        ...EMPTY_BUNDLE,
        activeSplits: [
          SPLIT_0,
          {
            ...SPLIT_1,
            type: "segment",
            slices: [
              { id: "default", cond: {}, contents: [] },
              {
                id: "sale",
                cond: {
                  "===": [{ var: "pageUrl" }, "https://example.org/sale"],
                },
                contents: [],
              },
            ],
          },
        ],
      },
    );
    return loader;
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("uses request cookies and URL unless explicitly overridden", async () => {
    const loader = createLoader();
    expect(await loader.getActiveVariation({ req, traits: {} })).toEqual({
      "exp.split-0": "slice-1",
      "seg.split-1": "sale",
    });
    expect(
      await loader.getActiveVariation({
        req,
        known: { "exp.split-0": "slice-2" },
        traits: { pageUrl: "https://example.org/" },
      }),
    ).toEqual({ "exp.split-0": "slice-2", "seg.split-1": "default" });
  });

  it("appends the unseeded assignment to existing response cookies", async () => {
    const loader = createLoader();
    const setHeader = vi.fn();
    const res = {
      getHeader: () => ["session=abc"],
      setHeader,
    } as unknown as GetActiveVariationParams["res"];

    await loader.getActiveVariation({ res, traits: {} });
    expect(setHeader).toHaveBeenCalledWith("Set-Cookie", [
      "session=abc",
      "plasmic:exp.split-0=slice-0",
    ]);
  });
});
