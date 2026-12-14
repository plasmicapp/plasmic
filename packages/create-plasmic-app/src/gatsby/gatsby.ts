import { spawnOrFail } from "../utils/cmd-utils";
import { installCodegenDeps, runCodegenSync } from "../utils/codegen";
import {
  deleteGlob,
  generateWelcomePage,
  getPlasmicConfig,
} from "../utils/file-utils";
import { ensure } from "../utils/lang-utils";
import {
  initHoistedPnpmProject,
  initYarnBerryProject,
  installUpgrade,
} from "../utils/npm-utils";
import { CPAStrategy } from "../utils/strategy";
import {
  GATSBY_404,
  GATSBY_SSR_CONFIG,
  makeGatsbyConfig,
  makeGatsbyDefaultPage,
  makeGatsbyHostPage,
  makeGatsbyNode,
  makeGatsbyPlasmicInit,
  wrapAppRootForCodegen,
} from "./template";
import { existsSync, promises as fs } from "fs";
import path from "path";

export const GATSBY_TEMPLATES = {
  js: `https://github.com/gatsbyjs/gatsby-starter-minimal.git`,
  ts: `https://github.com/gatsbyjs/gatsby-starter-minimal-ts.git`,
};

export const gatsbyStrategy: CPAStrategy = {
  create: async (args) => {
    const { projectPath, projectId, template, jsOrTs, packageManager } = args;
    if (template) {
      console.log(
        `Warning: Ignoring template '${template}' (argument is not supported by Gatsby).`,
      );
    }
    const gatsbyTemplate = GATSBY_TEMPLATES[jsOrTs];
    const createCommand = `git clone ${gatsbyTemplate} ${projectPath} --recursive --depth 1 --quiet`;
    await spawnOrFail(`${createCommand}`);
    await fs.rm(path.join(projectPath, ".git"), { recursive: true });
    await fs.rm(path.join(projectPath, "LICENSE"), { force: true });

    // Rename before installing; Yarn Berry rejects `yarn run` once the lockfile's
    // workspace name no longer matches package.json
    const packageJsonPath = path.join(projectPath, "package.json");
    const packageJsonObject = JSON.parse(
      await fs.readFile(packageJsonPath, "utf8"),
    );
    packageJsonObject.name = path.basename(projectPath);
    packageJsonObject.description = `Plasmic app for ${projectId}`;
    delete packageJsonObject.license;
    delete packageJsonObject.author;
    await fs.writeFile(
      packageJsonPath,
      JSON.stringify(packageJsonObject, null, 2),
    );

    if (packageManager === "yarn2") {
      await initYarnBerryProject(projectPath);
    } else if (packageManager === "pnpm") {
      // Gatsby's .cache imports transitive dependencies from the app root.
      await initHoistedPnpmProject(projectPath);
    }

    // Preserve the starter's dependency versions. Fresh resolutions can break
    // Gatsby's TypeScript compiler through Parcel's JSON parser.
    const lockfile = path.join(projectPath, "package-lock.json");
    if (packageManager !== "npm" && existsSync(lockfile)) {
      if (packageManager === "pnpm") {
        await spawnOrFail("pnpm --ignore-workspace import", projectPath);
      }
      await fs.rm(lockfile);
    }
  },
  installDeps: async ({ projectPath, scheme, jsOrTs, packageManager }) => {
    const installedGatsby = await installUpgrade("gatsby@5", {
      workingDir: projectPath,
      packageManager,
    });
    const installedHelmet = await installUpgrade("react-helmet", {
      workingDir: projectPath,
      packageManager,
    });
    const installedHelmetTypes =
      jsOrTs === "js" ||
      (await installUpgrade("@types/react-helmet", {
        workingDir: projectPath,
        dev: true,
        packageManager,
      }));
    const installedHelmetPlugin = await installUpgrade(
      "gatsby-plugin-react-helmet",
      {
        workingDir: projectPath,
        packageManager,
      },
    );
    if (
      !installedGatsby ||
      !installedHelmet ||
      !installedHelmetPlugin ||
      !installedHelmetTypes
    ) {
      return false;
    }

    if (scheme === "loader") {
      return await installUpgrade("@plasmicapp/loader-gatsby", {
        workingDir: projectPath,
        packageManager,
      });
    } else {
      return await installCodegenDeps({ projectPath, packageManager });
    }
  },
  overwriteConfig: async (args) => {
    const { projectId, projectPath, projectApiToken, jsOrTs, scheme } = args;

    if (scheme === "loader") {
      const gatsbyConfigFile = path.join(
        projectPath,
        `gatsby-config.${jsOrTs}`,
      );
      await fs.writeFile(
        gatsbyConfigFile,
        makeGatsbyConfig(
          projectId,
          ensure(projectApiToken, "Missing projectApiToken"),
          jsOrTs,
        ),
      );
    }
  },
  generateFiles: async (args) => {
    // in gatsby we can delete all existing pages/components, since all pages are going
    // to be handled by templates/defaultPlasmicPage
    const {
      projectId,
      projectApiToken,
      projectPath,
      jsOrTs,
      scheme,
      packageManager,
    } = args;

    deleteGlob(path.join(projectPath, "src/@(pages|components|templates)/*.*"));

    // Create a very basic 404 page - `gatsby build` fails without it.
    await fs.writeFile(
      path.join(projectPath, `src/pages/404.${jsOrTs}`),
      GATSBY_404,
    );

    // Add plasmic-host page
    await fs.writeFile(
      path.join(projectPath, `src/pages/plasmic-host.${jsOrTs}x`),
      makeGatsbyHostPage({
        jsOrTs,
        scheme,
      }),
    );

    // gatsby-node implements onCreatePage to prefetch query data for SSG.
    // For codegen scheme, leave it empty.
    await fs.writeFile(
      path.join(projectPath, `gatsby-node.${jsOrTs}`),
      scheme === "loader" ? makeGatsbyNode(jsOrTs) : "",
    );

    // Updates `gatsby-ssr` to include script tag for preamble
    await fs.writeFile(
      path.join(projectPath, `gatsby-ssr.${jsOrTs}x`),
      GATSBY_SSR_CONFIG,
    );

    if (scheme === "loader") {
      await fs.writeFile(
        path.join(projectPath, `src/plasmic-init.${jsOrTs}`),
        makeGatsbyPlasmicInit(jsOrTs),
      );

      const templatesFolder = path.join(projectPath, "src/templates");
      if (!existsSync(templatesFolder)) {
        await fs.mkdir(templatesFolder);
      }
      const defaultPagePath = path.join(
        templatesFolder,
        `defaultPlasmicPage.${jsOrTs}x`,
      );
      await fs.writeFile(defaultPagePath, makeGatsbyDefaultPage(jsOrTs));
    } else {
      await runCodegenSync({
        projectId,
        projectApiToken,
        projectPath,
        packageManager,
      });

      // Special case: remove all Gatsby components (due to conflicting file names)
      const config = await getPlasmicConfig(projectPath, "gatsby", scheme);
      const plasmicFiles = config.projects
        .flatMap((p) => p.components)
        .map((c) => c.importSpec.modulePath);
      deleteGlob(path.join(projectPath, "src/@(pages|components)/*.*"), [
        // Files to ignore
        ...plasmicFiles.map((f) => path.basename(f)),
      ]);
      // Create a very basic 404 page - `gatsby build` fails without it.
      // We've deleted the components that the default 404 page depended
      // on, so
      await fs.writeFile(
        path.join(projectPath, `src/pages/404.${jsOrTs}x`),
        GATSBY_404,
      );

      // Make an index page if the project didn't have one.
      if (!plasmicFiles.find((f) => f.includes("/index."))) {
        await fs.writeFile(
          path.join(projectPath, `src/pages/index.${jsOrTs}x`),
          generateWelcomePage(config, "gatsby"),
        );
      }

      // Overwrite the wrapper files to wrap PlasmicRootProvider
      const wrapperContent = wrapAppRootForCodegen();
      const browserFilePath = path.join(
        projectPath,
        `gatsby-browser.${jsOrTs}x`,
      );
      await fs.writeFile(browserFilePath, wrapperContent);

      const ssrFilePath = path.join(projectPath, `gatsby-ssr.${jsOrTs}x`);
      await fs.writeFile(ssrFilePath, wrapperContent);
    }
  },
  build: async (args) => {
    const { npmRunCmd, projectPath } = args;
    // A recurrent problem is `Something went wrong installing the "sharp" module`
    // https://github.com/gatsbyjs/gatsby/issues/20957
    // This may be a local problem for each person, but maybe we can try to handle it
    // here
    await spawnOrFail(`${npmRunCmd} build`, projectPath);
  },
};
