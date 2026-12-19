import { ProjectId } from "@/wab/shared/ApiSchema";
import { makeTestExportOpts } from "@/wab/shared/codegen/__testonly__/codegen-tests-util";
import { exportProjectConfig } from "@/wab/shared/codegen/react-p";
import {
  exportSiteComponents,
  getCodeComponentsUsedByExport,
  getSiteComponentsToExport,
} from "@/wab/shared/codegen/react-p/gen-site-bundle";
import { ExportOpts } from "@/wab/shared/codegen/types";
import {
  CodeComponent,
  ComponentType,
  mkComponent,
} from "@/wab/shared/core/components";
import { createSite } from "@/wab/shared/core/sites";
import {
  deepTrackComponents,
  mkTplComponentX,
  mkTplInlinedText,
  mkTplTagX,
} from "@/wab/shared/core/tpls";
import { DEVFLAGS } from "@/wab/shared/devflags";
import { CodeComponentMeta } from "@/wab/shared/model/classes";

function mkCodeComponent(name: string) {
  return mkComponent({
    name,
    type: ComponentType.Code,
    tplTree: mkTplTagX("div"),
    codeComponentMeta: {
      importPath: "./components",
      importName: null,
      defaultExport: false,
    } as CodeComponentMeta,
  }) as CodeComponent;
}

function mkComponentUsing(name: string, codeComponent: CodeComponent) {
  return mkComponent({
    name,
    type: ComponentType.Plain,
    tplTree: (baseVariant) =>
      mkTplComponentX({ component: codeComponent, baseVariant }),
  });
}

describe("getCodeComponentsUsedByExport", () => {
  it("limits partial exports to the selected component dependency closure", () => {
    const site = createSite();
    const selectedCodeComponent = mkCodeComponent("SelectedCodeComponent");
    const unrelatedCodeComponent = mkCodeComponent("Invalid component name");
    const selectedComponent = mkComponentUsing(
      "SelectedComponent",
      selectedCodeComponent,
    );
    const unrelatedComponent = mkComponentUsing(
      "UnrelatedComponent",
      unrelatedCodeComponent,
    );
    site.components = [
      ...site.components,
      selectedComponent,
      unrelatedComponent,
      selectedCodeComponent,
      unrelatedCodeComponent,
    ];

    const components = getSiteComponentsToExport(site, {
      componentIdOrNames: [selectedComponent.uuid],
      componentExportOpts: {
        codeComponentStubs: false,
        hostLessComponentsConfig: "package",
      },
      includePages: true,
    });

    expect(components).toEqual([selectedComponent]);
    expect(getCodeComponentsUsedByExport(site, components)).toEqual([
      selectedCodeComponent,
    ]);
  });
});

it.each(["plain", "blackbox"] as const)(
  "keeps project CSS and %s text in sync when reusing export options",
  (scheme) => {
    const opts = Object.freeze({
      ...makeTestExportOpts(),
      relPathFromImplToManagedDir: "",
      relPathFromManagedToImplDir: undefined,
      whitespaceNormal: false,
    });
    const text = "first  line\nsecond";
    const allowlist = vi.spyOn(DEVFLAGS, "whitespaceNormalProjectIds", "get");
    onTestFinished(() => allowlist.mockRestore());
    allowlist.mockReturnValue(["listed"]);

    const exportText = (
      useWhitespaceNormal: boolean,
      exportOpts: ExportOpts = opts,
      projectId = "message",
    ) => {
      const component = mkComponent({
        name: "Message",
        type: ComponentType.Plain,
        tplTree: (base) => mkTplInlinedText(text, [base]),
      });
      const site = createSite({
        components: [component],
        flags: { useWhitespaceNormal },
      });
      deepTrackComponents(site);
      const projectConfig = exportProjectConfig(
        site,
        "Message",
        projectId as ProjectId,
        1,
        "",
        "latest",
        exportOpts,
      );
      const {
        componentBundles: [bundle],
      } = exportSiteComponents(site, {
        scheme,
        projectConfig,
        componentExportOpts: exportOpts,
        s3ImageLinks: {},
        imagesToFilter: new Set(),
        includePages: true,
        isPlasmicHosted: false,
        forceAllCsr: false,
      });
      if (scheme === "blackbox") {
        expect(bundle.skeletonModule).toContain("./PlasmicMessage");
      }
      return {
        css: projectConfig.cssRules,
        module:
          scheme === "plain" ? bundle.skeletonModule : bundle.renderModule,
      };
    };

    const normal = {
      css: expect.stringContaining("_white-space: normal"),
      module: expect.stringContaining("first &nbsp;line<br />\nsecond"),
    };
    expect(exportText(true)).toEqual(normal);
    expect(exportText(false)).toEqual({
      css: expect.stringContaining("_white-space: pre-wrap"),
      module: expect.stringContaining(JSON.stringify(text)),
    });
    expect(exportText(false, { ...opts, whitespaceNormal: true })).toEqual(
      normal,
    );
    expect(exportText(false, opts, "listed")).toEqual(normal);
  },
);
