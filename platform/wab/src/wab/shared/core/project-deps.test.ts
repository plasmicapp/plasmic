import { createComponentState } from "@/wab/client/operations/create-component-state";
import { mkStyleToken, mkTokenRef } from "@/wab/commons/StyleToken";
import { getArenaFrames, setFocusedFrame } from "@/wab/shared/Arenas";
import { RSH } from "@/wab/shared/RuleSetHelpers";
import { fillVirtualSlotContents, getTplSlots } from "@/wab/shared/SlotUtils";
import { TplMgr } from "@/wab/shared/TplMgr";
import { $$$ } from "@/wab/shared/TplQuery";
import {
  VariantGroupType,
  ensureVariantSetting,
  getBaseVariant,
  mkGlobalVariantGroup,
  mkVariant,
} from "@/wab/shared/Variants";
import { Bundler } from "@/wab/shared/bundler";
import { allCustomFunctions } from "@/wab/shared/cached-selectors";
import {
  CodeComponentsRegistry,
  _testonly,
  rebindRestoredFunctions,
} from "@/wab/shared/code-components/code-components";
import { mkServerQuery } from "@/wab/shared/codegen/react-p/server-queries/__testonly__/test-utils";
import { ensure, jsonClone, mkShortId } from "@/wab/shared/common";
import { mkComponentArena } from "@/wab/shared/component-arenas";
import {
  ComponentType,
  mkComponent,
  removeComponentParam,
} from "@/wab/shared/core/components";
import { getCustomFunctionParams } from "@/wab/shared/core/custom-functions";
import { codeLit, customCode } from "@/wab/shared/core/exprs";
import { ImageAssetType } from "@/wab/shared/core/image-asset-type";
import { mkImageAsset } from "@/wab/shared/core/image-assets";
import { mkParam } from "@/wab/shared/core/lang";
import {
  getDependenciesWithReferencedCss,
  getOldToNewDepMap,
  upgradeProjectDeps,
  walkDependencyTree,
} from "@/wab/shared/core/project-deps";
import { customFunctionId } from "@/wab/shared/core/query-ids";
import { createSite } from "@/wab/shared/core/sites";
import { ensureCorrectImplicitStates } from "@/wab/shared/core/states";
import {
  TplTagType,
  findExprsInNode,
  flattenTpls,
  mkSlot,
  mkTplComponent,
  mkTplComponentX,
  mkTplTagX,
  tplChildren,
  trackComponentRoot,
  trackComponentSite,
} from "@/wab/shared/core/tpls";
import { DEVFLAGS } from "@/wab/shared/devflags";
import {
  Arg,
  ColumnsSetting,
  Component,
  CustomFunction,
  CustomFunctionExpr,
  EventHandler,
  FunctionArg,
  HostLessPackageInfo,
  ImageAsset,
  ImageAssetRef,
  Interaction,
  NameArg,
  ProjectDependency,
  RenderExpr,
  Site,
  StyleToken,
  StyleTokenOverride,
  VariantedValue,
  VariantsRef,
  ensureKnownImageAssetRef,
  ensureKnownProjectDependency,
  ensureKnownTplComponent,
  ensureKnownTplTag,
  isKnownCustomFunctionExpr,
} from "@/wab/shared/model/classes";
import { typeFactory } from "@/wab/shared/model/model-util";
import { genSiteErrors } from "@/wab/shared/site-invariants";
import { ok } from "neverthrow";
import React from "react";

describe("walkDependencyTree", () => {
  test("scope: direct", () => {
    const core = new ProjectDependency({
      name: "Core",
      pkgId: "core-pkg-id",
      projectId: "core-project-id",
      version: "0.0.1",
      uuid: "core-uuid",
      site: createSite(),
    });
    const theme = new ProjectDependency({
      name: "Theme",
      pkgId: "theme-pkg-id",
      projectId: "theme-project-id",
      version: "0.0.1",
      uuid: "theme-uuid",
      site: createSite(),
    });
    const semantic = new ProjectDependency({
      name: "Semantic",
      pkgId: "semantic-pkg-id",
      projectId: "semantic-project-id",
      version: "0.0.1",
      uuid: "semantic-uuid",
      site: createSite({
        projectDependencies: [theme],
      }),
    });
    const icons = new ProjectDependency({
      name: "Icons",
      pkgId: "icons-pkg-id",
      projectId: "icons-project-id",
      version: "0.0.1",
      uuid: "icons-uuid",
      site: createSite({
        projectDependencies: [theme],
      }),
    });

    const site = createSite({
      projectDependencies: [core, semantic, icons],
    });

    const result = walkDependencyTree(site, "direct");
    expect(result.map((res) => res.name)).toEqual([
      "Core",
      "Semantic",
      "Icons",
    ]);
  });
  test("scope: all", () => {
    const core = new ProjectDependency({
      name: "Core",
      pkgId: "core-pkg-id",
      projectId: "core-project-id",
      version: "0.0.1",
      uuid: "core-uuid",
      site: createSite(),
    });
    const theme = new ProjectDependency({
      name: "Theme",
      pkgId: "theme-pkg-id",
      projectId: "theme-project-id",
      version: "0.0.1",
      uuid: "theme-uuid",
      site: createSite(),
    });
    const semantic = new ProjectDependency({
      name: "Semantic",
      pkgId: "semantic-pkg-id",
      projectId: "semantic-project-id",
      version: "0.0.1",
      uuid: "semantic-uuid",
      site: createSite({
        projectDependencies: [theme],
      }),
    });
    const icons = new ProjectDependency({
      name: "Icons",
      pkgId: "icons-pkg-id",
      projectId: "icons-project-id",
      version: "0.0.1",
      uuid: "icons-uuid",
      site: createSite({
        projectDependencies: [theme],
      }),
    });

    const site = createSite({
      projectDependencies: [core, semantic, icons],
    });

    const result = walkDependencyTree(site, "all");
    expect(result.map((res) => res.name)).toEqual([
      "Core",
      "Semantic",
      "Icons",
      "Theme",
    ]);
  });
  test("circular dependency", () => {
    const core = new ProjectDependency({
      name: "Core",
      pkgId: "core-pkg-id",
      projectId: "core-project-id",
      version: "0.0.1",
      uuid: "core-uuid",
      site: createSite(),
    });
    const theme = new ProjectDependency({
      name: "Theme",
      pkgId: "theme-pkg-id",
      projectId: "theme-project-id",
      version: "0.0.1",
      uuid: "theme-uuid",
      site: createSite({
        projectDependencies: [core],
      }),
    });

    //   add circular dependency
    core.site.projectDependencies = [theme];

    const site = createSite({
      projectDependencies: [core],
    });

    const result = walkDependencyTree(site, "all");
    expect(result.map((res) => res.name)).toEqual(["Core", "Theme"]);
  });
  test("Use Case: PLA-10577 (linear dependency)", () => {
    const core = new ProjectDependency({
      name: "Core",
      pkgId: "core-pkg-id",
      projectId: "core-project-id",
      version: "0.0.1",
      uuid: "core-uuid",
      site: createSite(),
    });
    const theme = new ProjectDependency({
      name: "Theme",
      pkgId: "theme-pkg-id",
      projectId: "theme-project-id",
      version: "0.0.1",
      uuid: "theme-uuid",
      site: createSite({
        projectDependencies: [core],
      }),
    });
    const semantic = new ProjectDependency({
      name: "Semantic",
      pkgId: "semantic-pkg-id",
      projectId: "semantic-project-id",
      version: "0.0.1",
      uuid: "semantic-uuid",
      site: createSite({
        projectDependencies: [core, theme],
      }),
    });
    const icons = new ProjectDependency({
      name: "Icons",
      pkgId: "icons-pkg-id",
      projectId: "icons-project-id",
      version: "0.0.1",
      uuid: "icons-uuid",
      site: createSite({
        projectDependencies: [core, theme, semantic],
      }),
    });
    const components = new ProjectDependency({
      name: "Components",
      pkgId: "components-pkg-id",
      projectId: "components-project-id",
      version: "0.0.1",
      uuid: "components-uuid",
      site: createSite({
        projectDependencies: [core, theme, semantic, icons],
      }),
    });
    const patterns = new ProjectDependency({
      name: "Patterns",
      pkgId: "patterns-pkg-id",
      projectId: "patterns-project-id",
      version: "0.0.1",
      uuid: "patterns-uuid",
      site: createSite({
        projectDependencies: [core, theme, semantic, icons, components],
      }),
    });
    const combo = new ProjectDependency({
      name: "Combo",
      pkgId: "combo-pkg-id",
      projectId: "combo-project-id",
      version: "0.0.1",
      uuid: "combo-uuid",
      site: createSite({
        projectDependencies: [
          core,
          theme,
          semantic,
          icons,
          components,
          patterns,
        ],
      }),
    });
    const segments = new ProjectDependency({
      name: "Segments",
      pkgId: "segments-pkg-id",
      projectId: "segments-project-id",
      version: "0.0.1",
      uuid: "segments-uuid",
      site: createSite({
        projectDependencies: [
          core,
          theme,
          semantic,
          icons,
          components,
          patterns,
          combo,
        ],
      }),
    });
    const sections = new ProjectDependency({
      name: "Sections",
      pkgId: "sections-pkg-id",
      projectId: "sections-project-id",
      version: "0.0.1",
      uuid: "sections-uuid",
      site: createSite({
        projectDependencies: [
          core,
          theme,
          semantic,
          icons,
          components,
          patterns,
          combo,
          segments,
        ],
      }),
    });

    const site = createSite({
      projectDependencies: [
        core,
        theme,
        semantic,
        icons,
        components,
        patterns,
        combo,
        segments,
        sections,
      ],
    });
    const result = walkDependencyTree(site, "all");
    expect(result.map((res) => res.name)).toEqual([
      "Core",
      "Theme",
      "Semantic",
      "Icons",
      "Components",
      "Patterns",
      "Combo",
      "Segments",
      "Sections",
    ]);
  });
});

describe("upgradeProjectDeps", () => {
  test("fixes global variant refs in styleTokenOverrides for both dep and local tokens", () => {
    const depTokenUuid = "gray-2-token-uuid";
    const variantUuid = "mobile-variant-uuid";

    // Create OLD variant for the old dependency
    const oldVariant = mkVariant({
      name: "Mobile",
      mediaQuery: "(min-width:0px) and (max-width:1000px)",
    });
    (oldVariant as any).uuid = variantUuid;

    // Create OLD token for the old dependency
    const oldDepToken = new StyleToken({
      name: "Gray 2",
      type: "Color",
      uuid: depTokenUuid,
      value: "#848C8F",
      variantedValues: [],
      isRegistered: false,
      regKey: "gray-2",
    });

    // Create OLD dependency site with the token and variant
    const oldDepSite = createSite({
      styleTokens: [oldDepToken],
    });
    oldVariant.parent = oldDepSite.activeScreenVariantGroup!;
    oldDepSite.activeScreenVariantGroup!.variants = [
      ...oldDepSite.activeScreenVariantGroup!.variants,
      oldVariant,
    ];

    const oldDep = new ProjectDependency({
      name: "DesignSystem",
      pkgId: "design-system-pkg-id",
      projectId: "design-system-project-id",
      version: "1.0.0",
      uuid: "design-system-dep-uuid",
      site: oldDepSite,
    });

    // Create NEW variant for the new dependency
    const newVariant = mkVariant({
      name: "Mobile",
      mediaQuery: "(min-width:0px) and (max-width:1000px)",
    });
    (newVariant as any).uuid = variantUuid;

    // Create NEW token for the new dependency
    const newDepToken = new StyleToken({
      name: "Gray 2",
      type: "Color",
      uuid: depTokenUuid,
      value: "#848C8F",
      variantedValues: [],
      isRegistered: false,
      regKey: "gray-2",
    });

    // Create NEW dependency site with the token and variant
    const newDepSite = createSite({
      styleTokens: [newDepToken],
    });
    newVariant.parent = newDepSite.activeScreenVariantGroup!;
    newDepSite.activeScreenVariantGroup!.variants = [
      ...newDepSite.activeScreenVariantGroup!.variants,
      newVariant,
    ];

    const newDep = new ProjectDependency({
      name: "DesignSystem",
      pkgId: "design-system-pkg-id",
      projectId: "design-system-project-id",
      version: "2.0.0",
      uuid: "design-system-dep-uuid-v2",
      site: newDepSite,
    });

    // Create LOCAL registered token in the main site
    const localToken = new StyleToken({
      name: "Primary Color",
      type: "Color",
      uuid: "local-primary-token-uuid",
      value: "#0000FF",
      variantedValues: [],
      isRegistered: true,
      regKey: "primary-color",
    });

    // Create StyleTokenOverride for DEP token with OLD variant
    const depTokenOverride = new StyleTokenOverride({
      token: oldDepToken,
      value: null,
      variantedValues: [
        new VariantedValue({
          variants: [oldVariant],
          value: "#848C8F40",
        }),
      ],
    });

    // Create StyleTokenOverride for LOCAL token with OLD variant from dep
    const localTokenOverride = new StyleTokenOverride({
      token: localToken,
      value: null,
      variantedValues: [
        new VariantedValue({
          variants: [oldVariant],
          value: "#FF0000",
        }),
      ],
    });

    // Create main site with both overrides and old dependency
    const mainSite = createSite({
      projectDependencies: [oldDep],
      styleTokens: [localToken],
      styleTokenOverrides: [depTokenOverride, localTokenOverride],
    });

    // Verify initial state: both overrides reference OLD variant
    expect(mainSite.styleTokenOverrides).toMatchObject([
      { token: oldDepToken, variantedValues: [{ variants: [oldVariant] }] },
      { token: localToken, variantedValues: [{ variants: [oldVariant] }] },
    ]);

    // Upgrade the dependency
    upgradeProjectDeps(mainSite, [{ oldDep, newDep }]);

    // Verify after upgrade:
    // - Dep token override: both token and variant updated to NEW
    // - Local token override: token unchanged, variant updated to NEW
    expect(mainSite.styleTokenOverrides).toMatchObject([
      { token: newDepToken, variantedValues: [{ variants: [newVariant] }] },
      { token: localToken, variantedValues: [{ variants: [newVariant] }] },
    ]);

    // Verify the dependency was updated
    expect(mainSite.projectDependencies).toEqual([newDep]);
  });

  test("fixes global variant refs in matrix frames of an arena in focused mode", () => {
    const groupUuid = "theme-group-uuid";
    const variantUuid = "dark-variant-uuid";

    // Create a dependency with a "Theme" group holding a "Dark" variant
    const mkDep = (version: string, depUuid: string) => {
      const variant = mkVariant({ name: "Dark" });
      (variant as any).uuid = variantUuid;
      const group = mkGlobalVariantGroup({
        param: mkParam({
          name: "Theme",
          paramType: "globalVariantGroup",
          type: typeFactory.text(),
        }),
        variants: [variant],
        type: VariantGroupType.GlobalUserDefined,
        multi: false,
      });
      (group as any).uuid = groupUuid;

      const depSite = createSite();
      depSite.globalVariantGroups = [...depSite.globalVariantGroups, group];

      return {
        variant,
        dep: new ProjectDependency({
          name: "DesignSystem",
          pkgId: "design-system-pkg-id",
          projectId: "design-system-project-id",
          version,
          uuid: depUuid,
          site: depSite,
        }),
      };
    };

    const { dep: oldDep, variant: oldVariant } = mkDep(
      "1.0.0",
      "design-system-dep-uuid",
    );
    const { dep: newDep, variant: newVariant } = mkDep(
      "2.0.0",
      "design-system-dep-uuid-v2",
    );

    // Create main site with the OLD dependency and a local component
    const mainSite = createSite({ projectDependencies: [oldDep] });
    const component = mkComponent({
      name: "Local",
      tplTree: mkTplTagX("div"),
      type: ComponentType.Plain,
    });
    mainSite.components = [...mainSite.components, component];
    trackComponentSite(component, mainSite);
    trackComponentRoot(component);

    // Style the component under the dep's variant, so the arena gets a row for
    // the dep's variant group
    const vs = ensureVariantSetting(component.tplTree, [oldVariant]);
    RSH(vs.rs, component.tplTree).set("color", "red");

    const arena = mkComponentArena({ site: mainSite, component });
    mainSite.componentArenas = [...mainSite.componentArenas, arena];

    // Verify initial state: a matrix frame targets the OLD variant
    const depFrames = getArenaFrames(arena).filter((f) =>
      f.targetGlobalVariants.includes(oldVariant),
    );
    expect(depFrames.length).toBeGreaterThan(0);

    // Turn off design mode, which hides the matrix frames from getArenaFrames
    const focusedFrame = setFocusedFrame(mainSite, arena);
    expect(getArenaFrames(arena)).toEqual([focusedFrame]);

    // Upgrade the dependency
    upgradeProjectDeps(mainSite, [{ oldDep, newDep }]);

    // Verify after upgrade: matrix frames point at the NEW variant. Identity,
    // not structural equality - the bundler xrefs deps by object identity
    for (const frame of depFrames) {
      expect(frame.targetGlobalVariants).toHaveLength(1);
      expect(frame.targetGlobalVariants[0]).toBe(newVariant);
    }
  });

  test("drops references to a global variant deleted while its group remains", () => {
    const groupUuid = "screen-group-uuid";
    const variantUuid = "mobile-variant-uuid";

    const mkDep = (
      version: string,
      depUuid: string,
      opts: { withVariant: boolean },
    ) => {
      const variant = mkVariant({
        name: "Mobile",
        mediaQuery: "(min-width:0px) and (max-width:1000px)",
      });
      (variant as any).uuid = variantUuid;

      const depSite = createSite();
      const group = depSite.activeScreenVariantGroup!;
      (group as any).uuid = groupUuid;
      if (opts.withVariant) {
        variant.parent = group;
        group.variants = [...group.variants, variant];
      }

      return {
        variant,
        dep: new ProjectDependency({
          name: "DesignSystem",
          pkgId: "design-system-pkg-id",
          projectId: "design-system-project-id",
          version,
          uuid: depUuid,
          site: depSite,
        }),
      };
    };

    const { dep: oldDep, variant: oldVariant } = mkDep(
      "1.0.0",
      "design-system-dep-uuid",
      { withVariant: true },
    );
    const { dep: newDep } = mkDep("2.0.0", "design-system-dep-uuid-v2", {
      withVariant: false,
    });

    const mainSite = createSite({ projectDependencies: [oldDep] });
    const columns = mkTplTagX("div");
    columns.type = TplTagType.Columns;
    columns.columnsSetting = new ColumnsSetting({
      screenBreakpoint: oldVariant,
    });

    const component = mkComponent({
      name: "Local",
      tplTree: columns,
      type: ComponentType.Plain,
    });
    mainSite.components = [...mainSite.components, component];
    trackComponentSite(component, mainSite);
    trackComponentRoot(component);

    ensureVariantSetting(columns, [mainSite.globalVariant]);
    const vs = ensureVariantSetting(columns, [oldVariant]);
    RSH(vs.rs, columns).set("color", "red");

    expect(columns.vsettings.some((s) => s.variants.includes(oldVariant))).toBe(
      true,
    );
    expect(columns.columnsSetting?.screenBreakpoint).toBe(oldVariant);

    upgradeProjectDeps(mainSite, [{ oldDep, newDep }]);

    expect(columns.vsettings.some((s) => s.variants.includes(oldVariant))).toBe(
      false,
    );
    expect(columns.columnsSetting?.screenBreakpoint).toBeNull();
  });

  test.each(["default", "customized", "removed"] as const)(
    "updates implicit state when upgrading a %s slot",
    (kind) => {
      const lib = createSite();
      const libMgr = new TplMgr({ site: lib });
      const input = libMgr.addComponent({
        name: "Input",
        type: ComponentType.Plain,
      });
      createComponentState({
        site: lib,
        tplMgr: libMgr,
        component: input,
        name: "value",
        accessType: "writable",
      })._unsafeUnwrap();
      const form = libMgr.addComponent({
        name: "Form",
        type: ComponentType.Plain,
      });
      const slot = mkParam({
        name: "children",
        type: typeFactory.renderable(),
        paramType: "slot",
      });
      form.params = [...form.params, slot];
      $$$(form.tplTree).append(
        mkSlot(slot, [mkTplComponent(input, getBaseVariant(form))]),
      );
      const oldDep = new ProjectDependency({
        name: "Lib",
        pkgId: "lib",
        projectId: "lib",
        uuid: "lib-v1",
        version: "1.0.0",
        site: lib,
      });
      const newDep = release(oldDep, "2.0.0");
      const [newInput, newForm] = newDep.site.components;
      const site = createSite({ projectDependencies: [oldDep] });
      const tplMgr = new TplMgr({ site });
      const local = tplMgr.addComponent({
        name: "Local",
        type: ComponentType.Plain,
      });
      const instance = mkTplComponent(form, getBaseVariant(local));
      $$$(local.tplTree).append(instance);
      if (kind !== "customized") {
        fillVirtualSlotContents(tplMgr, instance);
      } else {
        $$$(instance).setSlotArgForParam(
          slot,
          new RenderExpr({
            tpl: [mkTplComponent(input, getBaseVariant(local))],
          }),
        );
      }
      const [before] = tplChildren(instance);
      expect(local.states[0].tplNode).toBe(before);
      if (kind === "removed") {
        removeComponentParam(
          newDep.site,
          newForm,
          getTplSlots(newForm)[0].param,
        );
      }

      upgradeProjectDeps(site, [{ oldDep, newDep }]);

      if (kind === "removed") {
        expect(tplChildren(instance)).toHaveLength(0);
        expect(local.states).toHaveLength(0);
        return;
      }
      const [after] = tplChildren(instance);
      expect(ensureKnownTplComponent(after).component).toBe(newInput);
      expect(after === before).toBe(kind === "customized");
      expect(local.states).toHaveLength(1);
      expect(local.states[0].tplNode).toBe(after);
      expect(local.states[0].implicitState).toBe(newInput.states[0]);
    },
  );

  // Two versions of a kit, and a page with an Intro instance on 1.0.0.
  function setupIntroUpgrades() {
    const kitSite = createSite();
    new TplMgr({ site: kitSite }).addComponent({
      name: "Intro",
      type: ComponentType.Plain,
    });
    const kit1Dep = new ProjectDependency({
      name: "Kit",
      pkgId: "kit-pkg-id",
      projectId: "kit-project-id",
      version: "1.0.0",
      uuid: "kit-dep-uuid",
      site: kitSite,
    });
    const kit2Dep = release(kit1Dep, "2.0.0");
    const [kit1, kit2] = [kit1Dep, kit2Dep].map((dep) => ({
      dep,
      intro: ensure(
        dep.site.components.find((c) => c.name === "Intro"),
        "Missing Intro",
      ),
    }));
    const site = createSite({ projectDependencies: [kit1.dep] });
    const page = new TplMgr({ site }).addComponent({
      name: "Page",
      type: ComponentType.Page,
    });
    const intro = mkTplComponentX({
      name: "intro",
      component: kit1.intro,
      baseVariant: getBaseVariant(page),
    });
    $$$(page.tplTree).append(intro);
    site.components.forEach((c) => {
      trackComponentRoot(c);
      trackComponentSite(c, site);
    });
    return { site, intro, kit1, kit2 };
  }

  test("removes an arg whose param the new version doesn't have", () => {
    const { site, intro, kit1, kit2 } = setupIntroUpgrades();
    const orphan = mkParam({
      name: "orphan",
      type: typeFactory.text(),
      paramType: "prop",
    });
    intro.vsettings[0].args = [
      ...intro.vsettings[0].args,
      new Arg({ param: orphan, expr: codeLit("lost") }),
    ];

    upgradeProjectDeps(site, [{ oldDep: kit1.dep, newDep: kit2.dep }]);
    expect(intro.vsettings[0].args).toEqual([]);
  });

  test("keeps one arg when a release renames a prop to the name of a prop it deleted", () => {
    const { site, instance, kit1, kit2 } = setupKitRelease(renameXOntoY);
    const [xArg] = instance.vsettings[0].args;

    upgradeProjectDeps(site, [{ oldDep: kit1, newDep: kit2 }]);
    expect(instance.vsettings[0].args).toHaveLength(1);
    expect(xArg.param).toBe(findParam(findIntro(kit2), "y"));
    expect(instance.vsettings[0].args[0]).toBe(xArg);
  });

  test("keeps one arg when a release renames a slot to the name of a slot it deleted", () => {
    const { site, instance, kit1, kit2 } = setupKitRelease(renameXOntoY, {
      slots: true,
    });
    expect(instance.vsettings[0].args).toHaveLength(2);

    upgradeProjectDeps(site, [{ oldDep: kit1, newDep: kit2 }]);
    expect(instance.vsettings[0].args).toHaveLength(1);
    expect(instance.vsettings[0].args[0].param).toBe(
      findParam(findIntro(kit2), "y"),
    );
  });

  test("keeps the selected variant when a release renames it and gives its old name to another variant", () => {
    const { site, instance, kit1 } = setupKitRelease();
    const group1 = new TplMgr({ site: kit1.site }).createVariantGroup({
      component: findIntro(kit1),
      name: "size",
    });
    group1.variants = ["small", "medium"].map((name) =>
      mkVariant({ name, parent: group1 }),
    );
    const medium = group1.variants[1];
    const selection = new VariantsRef({ variants: [medium] });
    instance.vsettings[0].args = [
      new Arg({ param: group1.param, expr: selection }),
    ];
    const kit2 = release(kit1, "2.0.0");
    const [newMedium, newLarge] = findIntro(kit2).variantGroups[0].variants;
    newMedium.name = "medium";
    newLarge.name = "large";

    upgradeProjectDeps(site, [{ oldDep: kit1, newDep: kit2 }]);
    expect(selection.variants).toEqual([newLarge]);
  });

  // Kit A and kit B both import the Design System, and the project does not.
  // A page uses the Picker of kit B. The Picker uses the Design System's
  // Switch and chevron icon, and shows the Switch's `value` state in a label.
  // Version 2.0.0 of each kit imports Design System 2.0.0, and kit B 2.0.0 no
  // longer has the Picker. Kit C also imports the Design System, and the
  // project does not import kit C.
  function setupKitsSharingDesignSystem() {
    const mkDep = (name: string, version: string, depSite: Site) =>
      new ProjectDependency({
        name,
        pkgId: `${name}-pkg-id`,
        projectId: `${name}-project-id`,
        version,
        uuid: mkShortId(),
        site: depSite,
      });
    const getDesignSystem = (dep: ProjectDependency) => ({
      dep,
      switchComp: ensure(
        dep.site.components.find((c) => c.name === "Switch"),
        "Missing Switch",
      ),
      chevron: dep.site.imageAssets[0],
      brand: ensure(
        dep.site.styleTokens.find((t) => t.name === "brand"),
        "Missing brand token",
      ),
    });

    const designSystemSite = createSite();
    const switchComp = new TplMgr({ site: designSystemSite }).addComponent({
      name: "Switch",
      type: ComponentType.Plain,
    });
    switchComp.params = [
      ...switchComp.params,
      mkParam({
        name: "isChecked",
        type: typeFactory.bool(),
        paramType: "prop",
      }),
    ];
    createComponentState({
      site: designSystemSite,
      tplMgr: new TplMgr({ site: designSystemSite }),
      component: switchComp,
      name: "value",
      accessType: "writable",
    })._unsafeUnwrap();
    const chevron = mkImageAsset({
      name: "chevron",
      type: ImageAssetType.Icon,
    });
    designSystemSite.imageAssets = [chevron];
    designSystemSite.styleTokens = [
      ...designSystemSite.styleTokens,
      mkStyleToken({ name: "brand", type: "Color", value: "#0000ff" }),
    ];
    const designSystem1 = getDesignSystem(
      mkDep("design-system", "1.0.0", designSystemSite),
    );
    const designSystem2 = getDesignSystem(release(designSystem1.dep, "2.0.0"));

    const kitBSite = createSite({ projectDependencies: [designSystem1.dep] });
    const picker = new TplMgr({ site: kitBSite }).addComponent({
      name: "Picker",
      type: ComponentType.Plain,
    });
    const toggle = mkTplComponentX({
      name: "toggle",
      component: switchComp,
      args: { isChecked: codeLit(true) },
      baseVariant: getBaseVariant(picker),
    });
    $$$(picker.tplTree).append(toggle);
    ensureCorrectImplicitStates(kitBSite, picker, toggle);
    $$$(picker.tplTree).append(
      mkTplTagX("svg", {
        type: TplTagType.Image,
        baseVariant: getBaseVariant(picker),
        attrs: { outerHTML: new ImageAssetRef({ asset: chevron }) },
      }),
    );
    $$$(picker.tplTree).append(
      mkTplTagX("div", {
        baseVariant: getBaseVariant(picker),
        attrs: { title: customCode("$state.toggle.value") },
      }),
    );
    const mkKit = (name: string, v1Site: Site) => ({
      v1: mkDep(name, "1.0.0", v1Site),
      v2: mkDep(
        name,
        "2.0.0",
        createSite({ projectDependencies: [designSystem2.dep] }),
      ),
    });
    const kitA = mkKit(
      "kit-a",
      createSite({ projectDependencies: [designSystem1.dep] }),
    );
    const kitB = mkKit("kit-b", kitBSite);
    const kitC = mkKit(
      "kit-c",
      createSite({ projectDependencies: [designSystem1.dep] }),
    );

    const site = createSite({ projectDependencies: [kitA.v1, kitB.v1] });
    const page = new TplMgr({ site }).addComponent({
      name: "Page",
      type: ComponentType.Page,
    });
    $$$(page.tplTree).append(
      mkTplComponentX({ component: picker, baseVariant: getBaseVariant(page) }),
    );
    for (const s of [designSystemSite, kitBSite, site]) {
      s.components.forEach((c) => {
        trackComponentRoot(c);
        trackComponentSite(c, s);
      });
    }
    return { site, kitA, kitB, kitC, designSystem1, designSystem2 };
  }

  const getImportNames = (site: Site) =>
    site.projectDependencies.map((dep) => `${dep.name} ${dep.version}`);

  function getPickerCopy(site: Site) {
    const copy = ensure(
      site.components.find((c) => c.name === "Picker"),
      "Picker should be copied",
    );
    const [toggle, icon, label] = tplChildren(copy.tplTree);
    return {
      toggle: ensureKnownTplComponent(toggle),
      icon: ensureKnownTplTag(icon),
      label: ensureKnownTplTag(label),
    };
  }

  // The project must save, and its copy of the Picker must use exactly the
  // given Switch and chevron, with the `isChecked` value still set.
  function expectPickerCopyUses(
    site: Site,
    expected: { switchComp: Component; chevron: ImageAsset },
  ) {
    const { toggle: instance, icon } = getPickerCopy(site);
    expect(instance.component).toBe(expected.switchComp);
    expect(instance.vsettings[0].args).toHaveLength(1);
    expect(instance.vsettings[0].args[0].param).toBe(
      expected.switchComp.params.find((p) => p.variable.name === "isChecked"),
    );
    const iconRef = icon.vsettings[0].attrs.outerHTML;
    expect(ensureKnownImageAssetRef(iconRef).asset).toBe(expected.chevron);
    expect([...genSiteErrors(site)].map((e) => e.message)).toEqual([]);
  }

  test("keeps a copied component usable when another kit already moved their shared import to a new version", () => {
    const { site, kitA, kitB, designSystem2 } = setupKitsSharingDesignSystem();

    upgradeProjectDeps(site, [
      { oldDep: kitA.v1, newDep: kitA.v2 },
      { oldDep: kitB.v1, newDep: kitB.v2 },
    ]);

    expect(getImportNames(site)).toEqual([
      "kit-a 2.0.0",
      "kit-b 2.0.0",
      "design-system 2.0.0",
    ]);
    expectPickerCopyUses(site, designSystem2);
  });

  test("keeps a copied component usable when the project also imports the shared import and upgrades it first", () => {
    const { site, kitB, designSystem1, designSystem2 } =
      setupKitsSharingDesignSystem();
    site.projectDependencies = [designSystem1.dep, kitB.v1];
    // Design System 2.0.0 renames the Switch's `value` state to `checked`.
    designSystem2.switchComp.states[0].param.variable.name = "checked";

    upgradeProjectDeps(site, [
      { oldDep: designSystem1.dep, newDep: designSystem2.dep },
      { oldDep: kitB.v1, newDep: kitB.v2 },
    ]);

    expect(getImportNames(site)).toEqual([
      "design-system 2.0.0",
      "kit-b 2.0.0",
    ]);
    expectPickerCopyUses(site, designSystem2);
    expect(getPickerCopy(site).label.vsettings[0].attrs.title).toMatchObject({
      code: "($state.toggle.checked)",
    });
  });

  test("keeps a copied component usable when an earlier upgrade already moved the project to the new version of the shared import", () => {
    const { site, kitB, designSystem1, designSystem2 } =
      setupKitsSharingDesignSystem();
    site.projectDependencies = [designSystem1.dep, kitB.v1];
    // Design System 2.0.0 renames the Switch's `value` state to `checked`.
    designSystem2.switchComp.states[0].param.variable.name = "checked";

    upgradeProjectDeps(site, [
      { oldDep: designSystem1.dep, newDep: designSystem2.dep },
    ]);
    upgradeProjectDeps(site, [{ oldDep: kitB.v1, newDep: kitB.v2 }]);

    expectPickerCopyUses(site, designSystem2);
    expect(getPickerCopy(site).label.vsettings[0].attrs.title).toMatchObject({
      code: "($state.toggle.checked)",
    });
  });

  const getTitle = (component: Component) =>
    ensureKnownTplTag(component.tplTree).vsettings[0].attrs.title;
  const setTitle = (component: Component, code: string) => {
    const vs = ensureKnownTplTag(component.tplTree).vsettings[0];
    vs.attrs = { ...vs.attrs, title: customCode(code) };
  };

  test("leaves the old version of an import unchanged when the new version renames a state", () => {
    const { site, designSystem1 } = setupKitsSharingDesignSystem();
    setTitle(designSystem1.switchComp, "$state.value");
    const designSystem2 = release(designSystem1.dep, "2.0.0");
    designSystem2.site.components[0].states[0].param.variable.name = "checked";
    site.projectDependencies = [designSystem1.dep];

    upgradeProjectDeps(site, [
      { oldDep: designSystem1.dep, newDep: designSystem2 },
    ]);

    const { switchComp } = designSystem1;
    expect(switchComp.states[0].param.variable.name).toBe("value");
    expect(getTitle(switchComp)).toMatchObject({ code: "($state.value)" });
  });

  test("leaves the old version of an import unchanged when the new version renames an element", () => {
    const { site, designSystem1 } = setupKitsSharingDesignSystem();
    const designSystemSite = designSystem1.dep.site;
    // The Field of the Design System has a Switch named `toggle` and reads
    // its `value` state.
    const field = new TplMgr({ site: designSystemSite }).addComponent({
      name: "Field",
      type: ComponentType.Plain,
    });
    const toggle = mkTplComponentX({
      name: "toggle",
      component: designSystem1.switchComp,
      baseVariant: getBaseVariant(field),
    });
    $$$(field.tplTree).append(toggle);
    ensureCorrectImplicitStates(designSystemSite, field, toggle);
    setTitle(field, "$state.toggle.value");
    trackComponentRoot(field);
    trackComponentSite(field, designSystemSite);
    const designSystem2 = release(designSystem1.dep, "2.0.0");
    const newField = ensure(
      designSystem2.site.components.find((c) => c.name === "Field"),
      "Missing Field",
    );
    ensureKnownTplComponent(tplChildren(newField.tplTree)[0]).name = "switch";
    site.projectDependencies = [designSystem1.dep];

    upgradeProjectDeps(site, [
      { oldDep: designSystem1.dep, newDep: designSystem2 },
    ]);

    expect(toggle.name).toBe("toggle");
    expect(getTitle(field)).toMatchObject({ code: "($state.toggle.value)" });
  });

  test("keeps a token override when the project is already on the new version of the shared import", () => {
    const { site, kitB, designSystem2 } = setupKitsSharingDesignSystem();
    site.projectDependencies = [designSystem2.dep, kitB.v1];
    const override = new StyleTokenOverride({
      token: designSystem2.brand,
      value: "#00ff00",
      variantedValues: [],
    });
    site.styleTokenOverrides = [override];

    upgradeProjectDeps(site, [{ oldDep: kitB.v1, newDep: kitB.v2 }]);

    expect(site.styleTokenOverrides).toEqual([override]);
    expect(override.token).toBe(designSystem2.brand);
    expectPickerCopyUses(site, designSystem2);
  });

  test("imports what a copied component uses when the new kit version still imports the same version", () => {
    const { site, kitB, designSystem1 } = setupKitsSharingDesignSystem();
    site.projectDependencies = [kitB.v1];
    kitB.v2.site.projectDependencies = [designSystem1.dep];

    upgradeProjectDeps(site, [{ oldDep: kitB.v1, newDep: kitB.v2 }]);

    expect(getImportNames(site)).toEqual([
      "kit-b 2.0.0",
      "design-system 1.0.0",
    ]);
    expectPickerCopyUses(site, designSystem1);
  });

  test("moves a copied component to the shared import of the upgraded kits when another kit stays on the old version", () => {
    const { site, kitA, kitB, kitC, designSystem2 } =
      setupKitsSharingDesignSystem();
    site.projectDependencies = [kitC.v1, kitA.v1, kitB.v1];

    upgradeProjectDeps(site, [
      { oldDep: kitA.v1, newDep: kitA.v2 },
      { oldDep: kitB.v1, newDep: kitB.v2 },
    ]);

    expect(getImportNames(site)).toEqual([
      "kit-c 1.0.0",
      "kit-a 2.0.0",
      "kit-b 2.0.0",
      "design-system 2.0.0",
    ]);
    expectPickerCopyUses(site, designSystem2);
  });

  test("moves a copied component to the shared import of its own kit when another upgraded kit stays on the old version", () => {
    const { site, kitA, kitB, designSystem1, designSystem2 } =
      setupKitsSharingDesignSystem();
    // The project lists kit A first, and kit A 2.0.0 still imports Design
    // System 1.0.0.
    kitA.v2.site.projectDependencies = [designSystem1.dep];

    upgradeProjectDeps(site, [
      { oldDep: kitA.v1, newDep: kitA.v2 },
      { oldDep: kitB.v1, newDep: kitB.v2 },
    ]);

    expect(getImportNames(site)).toEqual([
      "kit-a 2.0.0",
      "kit-b 2.0.0",
      "design-system 2.0.0",
    ]);
    expectPickerCopyUses(site, designSystem2);
  });

  test("also copies a component that the new version of the shared import removed", () => {
    const { site, kitA, kitB, designSystem2 } = setupKitsSharingDesignSystem();
    designSystem2.dep.site.components = [];

    upgradeProjectDeps(site, [
      { oldDep: kitA.v1, newDep: kitA.v2 },
      { oldDep: kitB.v1, newDep: kitB.v2 },
    ]);

    expectPickerCopyUses(site, {
      switchComp: ensure(
        site.components.find((c) => c.name === "Switch"),
        "Switch should be copied",
      ),
      chevron: designSystem2.chevron,
    });
  });
});

// Like a real publish, keeps the uuids of unchanged objects.
function release(dep: ProjectDependency, version: string) {
  const bundler = new Bundler();
  const next = ensureKnownProjectDependency(
    bundler.unbundle(
      jsonClone(bundler.bundle(dep, `kit-${dep.version}`, "")),
      `kit-${version}`,
    ),
  );
  next.version = version;
  return next;
}

// Kit Intro has `x` and `y`, and the page's instance sets both. They are props
// with values, or with `slots`, slots showing their empty default content.
function setupKitRelease(
  editKit?: (kit2: ProjectDependency) => void,
  { slots = false }: { slots?: boolean } = {},
) {
  const kitSite = createSite();
  const kitMgr = new TplMgr({ site: kitSite });
  const intro = kitMgr.addComponent({
    name: "Intro",
    type: ComponentType.Plain,
  });
  if (slots) {
    const slotParams = [mkSlotParam("x"), mkSlotParam("y")];
    intro.params = [...intro.params, ...slotParams];
    slotParams.forEach((param) => $$$(intro.tplTree).append(mkSlot(param)));
  } else {
    intro.params = [...intro.params, mkProp("x"), mkProp("y")];
  }
  const kit1 = new ProjectDependency({
    name: "Kit",
    pkgId: "kit-pkg-id",
    projectId: "kit-project-id",
    version: "1.0.0",
    uuid: "kit-dep-uuid",
    site: kitSite,
  });
  const kit2 = release(kit1, "2.0.0");
  editKit?.(kit2);

  const site = createSite({ projectDependencies: [kit1] });
  const mgr = new TplMgr({ site });
  const page = mgr.addComponent({
    name: "Page",
    type: ComponentType.Page,
  });
  const instance = mkTplComponentX({
    name: "intro",
    component: intro,
    baseVariant: getBaseVariant(page),
  });
  $$$(page.tplTree).append(instance);
  if (slots) {
    fillVirtualSlotContents(mgr, instance);
  } else {
    instance.vsettings[0].args = intro.params.map(
      (param) => new Arg({ param, expr: codeLit(param.variable.name) }),
    );
  }
  site.components.forEach((c) => {
    trackComponentRoot(c);
    trackComponentSite(c, site);
  });
  const [x, y] = intro.params;
  return { site, instance, kit1, kit2, x, y };
}

function mkProp(name: string) {
  return mkParam({ name, type: typeFactory.text(), paramType: "prop" });
}

function mkSlotParam(name: string) {
  return mkParam({ name, type: typeFactory.renderable(), paramType: "slot" });
}

function findIntro(dep: ProjectDependency) {
  return ensure(
    dep.site.components.find((c) => c.name === "Intro"),
    "Missing Intro",
  );
}

function findParam(component: Component, name: string) {
  return ensure(
    component.params.find((p) => p.variable.name === name),
    `Missing ${name}`,
  );
}

// 2.0.0 deletes `y` and renames `x` to `y`.
function renameXOntoY(kit2: ProjectDependency) {
  const intro = findIntro(kit2);
  getTplSlots(intro)
    .filter((slot) => slot.param.variable.name === "y")
    .forEach((slot) => $$$(slot).remove({ deep: true }));
  intro.params = intro.params.filter((p) => p.variable.name !== "y");
  findParam(intro, "x").variable.name = "y";
}

describe("getOldToNewDepMap", () => {
  test("matches a renamed param by its variable uuid, and a param made again by its name", () => {
    const { kit1, kit2, x, y } = setupKitRelease((dep) => {
      const intro = findIntro(dep);
      findParam(intro, "x").variable.name = "renamedX";
      intro.params = [
        ...intro.params.filter((p) => p.variable.name !== "y"),
        mkProp("y"),
      ];
    });

    const oldToNew = getOldToNewDepMap(kit1, kit2);
    expect(oldToNew.components.get(findIntro(kit1))).toBe(findIntro(kit2));
    expect(oldToNew.params.get(x)).toBe(findParam(findIntro(kit2), "renamedX"));
    expect(oldToNew.params.get(y)).toBe(findParam(findIntro(kit2), "y"));
  });

  test("maps a param to null when the release gives its name to a renamed param", () => {
    const { kit1, kit2, x, y } = setupKitRelease(renameXOntoY);

    const oldToNew = getOldToNewDepMap(kit1, kit2);
    expect(oldToNew.params.get(x)).toBe(findParam(findIntro(kit2), "y"));
    expect(oldToNew.params.get(y)).toBeNull();
  });

  test("maps a deleted component and its params to null", () => {
    const { kit1, kit2, x } = setupKitRelease((dep) => {
      dep.site.components = dep.site.components.filter(
        (c) => c.name !== "Intro",
      );
    });

    const oldToNew = getOldToNewDepMap(kit1, kit2);
    expect(oldToNew.components.get(findIntro(kit1))).toBeNull();
    expect(oldToNew.params.get(x)).toBeNull();
  });
});

describe("upgradeProjectDeps with removed custom functions", () => {
  const mkFunc = (importName: string) =>
    new CustomFunction({
      importName,
      importPath: "@plasmicpkgs/fetch",
      defaultExport: false,
      namespace: null,
      displayName: null,
      params: [typeFactory.arg("url", typeFactory.text())],
      isQuery: true,
      isMutation: false,
    });
  const mkDep = (
    version: string,
    customFunctions: CustomFunction[],
    hostless = true,
  ) =>
    new ProjectDependency({
      name: "Lib",
      pkgId: "lib-pkg-id",
      projectId: "lib-project-id",
      version,
      uuid: mkShortId(),
      site: createSite({
        customFunctions,
        hostLessPackageInfo: hostless
          ? new HostLessPackageInfo({
              name: "test-library",
              npmPkg: [],
              cssImport: [],
              deps: [],
              registerCalls: [],
              minimumReactVersion: null,
            })
          : null,
      }),
    });

  async function syncWithoutHostFunctions(site: Site) {
    const registry = new CodeComponentsRegistry(globalThis, {});
    vi.spyOn(registry, "getRegisteredFunctionsMap").mockReturnValue(new Map());
    const onUpdatedCustomFunctions = vi.fn();
    const result = await _testonly.upsertRegisteredFunctions(
      {
        site,
        codeComponentsRegistry: registry,
        change: async (f) => f(),
        getRootSubReact: () => React,
        tplMgr: () => new TplMgr({ site }),
        getPlumeSite: () => undefined,
      },
      {
        onMissingCodeComponents: async () => ok(),
        onInvalidReactVersion: async () => ok(),
        onInvalidComponentImportNames: vi.fn(),
        onStaleProps: async () => false,
        onNewDefaultComponents: vi.fn(),
        onSchemaToTplWarnings: vi.fn(),
        onSchemaToTplError: vi.fn(),
        onInvalidJsonForDefaultValue: vi.fn(),
        onUpdatedCustomFunctions,
      },
    );
    expect(result.isOk()).toBe(true);
    expect(onUpdatedCustomFunctions).not.toHaveBeenCalled();
  }

  function setup() {
    const queried = mkFunc("queried");
    const inCode = mkFunc("inCode");
    const unused = mkFunc("unused");
    const oldDep = mkDep("1.0.0", [queried, inCode, unused]);
    const op = new CustomFunctionExpr({
      func: queried,
      args: [
        new FunctionArg({
          uuid: mkShortId(),
          argType: queried.params[0],
          expr: customCode('"a"'),
        }),
      ],
    });
    const page = mkComponent({
      name: "Comp",
      type: ComponentType.Plain,
      tplTree: mkTplTagX("div"),
    });
    page.serverQueries = [
      mkServerQuery("fnQuery", op),
      mkServerQuery("codeQuery", customCode("($$.inCode())")),
    ];
    const site = createSite({ projectDependencies: [oldDep] });
    site.components = [page];
    return { site, oldDep, page, op };
  }

  it("keeps used functions as local copies and their queries pointing at them", () => {
    const { site, oldDep, page, op } = setup();
    upgradeProjectDeps(site, [{ oldDep, newDep: mkDep("2.0.0", []) }]);
    expect(site.customFunctions.map((f) => f.importName)).toEqual([
      "queried",
      "inCode",
    ]);
    const [localFunc] = site.customFunctions;
    expect(page.serverQueries[0].op).toBe(op);
    expect(op.func).toBe(localFunc);
    expect(op.args[0].argType).toBe(localFunc.params[0]);
  });

  it.each([false, true])(
    "preserves functions against the whole batch (dependent first: %s)",
    (dependentFirst) => {
      const { site, oldDep, page, op } = setup();
      const dependent = new ProjectDependency({
        name: "Dependent",
        pkgId: "dependent",
        projectId: "dependent",
        uuid: mkShortId(),
        version: "1.0.0",
        site: createSite({ projectDependencies: [oldDep] }),
      });
      const removed = mkDep("2.0.0", []);
      const nextDependent = new ProjectDependency({
        name: "Dependent",
        pkgId: "dependent",
        projectId: "dependent",
        uuid: mkShortId(),
        version: "2.0.0",
        site: createSite({ projectDependencies: [removed] }),
      });
      site.projectDependencies = [...site.projectDependencies, dependent];
      const batch = [
        { oldDep, newDep: removed },
        { oldDep: dependent, newDep: nextDependent },
      ];
      upgradeProjectDeps(site, dependentFirst ? batch.reverse() : batch);
      expect(site.customFunctions.map((f) => f.importName)).toEqual([
        "queried",
        "inCode",
      ]);
      expect(op.func).toBe(site.customFunctions[0]);
      expect(op.args[0].argType).toBe(op.func.params[0]);

      const restored = mkFunc("queried");
      restored.params = [
        typeFactory.arg("limit", typeFactory.num()),
        ...restored.params,
      ];
      upgradeProjectDeps(site, [
        {
          oldDep: removed,
          newDep: mkDep("3.0.0", [restored, mkFunc("inCode")]),
        },
      ]);
      rebindRestoredFunctions(site, new Map());
      expect(op.func).toBe(restored);
      expect(op.args[0].argType).toBe(restored.params[1]);
      expect(
        getCustomFunctionParams(
          op,
          {},
          { projectFlags: DEVFLAGS, component: page, inStudio: true },
        ),
      ).toEqual([undefined, "a"]);
    },
  );

  it("reuses a local function with the same id", () => {
    const { site, oldDep, op } = setup();
    const existing = mkFunc("queried");
    site.customFunctions = [existing];
    upgradeProjectDeps(site, [{ oldDep, newDep: mkDep("2.0.0", []) }]);
    expect(op.func).toBe(existing);
    expect(site.customFunctions.map((f) => f.importName)).toEqual([
      "queried",
      "inCode",
    ]);
  });

  it("rebinds preserved functions during sync when restored with a changed signature", async () => {
    const { site, oldDep, page, op } = setup();
    const codeQuery = page.serverQueries[1].op;
    const removed = mkDep("2.0.0", []);
    const obsolete = typeFactory.arg("obsolete", typeFactory.text());
    const count = typeFactory.arg("count", typeFactory.num());
    op.func.params = [...op.func.params, obsolete, count];
    op.args = [
      ...op.args,
      new FunctionArg({
        uuid: mkShortId(),
        argType: obsolete,
        expr: codeLit("old"),
      }),
      new FunctionArg({
        uuid: mkShortId(),
        argType: count,
        expr: codeLit(7),
      }),
    ];
    upgradeProjectDeps(site, [{ oldDep, newDep: removed }]);
    const stillRemoved = mkDep("3.0.0", []);
    upgradeProjectDeps(site, [{ oldDep: removed, newDep: stillRemoved }]);

    const restored = mkFunc("queried");
    restored.params = [
      typeFactory.arg("count", typeFactory.num()),
      restored.params[0],
      typeFactory.arg("added", typeFactory.text()),
    ];
    const restoredCode = mkFunc("inCode");
    const newDep = mkDep("4.0.0", [restored, restoredCode]);
    const preserved = op.func;
    upgradeProjectDeps(site, [{ oldDep: stillRemoved, newDep }]);
    expect(op.func).toBe(preserved);
    expect(op.args).toHaveLength(3);
    await syncWithoutHostFunctions(site);

    expect(site.customFunctions).toEqual([]);
    expect(
      allCustomFunctions(site).map(({ customFunction }) => customFunction),
    ).toEqual([restored, restoredCode]);
    expect(op.func).toBe(restored);
    expect(op.args).toHaveLength(2);
    expect(op.args[0].argType).toBe(restored.params[1]);
    expect(op.args[1].argType).toBe(restored.params[0]);
    expect(
      getCustomFunctionParams(
        op,
        {},
        { projectFlags: DEVFLAGS, component: page, inStudio: true },
      ),
    ).toEqual([7, "a", undefined]);
    expect(page.serverQueries[1].op).toBe(codeQuery);

    const removedAgain = mkDep("5.0.0", []);
    upgradeProjectDeps(site, [{ oldDep: newDep, newDep: removedAgain }]);
    expect(op.func).toBe(site.customFunctions[0]);
    expect(op.args[0].argType).toBe(op.func.params[1]);
  });

  it.each(["matching import", "importPath", "defaultExport"] as const)(
    "preserves a same-id local function (%s)",
    (field) => {
      const { site, oldDep, page } = setup();
      const local = mkFunc("queried");
      if (field === "importPath") {
        local.importPath = "./my-functions";
      } else if (field === "defaultExport") {
        local.defaultExport = true;
      }
      local.params = [typeFactory.arg("token", typeFactory.text())];
      const op = new CustomFunctionExpr({
        func: local,
        args: [
          new FunctionArg({
            uuid: mkShortId(),
            argType: local.params[0],
            expr: codeLit("secret"),
          }),
        ],
      });
      site.customFunctions = [local];
      page.serverQueries = [mkServerQuery("localQuery", op)];
      const arg = op.args[0];
      upgradeProjectDeps(site, [
        {
          oldDep,
          newDep: mkDep("1.0.1", [mkFunc("queried"), mkFunc("inCode")]),
        },
      ]);
      expect(site.customFunctions).toEqual([local]);
      expect(op.func).toBe(local);
      expect(op.args).toEqual([arg]);
      expect(arg.argType).toBe(local.params[0]);
    },
  );

  it.each(["tag", "local component", "removed component"])(
    "rebinds handlers on a %s through upgrade, removal, and restoration",
    async (kind) => {
      const { site, oldDep, page, op } = setup();
      page.serverQueries = [];
      const handler = new EventHandler({ interactions: [] });
      handler.interactions = [
        new Interaction({
          uuid: mkShortId(),
          interactionName: "Call function",
          actionName: "customFunctionOp",
          conditionalMode: "always",
          condExpr: null,
          parent: handler,
          args: [new NameArg({ name: "customFunctionOp", expr: op })],
        }),
      ];
      const button = mkComponent({
        name: "Button",
        type: ComponentType.Plain,
        tplTree: (baseVariant) =>
          mkTplTagX("button", {
            baseVariant,
            attrs: { onClick: handler },
          }),
      });
      if (kind === "tag") {
        site.components = [button];
      } else if (kind === "local component") {
        const param = mkParam({
          name: "onClick",
          type: typeFactory.func(),
          paramType: "prop",
        });
        button.params = [param];
        button.tplTree.vsettings[0].attrs = {};
        page.tplTree = mkTplComponentX({
          component: button,
          baseVariant: getBaseVariant(page),
          args: [new Arg({ param, expr: handler })],
        });
        site.components = [page, button];
      } else {
        oldDep.site.components = [button];
        page.tplTree = mkTplComponentX({
          component: button,
          baseVariant: getBaseVariant(page),
        });
      }
      const kept = mkFunc("queried");
      kept.params = [
        typeFactory.arg("added", typeFactory.text()),
        kept.params[0],
      ];
      const next = mkDep("1.1.0", [kept]);
      upgradeProjectDeps(site, [{ oldDep, newDep: next }]);
      // A removed dependency component is cloned, including its handler.
      const calls = site.components
        .flatMap((c) =>
          flattenTpls(c.tplTree).flatMap((tpl) => findExprsInNode(tpl)),
        )
        .map(({ expr }) => expr)
        .filter(isKnownCustomFunctionExpr);
      expect(calls).toHaveLength(1);
      const call = calls[0];
      expect(call.func).toBe(kept);
      expect(call.args[0].argType).toBe(kept.params[1]);
      expect(
        getCustomFunctionParams(
          call,
          {},
          {
            projectFlags: DEVFLAGS,
            component: page,
            inStudio: true,
          },
        ),
      ).toEqual([undefined, "a"]);
      const removed = mkDep("2.0.0", []);
      upgradeProjectDeps(site, [{ oldDep: next, newDep: removed }]);
      expect(call.func).toBe(site.customFunctions[0]);
      expect(call.args[0].argType).toBe(call.func.params[1]);
      const restored = mkFunc("queried");
      upgradeProjectDeps(site, [
        { oldDep: removed, newDep: mkDep("3.0.0", [restored]) },
      ]);
      await syncWithoutHostFunctions(site);
      expect(site.customFunctions).toEqual([]);
      expect(call.func).toBe(restored);
      expect(call.args[0].argType).toBe(restored.params[0]);
    },
  );

  it("rebinds restored functions without a sync, keeping registered ones", () => {
    const { site, oldDep, page, op } = setup();
    op.func.params = [
      ...op.func.params,
      typeFactory.arg("count", typeFactory.num()),
    ];
    op.args = [
      ...op.args,
      new FunctionArg({
        uuid: mkShortId(),
        argType: op.func.params[1],
        expr: codeLit(7),
      }),
    ];
    const removed = mkDep("2.0.0", []);
    upgradeProjectDeps(site, [{ oldDep, newDep: removed }]);
    const restored = mkFunc("queried");
    restored.params = [
      typeFactory.arg("count", typeFactory.num()),
      restored.params[0],
    ];
    upgradeProjectDeps(site, [
      {
        oldDep: removed,
        newDep: mkDep("3.0.0", [restored, mkFunc("inCode")]),
      },
    ]);
    const params = () =>
      getCustomFunctionParams(
        op,
        {},
        { projectFlags: DEVFLAGS, component: page, inStudio: true },
      );
    expect(params()).toEqual(["a", 7]);

    const local = op.func;
    const registration = {
      function: () => {},
      meta: { name: "queried", importPath: local.importPath },
    };
    rebindRestoredFunctions(
      site,
      new Map([[customFunctionId(local), registration]]),
    );
    expect(op.func).toBe(local);

    rebindRestoredFunctions(site, new Map());
    expect(op.func).toBe(restored);
    expect(params()).toEqual([7, "a"]);
    expect(site.customFunctions).toEqual([]);
  });

  function setupRemovedComponents() {
    const func = mkFunc("queried");
    const mkPlain = (name: string) =>
      mkComponent({
        name,
        type: ComponentType.Plain,
        tplTree: mkTplTagX("div"),
      });
    const inner = mkPlain("Inner");
    const op = new CustomFunctionExpr({ func, args: [] });
    inner.serverQueries = [mkServerQuery("fnQuery", op)];
    const outer = mkPlain("Outer");
    outer.tplTree = mkTplComponentX({
      component: inner,
      baseVariant: getBaseVariant(outer),
    });
    const oldDep = mkDep("1.0.0", [func], false);
    oldDep.site.components = [outer, inner];
    oldDep.site.components.forEach((c) => {
      trackComponentRoot(c);
      trackComponentSite(c, oldDep.site);
    });
    const page = mkPlain("Page");
    const site = createSite({ projectDependencies: [oldDep] });
    site.components = [page];
    return { site, oldDep, page, outer };
  }

  it("does not copy functions used only by components the site doesn't clone", () => {
    const { site, oldDep } = setupRemovedComponents();
    upgradeProjectDeps(site, [{ oldDep, newDep: mkDep("2.0.0", []) }]);
    expect(site.customFunctions).toEqual([]);
    expect(site.components.map((c) => c.name)).toEqual(["Page"]);
  });

  it("copies functions used by transitively cloned components", () => {
    const { site, oldDep, page, outer } = setupRemovedComponents();
    page.tplTree = mkTplComponentX({
      component: outer,
      baseVariant: getBaseVariant(page),
    });
    trackComponentRoot(page);
    trackComponentSite(page, site);
    upgradeProjectDeps(site, [{ oldDep, newDep: mkDep("2.0.0", []) }]);
    expect(site.customFunctions.map((f) => f.importName)).toEqual(["queried"]);
    const inner = ensure(
      site.components.find((c) => c.name === "Inner"),
      "Inner should be cloned",
    );
    const op = inner.serverQueries[0].op as CustomFunctionExpr;
    expect(op.func).toBe(site.customFunctions[0]);
  });

  it.each(["another dependency", "the new version's dependency"])(
    "binds to a removed function still provided by %s",
    (provider) => {
      const { site, oldDep, op } = setup();
      const moved = mkFunc("queried");
      const lib = new ProjectDependency({
        name: "Other",
        pkgId: "other-pkg-id",
        projectId: "other-project-id",
        version: "1.0.0",
        uuid: mkShortId(),
        site: createSite({ customFunctions: [moved, mkFunc("inCode")] }),
      });
      const newDep = mkDep("2.0.0", []);
      if (provider === "another dependency") {
        site.projectDependencies = [...site.projectDependencies, lib];
      } else {
        newDep.site.projectDependencies = [lib];
      }
      upgradeProjectDeps(site, [{ oldDep, newDep }]);
      expect(site.customFunctions).toEqual([]);
      expect(op.func).toBe(moved);
    },
  );

  it("rebinds handlers in param defaults", () => {
    const { site, oldDep, page, op } = setup();
    page.serverQueries = [];
    const handler = new EventHandler({ interactions: [] });
    handler.interactions = [
      new Interaction({
        uuid: mkShortId(),
        interactionName: "Call function",
        actionName: "customFunctionOp",
        conditionalMode: "always",
        condExpr: null,
        parent: handler,
        args: [new NameArg({ name: "customFunctionOp", expr: op })],
      }),
    ];
    page.params = [
      mkParam({
        name: "onAction",
        type: typeFactory.func(),
        paramType: "prop",
        defaultExpr: handler,
      }),
    ];
    upgradeProjectDeps(site, [{ oldDep, newDep: mkDep("2.0.0", []) }]);
    expect(op.func).toBe(site.customFunctions[0]);
  });

  it("does not copy functions the new version still has", () => {
    const { site, oldDep, op } = setup();
    const kept = mkFunc("queried");
    const newDep = mkDep("2.0.0", [kept, mkFunc("inCode")]);
    upgradeProjectDeps(site, [{ oldDep, newDep }]);
    expect(op.func).toBe(kept);
    expect(site.customFunctions).toEqual([]);
  });
});

describe("getDependenciesWithReferencedCss", () => {
  const mkDep = (name: string, site: Site): ProjectDependency =>
    new ProjectDependency({
      name,
      pkgId: `${name}-pkg`,
      projectId: `${name}-project`,
      version: "0.0.1",
      uuid: `${name}-uuid`,
      site,
    });

  const mkToken = (name: string, uuid: string, value: string): StyleToken =>
    new StyleToken({
      name,
      type: "Color",
      uuid,
      value,
      variantedValues: [],
      isRegistered: false,
      regKey: null,
    });

  test("includes deps whose tokens the project CSS references, excludes the rest", () => {
    const depToken = mkToken("DepColor", "dep-color", "#fff");
    const usedDep = mkDep("UsedDep", createSite({ styleTokens: [depToken] }));
    const unusedDep = mkDep(
      "UnusedDep",
      createSite({ styleTokens: [mkToken("Other", "other", "#000")] }),
    );

    // A local token references the used dep's token.
    const localToken = mkToken("Local", "local", mkTokenRef(depToken));

    const site = createSite({
      projectDependencies: [usedDep, unusedDep],
      styleTokens: [localToken],
    });

    expect(
      getDependenciesWithReferencedCss(site, []).map((d) => d.name),
    ).toEqual(["UsedDep"]);
  });

  test("returns no deps when nothing references them", () => {
    const dep = mkDep(
      "Dep",
      createSite({ styleTokens: [mkToken("DepColor", "dep-color", "#fff")] }),
    );
    const site = createSite({
      projectDependencies: [dep],
      styleTokens: [mkToken("Local", "local", "#000")],
    });

    expect(getDependenciesWithReferencedCss(site, [])).toEqual([]);
  });

  test("includes deps referenced by the site's token overrides", () => {
    const depToken = mkToken("DepColor", "dep-color", "#fff");
    const dep = mkDep("Dep", createSite({ styleTokens: [depToken] }));

    const localToken = mkToken("Local", "local", "#000");
    const site = createSite({
      projectDependencies: [dep],
      styleTokens: [localToken],
      styleTokenOverrides: [
        new StyleTokenOverride({
          token: localToken,
          value: mkTokenRef(depToken),
          variantedValues: [],
        }),
      ],
    });

    expect(
      getDependenciesWithReferencedCss(site, []).map((d) => d.name),
    ).toEqual(["Dep"]);
  });

  test("follows transitive references through a reachable dependency's own CSS", () => {
    const depBToken = mkToken("BColor", "b-color", "#abc");
    const depB = mkDep("DepB", createSite({ styleTokens: [depBToken] }));

    // depA depends on depB; one of depA's own tokens references depB's token.
    const depAUsedToken = mkToken("AColor", "a-color", "#def");
    const depAChainToken = mkToken("AChain", "a-chain", mkTokenRef(depBToken));
    const depA = mkDep(
      "DepA",
      createSite({
        projectDependencies: [depB],
        styleTokens: [depAUsedToken, depAChainToken],
      }),
    );

    // The site references only depA's non-chain token; depB is reachable only
    // through depA's own CSS.
    const localToken = mkToken("Local", "local", mkTokenRef(depAUsedToken));
    const site = createSite({
      projectDependencies: [depA],
      styleTokens: [localToken],
    });

    expect(
      getDependenciesWithReferencedCss(site, [])
        .map((d) => d.name)
        .sort(),
    ).toEqual(["DepA", "DepB"]);
  });
});
