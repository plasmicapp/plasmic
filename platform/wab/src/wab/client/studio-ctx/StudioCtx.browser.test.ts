import { mockDeepAuto } from "@/wab/__testonly__/mock";
import { fakeStudioCtx } from "@/wab/client/__testonly__/fake-init-ctx";
import { AlertSpec } from "@/wab/client/components/widgets/plasmic/AlertBanner";
import { createStyleTokensTool } from "@/wab/client/copilot/enterprise/tools/createStyleTokens";
import { deleteStyleTokensTool } from "@/wab/client/copilot/enterprise/tools/deleteStyleTokens";
import { navigateTool } from "@/wab/client/copilot/enterprise/tools/navigate";
import { StudioCtx, aiStudioCtx } from "@/wab/client/studio-ctx/StudioCtx";
import { ViewportCtx } from "@/wab/client/studio-ctx/ViewportCtx";
import { ViewCtx } from "@/wab/client/studio-ctx/view-ctx";
import {
  ApiFeatureTier,
  ApiTeam,
  FeatureTierId,
  ProjectRevWithoutDataResponse,
  TeamId,
  UserId,
} from "@/wab/shared/ApiSchema";
import { getArenaFrames } from "@/wab/shared/Arenas";
import { PkgVersionInfo } from "@/wab/shared/SharedApi";
import { UserError } from "@/wab/shared/UserError";
import { generateSiteFromBundle } from "@/wab/shared/__testonly__/site-tests-utils";
import { Bundle, Bundler } from "@/wab/shared/bundler";
import { isNonNil } from "@/wab/shared/common";
import { AiIdentity } from "@/wab/shared/copilot/copilot-tool-types";
import { ComponentType } from "@/wab/shared/core/components";
import { getDedicatedArena } from "@/wab/shared/core/sites";
import { DEVFLAGS, DevFlagsType } from "@/wab/shared/devflags";
import { ProjectDependency } from "@/wab/shared/model/classes";
import {
  UiConfig,
  isStudioMcpEnabled,
  mergeUiConfigs,
} from "@/wab/shared/ui-config-utils";
import { resetNowInternalState } from "mobx-utils";
import { ok } from "neverthrow";
import { Blob as NodeBlob } from "node:buffer";
import { Temporal } from "temporal-polyfill";

import _bundle from "@/wab/shared/web-exporter/bundles/starter-project-desktop-first.json";

const TEAM_ID = "team123" as TeamId;

it("reuses publish comparisons until the site or published release changes", async () => {
  const { studioCtx, dbCtx, api } = fakeStudioCtx();
  const pkg = mockDeepAuto<PkgVersionInfo>();
  pkg.id = "version-1";
  pkg.version = "1.0.0";
  pkg.pkgId = "pkg";
  pkg.revisionId = "revision-1";
  pkg.branchId = null;
  pkg.model = new Bundler().bundle(
    new ProjectDependency({
      name: "Published",
      pkgId: pkg.pkgId,
      projectId: studioCtx.siteInfo.id,
      version: pkg.version,
      uuid: "dep",
      site: studioCtx.site,
    }),
    pkg.id,
    "test",
  );
  vi.spyOn(studioCtx, "getProjectReleases").mockResolvedValue([pkg]);
  const revision = mockDeepAuto<ProjectRevWithoutDataResponse>();
  revision.rev.revision = 1;
  api.getProjectRevWithoutData.mockResolvedValue(revision);
  dbCtx.revisionNum = 2;
  api.getPkgVersionBlob
    .mockRejectedValueOnce(new Error("Download failed"))
    .mockResolvedValue(
      // Response needs a streaming Blob, which jsdom does not implement.
      new NodeBlob([
        JSON.stringify({ pkg: { model: pkg.model }, depPkgs: [] }),
      ]) as Blob,
    );

  const calculate = () => studioCtx.calculateNextPublishVersion();
  await expect(calculate()).rejects.toThrow("Download failed");
  const [first, concurrent] = await Promise.all([calculate(), calculate()]);
  expect(concurrent).toBe(first);
  expect(await calculate()).toBe(first);
  expect(api.getProjectRevWithoutData).toHaveBeenCalledTimes(2);
  expect(api.getPkgVersionBlob).toHaveBeenCalledTimes(2);

  await studioCtx.changeUnsafe(() =>
    studioCtx.addComponent("New component", {
      type: ComponentType.Plain,
      noSwitchArena: true,
    }),
  );
  const edited = await calculate();
  expect(edited?.releaseType).toBe("minor");
  dbCtx.revisionNum++;
  expect(await calculate()).not.toBe(edited);
  pkg.id = "version-2";
  pkg.version = "2.0.0";
  expect((await calculate())?.version).toBe("2.1.0");
  expect(api.getPkgVersionBlob).toHaveBeenLastCalledWith(
    "pkg",
    "2.0.0",
    undefined,
  );
});

it("confirms the version calculated for the revision it publishes", async () => {
  const { studioCtx, dbCtx, api } = fakeStudioCtx();
  dbCtx.revisionNum = 2;
  const comparison = {
    version: "1.1.0",
    releaseType: "minor" as const,
    changeLog: [],
  };
  vi.spyOn(studioCtx, "calculateNextPublishVersion")
    .mockImplementationOnce(async () => {
      dbCtx.revisionNum++;
      return comparison;
    })
    .mockResolvedValue({ ...comparison, version: "2.0.0" });
  api.publishProject.mockResolvedValue({
    paywall: "pass",
    response: { pkg: mockDeepAuto<PkgVersionInfo>() },
  });
  await studioCtx.publish([], "Test publish");
  expect(api.publishProject).toHaveBeenCalledTimes(1);
  expect(api.publishProject).toHaveBeenCalledWith(
    studioCtx.siteInfo.id,
    3,
    "2.0.0",
    [],
    "Test publish",
    undefined,
    undefined,
  );
});

describe("model change queue failures", () => {
  it("change rejects, rolls back, and continues processing after a thrown error", async () => {
    const { studioCtx } = fakeStudioCtx();
    try {
      const component = await studioCtx.changeUnsafe(() =>
        studioCtx.addComponent("Original", {
          type: ComponentType.Plain,
          noSwitchArena: true,
        }),
      );
      const failure = new Error("change failed");
      const change = () => {
        component.name = "Rolled back";
        throw failure;
      };
      const failed = studioCtx.change(change);
      await expect(failed).rejects.toBe(failure);
      expect(component.name).toBe("Original");

      await expect(
        studioCtx.change(() => {
          component.name = "Recovered";
          return ok("done");
        }),
      ).resolves.toEqual(ok("done"));
      expect(component.name).toBe("Recovered");
      expect(studioCtx.hasPendingModelChanges()).toBe(false);
    } finally {
      studioCtx.dispose();
    }
  }, 5000);

  // pruneInvalidViewCtxs runs in the last fix of fixupForChanges, after earlier
  // fixes (e.g. Component.updatedAt) have already changed the model.
  it.each(["pruneInvalidViewCtxs", "syncAfterChanges"] as const)(
    "rolls back the model when %s throws after the change was recorded",
    async (method) => {
      const { studioCtx } = fakeStudioCtx();
      try {
        const component = await studioCtx.changeUnsafe(() =>
          studioCtx.addComponent("Original", {
            type: ComponentType.Plain,
            noSwitchArena: true,
          }),
        );
        const updatedAt = component.updatedAt;
        // Enable the "Unexpected model change" invariant, like the real studio
        studioCtx.finishedLoading();
        const failure = new Error(`${method} failed`);
        vi.spyOn(studioCtx as any, method).mockImplementation(() => {
          throw failure;
        });

        await expect(
          studioCtx.change(() => {
            component.name = "Rolled back";
            return ok(undefined);
          }),
        ).rejects.toBe(failure);
        expect(component.name).toBe("Original");
        expect(component.updatedAt).toBe(updatedAt);
      } finally {
        studioCtx.dispose();
      }
    },
    5000,
  );
});

function mockTeam(overrides: Partial<ApiTeam>): ApiTeam {
  return {
    id: TEAM_ID,
    featureTierId: null,
    stripeCustomerId: null,
    onTrial: false,
    ...overrides,
  } as ApiTeam;
}

describe("chatCopilotEnabled", () => {
  function setup(team: ApiTeam, chatCopilotFreeDailyCredits = 0) {
    return fakeStudioCtx({
      teams: [team],
      siteInfo: { teamId: TEAM_ID },
      devFlagOverrides: {
        enableChatCopilot: true,
        chatCopilotFreeDailyCredits,
      },
    });
  }

  function logIn(appCtx: ReturnType<typeof setup>["appCtx"]) {
    appCtx.selfInfo = {
      email: "customer@example.com",
    } as NonNullable<typeof appCtx.selfInfo>;
  }

  it("inherits an enterprise tier without a child Stripe customer", () => {
    const { studioCtx } = setup(
      mockTeam({
        parentTeamId: "parent" as TeamId,
        featureTier: { id: "enterprise" as FeatureTierId } as ApiFeatureTier,
      }),
    );
    expect(studioCtx.chatCopilotEnabled()).toBe(true);
  });

  it("allows a logged-in user on any team when free chat is on", () => {
    const { studioCtx, appCtx } = setup(
      mockTeam({ featureTierId: DEVFLAGS.freeTier.id }),
      30,
    );
    logIn(appCtx);
    expect(studioCtx.chatCopilotEnabled()).toBe(true);
  });

  it("allows only paid plans when a limit of 0 turns free chat off", () => {
    const isEnabled = (team: ApiTeam) => {
      const { studioCtx, appCtx } = setup(team);
      logIn(appCtx);
      return studioCtx.chatCopilotEnabled();
    };
    expect(
      isEnabled(mockTeam({ featureTierId: "paid" as FeatureTierId })),
    ).toBe(true);
    expect(
      isEnabled(
        mockTeam({ featureTierId: "paid" as FeatureTierId, onTrial: true }),
      ),
    ).toBe(false);
    expect(isEnabled(mockTeam({ featureTierId: DEVFLAGS.freeTier.id }))).toBe(
      false,
    );
  });

  it("leaves general chat off for anonymous users", () => {
    const { studioCtx } = setup(
      mockTeam({ featureTierId: DEVFLAGS.freeTier.id }),
    );
    expect(studioCtx.chatCopilotEnabled()).toBe(false);
  });

  it("rejects past-due teams after the grace period", () => {
    const pastDue = (blocked: boolean) => {
      const { studioCtx } = setup(
        mockTeam({ featureTierId: "paid" as FeatureTierId }),
      );
      studioCtx.siteInfo.teamSubscription = {
        subscriptionStatus: "past_due",
        billingTeamId: TEAM_ID,
        pastDueLastDay: Temporal.Now.plainDateISO("UTC")
          .add({ days: blocked ? -2 : 1 })
          .toString(),
      };
      return studioCtx.chatCopilotEnabled();
    };
    expect(pastDue(false)).toBe(true);
    expect(pastDue(true)).toBe(false);
  });

  it.each(["viewer", "commenter", "content", "designer", "editor"] as const)(
    "checks project access for %s",
    (accessLevel) => {
      const { studioCtx, appCtx } = setup(
        mockTeam({ featureTierId: "paid" as FeatureTierId }),
      );
      const userId = "customer" as UserId;
      appCtx.selfInfo = {
        id: userId,
        email: "customer@example.com",
      } as NonNullable<typeof appCtx.selfInfo>;
      studioCtx.siteInfo.createdById = "owner" as UserId;
      studioCtx.siteInfo.perms = [
        {
          projectId: studioCtx.siteInfo.id,
          userId,
          accessLevel,
        } as (typeof studioCtx.siteInfo.perms)[number],
      ];
      expect(studioCtx.chatCopilotEnabled()).toBe(
        ["content", "designer", "editor"].includes(accessLevel),
      );
      studioCtx.siteInfo.teamSubscription = {
        billingTeamId: TEAM_ID,
        subscriptionStatus: "free",
        pastDueLastDay: null,
      };
      expect(studioCtx.canEditProject()).toBe(accessLevel === "editor");
    },
  );
});

describe("AI features in UI config", () => {
  function setup(
    uiConfig: UiConfig | null,
    devFlagOverrides: Partial<DevFlagsType> = {},
  ) {
    return fakeStudioCtx({
      teams: [mockTeam({ featureTierId: "paid" as FeatureTierId })],
      siteInfo: { teamId: TEAM_ID, uiConfig },
      devFlagOverrides: {
        enableChatCopilot: true,
        enableQueryMigrationCopilot: true,
        showCopilot: true,
        ...devFlagOverrides,
      },
    }).studioCtx;
  }

  it("enables everything by default", () => {
    for (const uiConfig of [null, {}, { chatCopilot: true }]) {
      const studioCtx = setup(uiConfig);
      expect(studioCtx.chatCopilotEnabled()).toBe(true);
      expect(studioCtx.queryMigrationCopilotEnabled()).toBe(true);
      expect(studioCtx.codeCopilotEnabled()).toBe(true);
    }
  });

  it("chatCopilot disables chat and query migration copilots", () => {
    const studioCtx = setup({ chatCopilot: false });
    expect(studioCtx.chatCopilotEnabled()).toBe(false);
    expect(studioCtx.queryMigrationCopilotEnabled()).toBe(false);
    expect(studioCtx.codeCopilotEnabled()).toBe(true);
  });

  it("codeCopilot disables only the code copilot", () => {
    const studioCtx = setup({ codeCopilot: false });
    expect(studioCtx.chatCopilotEnabled()).toBe(true);
    expect(studioCtx.queryMigrationCopilotEnabled()).toBe(true);
    expect(studioCtx.codeCopilotEnabled()).toBe(false);
  });

  it("devflags disable features even if the UI config enables them", () => {
    const uiConfig = { chatCopilot: true, codeCopilot: true };
    expect(
      setup(uiConfig, { enableChatCopilot: false }).chatCopilotEnabled(),
    ).toBe(false);
    expect(
      setup(uiConfig, {
        enableQueryMigrationCopilot: false,
      }).queryMigrationCopilotEnabled(),
    ).toBe(false);
    expect(setup(uiConfig, { showCopilot: false }).codeCopilotEnabled()).toBe(
      false,
    );
  });

  it("lets later configs override earlier ones", () => {
    const merged = mergeUiConfigs(
      { chatCopilot: false, codeCopilot: false, studioMcp: false },
      { chatCopilot: true },
    );
    expect(merged.chatCopilot).toBe(true);
    expect(merged.codeCopilot).toBe(false);
    expect(merged.studioMcp).toBe(false);
    expect(isStudioMcpEnabled(merged)).toBe(false);
    expect(isStudioMcpEnabled({})).toBe(true);
  });
});

describe("blockChanges", () => {
  beforeEach(() => {
    resetNowInternalState();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T11:59:58Z"));
  });
  afterEach(() => vi.useRealTimers());
  const pastDue = (lastDay: string) =>
    // No teams: project-level collaborators only see the project's team status.
    fakeStudioCtx({
      siteInfo: {
        teamId: TEAM_ID,
        teamSubscription: {
          billingTeamId: TEAM_ID,
          subscriptionStatus: "past_due",
          pastDueLastDay: lastDay,
        },
      },
    }).studioCtx;

  it("locks an open tab at the deadline and clears the warning after payment", () => {
    const studioCtx = pastDue("2026-12-30");
    try {
      studioCtx.alertBannerState.set(AlertSpec.PastDueGrace);
      expect(studioCtx.blockChanges).toBe(false);
      // Clock ticks must not reset locks set by other Studio errors.
      studioCtx.blockChanges = true;
      vi.advanceTimersByTime(1000);
      expect(studioCtx.blockChanges).toBe(true);
      studioCtx.blockChanges = false;
      vi.advanceTimersByTime(2000);
      expect(studioCtx.blockChanges).toBe(true);
      expect(studioCtx.alertBannerState.get()).toBe(AlertSpec.PastDueBlocked);
      studioCtx.dbCtx().setSiteInfo({
        ...studioCtx.siteInfo,
        teamSubscription: {
          billingTeamId: TEAM_ID,
          subscriptionStatus: "paid",
          pastDueLastDay: null,
        },
      });
      expect(studioCtx.blockChanges).toBe(false);
      expect(studioCtx.alertBannerState.get()).toBeNull();
    } finally {
      studioCtx.dispose();
    }
  });

  it.each(["loading", "viewer"])(
    "clears a past-due alert after recovery while %s",
    (state) => {
      const studioCtx = pastDue("2026-12-30");
      try {
        studioCtx.alertBannerState.set(AlertSpec.PastDueGrace);
        if (state === "loading") {
          studioCtx.editMode = false;
        } else {
          studioCtx.siteInfo.createdById = "owner" as UserId;
          studioCtx.siteInfo.perms = [];
          studioCtx.siteInfo.readableByPublic = true;
        }
        studioCtx
          .dbCtx()
          .setSiteInfo({ ...studioCtx.siteInfo, teamSubscription: null });
        expect(studioCtx.alertBannerState.get()).toBeNull();
        expect(AlertSpec.PastDueGrace.message(studioCtx)).toBeUndefined();
        expect(studioCtx.blockChanges).toBe(true);
      } finally {
        studioCtx.dispose();
      }
    },
  );

  it("keeps a stale project locked when payment recovers", () => {
    const studioCtx = pastDue("2026-12-29");
    try {
      studioCtx.isAtTip = false;
      const alert = studioCtx.alertBannerState.get();
      studioCtx.dbCtx().setSiteInfo({
        ...studioCtx.siteInfo,
        teamSubscription: {
          billingTeamId: TEAM_ID,
          subscriptionStatus: "paid",
          pastDueLastDay: null,
        },
      });
      expect(studioCtx.blockChanges).toBe(true);
      expect(studioCtx.alertBannerState.get()).toBe(alert);
    } finally {
      studioCtx.dispose();
    }
  });

  it("keeps the past-due lock when loading toggles edit mode", () => {
    const grace = pastDue("2026-12-30");
    const blocked = pastDue("2026-12-29");
    expect(grace.pastDueAlert()).toBe(AlertSpec.PastDueGrace);
    expect(blocked.pastDueAlert()).toBe(AlertSpec.PastDueBlocked);
    for (const studioCtx of [grace, blocked]) {
      studioCtx.editMode = false;
      expect(studioCtx.blockChanges).toBe(true);
      studioCtx.editMode = true;
    }
    expect(grace.blockChanges).toBe(false);
    expect(blocked.blockChanges).toBe(true);
  });
});

describe("background arenas", () => {
  // Share the site, each test gets its own StudioCtx.
  const site = generateSiteFromBundle(_bundle as [string, Bundle][]);

  function setup() {
    const { studioCtx } = fakeStudioCtx({
      site,
      devFlagOverrides: { noObserve: true },
    });
    const arenas = site.components
      .map((c) => getDedicatedArena(site, c))
      .filter(isNonNil);
    return { studioCtx, arenas };
  }

  it("ensureArenaAliveInBackground marks the arena alive without changing currentArena or focus", () => {
    const { studioCtx, arenas } = setup();
    const arena = arenas[0];
    const prevArena = studioCtx.currentArena;
    const prevFocused = studioCtx.focusedViewCtx();

    studioCtx.ensureArenaAliveInBackground(arena);

    expect(studioCtx.getArenaStatus(arena)).toBe("background");
    expect(studioCtx.currentArena).toBe(prevArena);
    expect(studioCtx.focusedViewCtx()).toBe(prevFocused);
  });

  // A class instance, not an object literal, to avoid mobx converting everything to observable
  class FakeViewCtx {
    isDisposed = false;
    constructor(
      readonly component: unknown,
      private readonly frame?: unknown,
    ) {}
    arenaFrame() {
      return this.frame;
    }
    dispose() {
      this.isDisposed = true;
    }
  }

  it("tryGetLiveViewCtxForComponent finds a live ViewCtx in a non-current arena", () => {
    const { studioCtx } = setup();
    const comp = site.components.find((c) => getDedicatedArena(site, c))!;
    const fakeVc = new FakeViewCtx(comp) as unknown as ViewCtx;
    studioCtx.viewCtxs.push(fakeVc);

    expect(studioCtx.tryGetLiveViewCtxForComponent(comp)).toBe(fakeVc);
  });

  it("withBackgroundViewCtxForComponent runs the callback with a reused live ViewCtx", async () => {
    const { studioCtx } = setup();
    const comp = site.components.find((c) => getDedicatedArena(site, c))!;
    const arena = getDedicatedArena(site, comp)!;
    const fakeVc = new FakeViewCtx(
      comp,
      getArenaFrames(arena)[0],
    ) as unknown as ViewCtx;
    studioCtx.viewCtxs.push(fakeVc);

    const received = await studioCtx.withBackgroundViewCtxForComponent(
      comp,
      async (vc) => vc,
    );
    expect(received).toBe(fakeVc);
  });

  it("garbage collects background arenas before user-visited ones", () => {
    const { studioCtx, arenas } = setup();
    const [userArena, bgArena] = arenas;
    expect(userArena).not.toBe(bgArena);

    // user visited userArena at some point. The background arena was touched
    // just now, but still needs to be evicted first.
    (studioCtx as any).arenaViewStates.set(userArena, {
      isAlive: true,
      lastAccess: 1,
      lastViewSnapshot: undefined,
    });
    studioCtx.ensureArenaAliveInBackground(bgArena);

    const savedLiveArenas = DEVFLAGS.liveArenas;
    try {
      DEVFLAGS.liveArenas = 1;
      (studioCtx as any).maybeGarbageCollectArenas();
    } finally {
      DEVFLAGS.liveArenas = savedLiveArenas;
    }

    expect(studioCtx.getArenaStatus(bgArena)).toBe("dead");
    expect(studioCtx.getArenaStatus(userArena)).toBe("cached");
  });

  it("withBackgroundViewCtxForComponent keeps the arena alive until the callback resolves", async () => {
    const { studioCtx, arenas } = setup();
    const [userArena, bgArena] = arenas;
    const bgComp = site.components.find(
      (c) => getDedicatedArena(site, c) === bgArena,
    )!;
    const fakeVc = new FakeViewCtx(
      bgComp,
      getArenaFrames(bgArena)[0],
    ) as unknown as ViewCtx;
    studioCtx.viewCtxs.push(fakeVc);

    (studioCtx as any).arenaViewStates.set(userArena, {
      isAlive: true,
      lastAccess: 1,
      lastViewSnapshot: undefined,
    });
    studioCtx.ensureArenaAliveInBackground(bgArena);

    const savedLiveArenas = DEVFLAGS.liveArenas;
    try {
      DEVFLAGS.liveArenas = 1;
      let statusDuringRead: string | undefined;
      let userStatusDuringRead: string | undefined;
      await studioCtx.withBackgroundViewCtxForComponent(bgComp, async () => {
        // A GC triggered mid-read (e.g. the user switches arenas) must not evict the arena
        // whose ViewCtx we're reading, or promote the user's arena into the victim slot.
        (studioCtx as any).maybeGarbageCollectArenas();
        statusDuringRead = studioCtx.getArenaStatus(bgArena);
        userStatusDuringRead = studioCtx.getArenaStatus(userArena);
      });
      expect(statusDuringRead).not.toBe("dead");
      expect(userStatusDuringRead).toBe("cached");
      // Once the read completes the arena is unpinned; the trailing GC evicts it.
      expect(studioCtx.getArenaStatus(bgArena)).toBe("dead");
      expect(studioCtx.getArenaStatus(userArena)).toBe("cached");
    } finally {
      DEVFLAGS.liveArenas = savedLiveArenas;
    }
  });
});

describe("aiStudioCtx", () => {
  const chat: AiIdentity = {
    client: "plasmic-ai",
    model: "claude-sonnet-5",
    outputFormat: "json",
  };
  const mcp: AiIdentity = {
    client: "claude-code",
    model: "claude-opus-5-5",
    outputFormat: "xml",
  };

  const brandColor = {
    tokens: [{ name: "Brand", type: "Color" as const, value: "#0a84ff" }],
  };

  function spyOnChangeOptions(studioCtx: StudioCtx) {
    // Nothing reads a change's identity in our codebase yet,
    // so we are just checking the opts each change starts with
    // to ensure the aiStudioCtx overrides are working correctly.
    const change = vi.spyOn(studioCtx, "_change");
    return () => change.mock.calls.map(([, opts]) => opts);
  }

  describe("adds the AI's identity and the description", () => {
    it("to changes the tool starts", async () => {
      const { studioCtx } = fakeStudioCtx();
      const changeOptions = spyOnChangeOptions(studioCtx);

      await createStyleTokensTool.execute(
        aiStudioCtx(studioCtx, mcp, "Create Style Tokens"),
        brandColor,
      );

      expect(changeOptions()).toEqual([
        { identity: mcp, description: "Create Style Tokens" },
      ]);
    });

    it("to changes SiteOps starts for the tool", async () => {
      const { studioCtx } = fakeStudioCtx();
      await createStyleTokensTool.execute(studioCtx, brandColor);
      const token = studioCtx.site.styleTokens.find((t) => t.name === "Brand")!;
      const changeOptions = spyOnChangeOptions(studioCtx);

      // The tool deletes through studioCtx.siteOps(), outside any change of its own.
      await deleteStyleTokensTool.execute(
        aiStudioCtx(studioCtx, mcp, "Delete Style Tokens"),
        { tokenUuids: [token.uuid] },
      );

      expect(changeOptions()).toEqual([
        { identity: mcp, description: "Delete Style Tokens" },
      ]);
    });

    it("to changes StudioCtx methods start for the tool", async () => {
      const { studioCtx } = fakeStudioCtx();
      // Leaving an arena snapshots its viewport.
      studioCtx.viewportCtx = mockDeepAuto<ViewportCtx>();
      const pricing = studioCtx.addComponent("Pricing", {
        type: ComponentType.Page,
        noSwitchArena: true,
      });
      studioCtx.addComponent("Home", { type: ComponentType.Page });
      const changeOptions = spyOnChangeOptions(studioCtx);

      // getViewCtxForComponent switches the arena with its own this.change().
      await navigateTool.execute(aiStudioCtx(studioCtx, mcp, "Navigate"), {
        componentUuid: pricing.uuid,
      });

      // Switching arenas also changes the URL, and Studio reacts to the new URL
      // with changes of its own (not the tool's), so we only check the first one.
      expect(changeOptions()[0]).toEqual({
        identity: mcp,
        description: "Navigate",
      });
    });
  });

  it("keeps each tool call's identity when calls overlap", async () => {
    const { studioCtx } = fakeStudioCtx();
    const changeOptions = spyOnChangeOptions(studioCtx);
    const chatCtx = aiStudioCtx(studioCtx, chat, "Insert HTML");
    const mcpCtx = aiStudioCtx(studioCtx, mcp, "Change Element");

    // The MCP tool's change lands between two of the chat tool's changes.
    await Promise.all([
      chatCtx.change(() => ok()),
      mcpCtx.change(() => ok()),
      chatCtx.change(() => ok()),
    ]);

    expect(changeOptions()).toEqual([
      { identity: chat, description: "Insert HTML" },
      { identity: mcp, description: "Change Element" },
      { identity: chat, description: "Insert HTML" },
    ]);
  });

  it("leaves changes made through the plain StudioCtx to the user", async () => {
    const { studioCtx } = fakeStudioCtx();
    const changeOptions = spyOnChangeOptions(studioCtx);
    const chatCtx = aiStudioCtx(studioCtx, chat, "Insert HTML");

    // The user's change lands between two of the tool's changes.
    await Promise.all([
      chatCtx.change(() => ok()),
      studioCtx.change(() => ok()),
      chatCtx.change(() => ok()),
    ]);

    expect(changeOptions()).toEqual([
      { identity: chat, description: "Insert HTML" },
      {},
      { identity: chat, description: "Insert HTML" },
    ]);
  });
});

describe("fetchHostPageHtml", () => {
  it("retries with the trailing slash toggled", async () => {
    const fetchMock = vi
      .spyOn(window, "fetch")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ text: async () => "host html" } as Response);
    const { studioCtx } = fakeStudioCtx();
    await expect(studioCtx.fetchHostPageHtml()).resolves.toBe("host html");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls[0].endsWith("/") ? urls[0].slice(0, -1) : urls[0] + "/").toBe(
      urls[1],
    );
  });

  it("shows a UserError when both attempts fail with network errors", async () => {
    vi.spyOn(window, "fetch").mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    const { studioCtx } = fakeStudioCtx();
    await expect(studioCtx.fetchHostPageHtml()).rejects.toBeInstanceOf(
      UserError,
    );
  });

  it.each([true, false])(
    "preserves unexpected errors (first attempt: %s)",
    async (first) => {
      const unexpected = new Error("unexpected failure");
      const network = new TypeError("Failed to fetch");
      vi.spyOn(window, "fetch")
        .mockRejectedValueOnce(first ? unexpected : network)
        .mockRejectedValueOnce(first ? network : unexpected);
      const { studioCtx } = fakeStudioCtx();
      await expect(studioCtx.fetchHostPageHtml()).rejects.toBe(unexpected);
    },
  );
});

it("keeps component names unique when editing an artboard label", async () => {
  const { studioCtx } = fakeStudioCtx();
  const component = await studioCtx.changeUnsafe(() => {
    const mgr = studioCtx.tplMgr();
    mgr.addComponent({ type: ComponentType.Plain, name: "Card" });
    return mgr.addComponent({ type: ComponentType.Plain, name: "Panel" });
  });
  const frame = getArenaFrames(
    getDedicatedArena(studioCtx.site, component)!,
  )[0];
  const viewCtx = studioCtx.tryGetViewCtxForFrame(frame)!;
  await studioCtx.changeUnsafe(() =>
    viewCtx.getViewOps().renameNode(frame, "Card"),
  );
  expect(component.name).toBe("Card2");
});

it("queued page copies skip equivalent class names", async () => {
  const { studioCtx } = fakeStudioCtx();
  const mgr = studioCtx.tplMgr();
  const [home] = await studioCtx.changeUnsafe(() => [
    mgr.addComponent({ type: ComponentType.Page, name: "1. Home" }),
    mgr.addComponent({ type: ComponentType.Page, name: "_1. Home 2" }),
  ]);
  const duplicate = () =>
    studioCtx
      .siteOps()
      .tryDuplicatingComponent(home, { focusNewComponent: false });
  await Promise.all([duplicate(), duplicate()]);
  const pages = mgr.getPageComponents();
  expect(pages.map((page) => page.name)).toEqual([
    "1. Home",
    "_1. Home 2",
    "1. Home 3",
    "1. Home 4",
  ]);
  expect(new Set(pages.map((page) => page.pageMeta.path)).size).toBe(4);
});
