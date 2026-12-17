import { TplMgr } from "@/wab/shared/TplMgr";
import { $$$ } from "@/wab/shared/TplQuery";
import { getBaseVariant } from "@/wab/shared/Variants";
import { Bundler } from "@/wab/shared/bundler";
import { ensure, jsonClone } from "@/wab/shared/common";
import { ComponentType } from "@/wab/shared/core/components";
import { getOldToNewDepMap } from "@/wab/shared/core/project-deps";
import { createSite } from "@/wab/shared/core/sites";
import {
  mkTplComponentX,
  trackComponentRoot,
  trackComponentSite,
} from "@/wab/shared/core/tpls";
import {
  ProjectDependency,
  ensureKnownProjectDependency,
} from "@/wab/shared/model/classes";
import { _testonly } from "@/wab/shared/site-diffs/merge-deps";

const { mapInstancesToDep } = _testonly;

describe("mapInstancesToDep", () => {
  it("leaves the instances inside a dependency as they are", () => {
    const { site, kit1, kit2, pageIntro, buttonIntro } = setupKitRelease();
    const [intro1, intro2] = [kit1, kit2].map(findIntro);

    const restore = mapInstancesToDep(site, getOldToNewDepMap(kit1, kit2));
    expect(pageIntro.component).toBe(intro2);
    expect(buttonIntro.component).toBe(intro1);

    restore();
    expect(pageIntro.component).toBe(intro1);
  });
});

// A kit whose Button contains an Intro, released as 1.0.0 and 2.0.0, and a
// page on 1.0.0 with an Intro instance of its own.
function setupKitRelease() {
  const kitSite = createSite();
  const kitMgr = new TplMgr({ site: kitSite });
  const intro = kitMgr.addComponent({
    name: "Intro",
    type: ComponentType.Plain,
  });
  const button = kitMgr.addComponent({
    name: "Button",
    type: ComponentType.Plain,
  });
  const buttonIntro = mkTplComponentX({
    name: "buttonIntro",
    component: intro,
    baseVariant: getBaseVariant(button),
  });
  $$$(button.tplTree).append(buttonIntro);
  const kit1 = new ProjectDependency({
    name: "Kit",
    pkgId: "kit-pkg-id",
    projectId: "kit-project-id",
    version: "1.0.0",
    uuid: "kit-dep-uuid",
    site: kitSite,
  });
  // Like a real publish, keeps the uuids of unchanged objects.
  const bundler = new Bundler();
  const kit2 = ensureKnownProjectDependency(
    bundler.unbundle(
      jsonClone(bundler.bundle(kit1, "kit-1.0.0", "")),
      "kit-2.0.0",
    ),
  );
  kit2.version = "2.0.0";

  const site = createSite({ projectDependencies: [kit1] });
  const page = new TplMgr({ site }).addComponent({
    name: "Page",
    type: ComponentType.Page,
  });
  const pageIntro = mkTplComponentX({
    name: "intro",
    component: intro,
    baseVariant: getBaseVariant(page),
  });
  $$$(page.tplTree).append(pageIntro);
  site.components.forEach((c) => {
    trackComponentRoot(c);
    trackComponentSite(c, site);
  });
  return { site, kit1, kit2, pageIntro, buttonIntro };
}

function findIntro(dep: ProjectDependency) {
  return ensure(
    dep.site.components.find((c) => c.name === "Intro"),
    "Missing Intro",
  );
}
