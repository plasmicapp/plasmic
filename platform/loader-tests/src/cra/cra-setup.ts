import { getEnvVar, PNPM_CACHE_DIR } from "../env";
import { CraEnv, ProjectContext } from "../playwright-tests/setup-utils";
import {
  runCommand,
  uploadProject,
  waitUntilServerDown,
  waitUntilServerUp,
} from "../utils";
import { ExecaChildProcess } from "execa";
import fs from "fs";
import { copySync } from "fs-extra";
import getPort from "get-port";
import path from "path";
import tmp from "tmp";

export interface CraContext {
  projectId: string;
  projectToken: string;
  tmpdir: string;
  tmpdirCleanup: () => void;
  server: ExecaChildProcess;
  host: string;
}

export async function setupCra(opts: {
  bundleFile: string;
  projectName: string;
  template?: string;
  reactVersion?: string;
  loaderReactVersion?: string;
}): Promise<CraContext> {
  const { bundleFile, projectName } = opts;
  const { projectId, projectToken } = await uploadProject(
    bundleFile,
    projectName,
  );
  const { name: tmpdir, removeCallback: tmpdirCleanup } = tmp.dirSync({
    unsafeCleanup: true,
  });

  console.log("tmpdir", tmpdir);
  const { server, host } = await setupCraServer(
    { projectId, projectToken },
    {
      type: "cra",
      template: opts.template,
      reactVersion: opts.reactVersion,
      loaderReactVersion: opts.loaderReactVersion,
    },
    tmpdir,
  );

  return {
    projectId,
    projectToken,
    tmpdir,
    tmpdirCleanup,
    server,
    host,
  };
}

export async function teardownCra(ctx: CraContext) {
  const { tmpdirCleanup } = ctx;
  await teardownCraServer(ctx);
  tmpdirCleanup();
}

export async function setupCraServer(
  project: ProjectContext,
  env: CraEnv,
  tmpdir: string,
) {
  // Limit concurrency to avoid Verdaccio overload. Reducing CI workers is another option.
  // pnpm 12 accepts these settings as flags on some commands only (`update`
  // rejects --network-concurrency), but as --config.<key> on every command.
  const pnpmCiFlags = `--store-dir "${PNPM_CACHE_DIR}" --config.network-concurrency=8 --config.fetch-retries=5`;
  const template = env.template ?? "template";
  const reactVersion = env.reactVersion ?? "18";
  const templateDir = path.resolve(path.join(__dirname, template));
  copySync(templateDir, tmpdir, { recursive: true });

  const npmRegistry = getEnvVar("NPM_CONFIG_REGISTRY");
  const pnpmOptions = {
    dir: tmpdir,
    env: { PNPM_HOME: PNPM_CACHE_DIR, npm_config_registry: npmRegistry },
  };

  await runCommand(
    `pnpm install --frozen-lockfile ${pnpmCiFlags}`,
    pnpmOptions,
  );

  const updatePackages = [
    `@plasmicapp/loader-react@${env.loaderReactVersion ?? "latest"}`,
  ];
  updatePackages.push(
    `react@${reactVersion}`,
    `react-dom@${reactVersion}`,
    `@types/react@${reactVersion}`,
    `@types/react-dom@${reactVersion}`,
  );

  await runCommand(
    `pnpm update ${updatePackages.join(" ")} ${pnpmCiFlags}`,
    pnpmOptions,
  );

  const codegenHost = getEnvVar("WAB_HOST");
  fs.writeFileSync(
    path.join(tmpdir, "src", "config.json"),
    JSON.stringify({
      projects: [
        {
          id: project.projectId,
          token: project.projectToken,
        },
      ],
      host: codegenHost,
    }),
  );

  const port = await getPort();

  await runCommand(`pnpm run build`, {
    dir: tmpdir,
    env: {
      SKIP_PREFLIGHT_CHECK: "true",
      NODE_OPTIONS: "--openssl-legacy-provider",
    },
  });
  const server = runCommand(`./node_modules/.bin/serve -s build -l ${port}`, {
    dir: tmpdir,
    output: "inherit",
    noExit: true,
  });
  const host = `http://localhost:${port}`;
  console.log(`Starting create-react-app at ${host} (pid ${server.pid})`);
  await waitUntilServerUp(host, { process: server });
  console.log(`Started creact-react-app server at ${host} (pid ${server.pid})`);

  return {
    server,
    host,
  };
}

export async function teardownCraServer(ctx: {
  server: ExecaChildProcess;
  host: string;
}) {
  const { server, host } = ctx;
  console.log(
    `Tearing down create-react-app at ${host} (pid ${server.pid})...`,
  );
  server.kill("SIGINT");

  try {
    await waitUntilServerDown(host, { maxTimeout: 60000 });
  } catch {
    throw new Error(`Failed to shut down create-react-app server`);
  }
}
