import { test } from "../fixtures/test";
import { getStudioWindowFrame, goToProject } from "../utils/studio-utils";
import { expect } from "@playwright/test";

// The Studio frame (localhost:3005 here, host.plasmicdev.com in production)
// has a different origin from the one serving Studio's JS (localhost:3003,
// studio-static.plasmic.app). Browsers hide errors from cross-origin scripts
// loaded without CORS, so unless the chunks the runtime loads lazily get
// crossorigin="anonymous", an unhandled rejection thrown from their code never
// reaches our global handlers: no error notification, no Sentry report.
test.describe("errors from lazily loaded chunks", () => {
  let projectId: string;

  test.beforeEach(async ({ apiClient, page }) => {
    // A project with one direct dependency, so upgrading it can conflict
    projectId = await apiClient.setupProjectWithHostlessPackages({
      name: "lazy-chunk-errors",
      hostLessPackagesInfo: {
        name: "plasmic-basic-components",
        npmPkg: ["@plasmicpkgs/plasmic-basic-components"],
      },
    });
    await goToProject(page, `/projects/${projectId}`);
  });

  test.afterEach(async ({ apiClient }) => {
    await apiClient.removeProjectAfterTest(
      projectId,
      "user2@example.com",
      "!53kr3tz!",
    );
  });

  test("show an error notification for an unhandled rejection", async ({
    page,
    models,
  }) => {
    const studio = await getStudioWindowFrame(page);
    const { frameOrigin, rejectingScript } = await studio.evaluate(() => {
      const pdm = (window as any).dbg.studioCtx.projectDependencyManager;
      const [dep] = pdm.directDeps.get().map((d: any) => d.model);
      // A stand-in target whose sub-dependency is the same package at a
      // different version, so the conflict check rejects before changing
      // anything
      const target = {
        pkgId: dep.pkgId,
        projectId: dep.projectId,
        name: dep.name,
        version: dep.version,
        site: {
          projectDependencies: [
            {
              pkgId: dep.pkgId,
              projectId: dep.projectId,
              name: dep.name,
              version: "999.0.0",
              site: { projectDependencies: [] },
            },
          ],
        },
      };
      let stack = "";
      try {
        pdm.ensureCanUpgradeDeps([target]);
      } catch (err) {
        stack = (err as Error).stack ?? "";
      }
      // Left unhandled on purpose
      void pdm.upgradeProjectDeps([target]);
      return {
        frameOrigin: window.location.origin,
        rejectingScript:
          stack.match(/ensureCanUpgradeDeps \((.+?\.js):\d+:\d+\)/)?.[1] ?? "",
      };
    });

    // Only meaningful if the rejection comes from a lazy chunk on another
    // origin
    expect(rejectingScript).toContain("/static/js/async/");
    expect(new URL(rejectingScript).origin).not.toBe(frameOrigin);

    await expect(
      models.studio.frame
        .locator(".ant-notification-notice")
        .filter({ hasText: "Cannot upgrade imported projects" })
        .filter({ hasText: "failed due to conflicting dependencies" }),
    ).toBeVisible();
  });
});
