const BACKEND_ONLY = process.env["PM2_BACKEND_ONLY"];
const WITH_HOSTING = process.env["PM2_WITH_HOSTING"];
const WITH_DEDICATED_CODEGEN = process.env["PM2_WITH_DEDICATED_CODEGEN"];
const WITH_ASSETS = process.env["PM2_WITH_ASSETS"];

function getCodegenHost() {
  if (process.env["CODEGEN_HOST"]) {
    return process.env["CODEGEN_HOST"];
  }
  return WITH_DEDICATED_CODEGEN
    ? "http://localhost:3008"
    : "http://localhost:3004";
}

function getPlasmicHostingApps() {
  if (!WITH_HOSTING) {
    return [];
  }
  return [
    {
      name: "codegen-backend",
      script: "pnpm",
      args: ["run-ts", "src/wab/server/codegen-backend.ts"],
      time: true,
      env: {
        BACKEND_PORT: 3008,
        CODEGEN_HOST: getCodegenHost(),
        INTEGRATIONS_HOST: "http://localhost:3003",
        REACT_APP_PUBLIC_URL: "http://localhost:3003",
        BYPASS_S3_CACHE: "1",
      },
      node_args: ["--max-old-space-size=2000"],
      interpreter: "none",
    },
  ];
}

function getAssetApps() {
  if (!WITH_ASSETS) {
    return [];
  }
  return [
    {
      name: "assets",
      script: "pnpm",
      args: ["run-ts", "src/wab/server/assets-backend.ts"],
      time: true,
      env: { BACKEND_PORT: 3011 },
      interpreter: "none",
    },
  ];
}

function getPlasmicCodegenApps() {
  if (!WITH_DEDICATED_CODEGEN) {
    return [];
  }
  return [
    {
      name: "codegen-hosting",
      cwd: "../codegen-hosting",
      exec_mode: "fork_mode",
      interpreter: "none",
      autorestart: false,
      time: true,
      node_args: ["--max-old-space-size=2000"],
      // codegen-hosting lives outside this repo and is still a yarn project.
      script: "yarn",
      args: ["dev"],
      env: {
        PORT: 3010,
        NEXT_PUBLIC_PLASMIC_HOST: "http://localhost:3003",
        FORCE_BABDGE: "false",
        REVALIDATE_PERIOD: 0,
        BADGE_PROJECT: "",
        BADGE_TOKEN: "",
      },
    },
  ];
}

module.exports = {
  apps: [
    {
      name: "backend",
      script: "pnpm",
      args: ["backend"],
      log_date_format: "HH:mm:ss.SSS",
      env: {
        debug: 1,
        REACT_APP_DEFAULT_HOST_URL: `http://localhost:${
          process.env.HOSTSERVER_PORT || "3005"
        }/static/host.html`,
        CODEGEN_HOST: getCodegenHost(),
        SOCKET_HOST: process.env["SOCKET_HOST"] || "http://localhost:3020",
        REACT_APP_PUBLIC_URL: "http://localhost:3003",
        INTEGRATIONS_HOST: "http://localhost:3003",
        DISABLE_BWRAP: "1",
        BYPASS_S3_CACHE: "1",
        NODE_ENV: "development",
      },
      interpreter: "none",
    },
    {
      name: "socket-server",
      // pm2 cluster mode must fork a Node script it can require(); it cannot
      // exec a package-manager CLI (classic yarn's bin happened to be a
      // require()-able JS file, pnpm's is not, so `script: "pnpm"` crash-loops
      // here). Point at the TS entry directly with the same preloads
      // tools/run.bash sets up; process.send("ready") from server-common then
      // reaches pm2's IPC directly, so wait_ready actually waits for the
      // server.
      script: "src/wab/server/app-socket-backend-real.ts",
      interpreter: "node",
      node_args: [
        "--max-old-space-size=2000",
        "-r",
        "esbuild-register",
        "-r",
        "dotenv/config",
      ],
      wait_ready: true,
      time: true,
      env: {
        SOCKET_PORT: 3020,
      },
      exec_mode: "cluster",
      instances: 1,
      merge_logs: true,
    },
    ...getAssetApps(),
    ...(BACKEND_ONLY
      ? []
      : [
          {
            name: "wab-watch-css",
            script: "pnpm",
            args: ["watch-css"],
            exec_mode: "fork_mode",
            autorestart: false,
            interpreter: "none",
          },
          {
            name: "sub-watch",
            script: "pnpm",
            args: ["watch"],
            cwd: "../sub",
            exec_mode: "fork_mode",
            autorestart: false,
            interpreter: "none",
          },
          {
            name: "dev-server",
            script: "pnpm",
            args: ["start"],
            exec_mode: "fork_mode",
            autorestart: false,
            interpreter: "none",
          },
          {
            name: "host-server",
            script: "pnpm",
            args: ["host-server"],
            exec_mode: "fork_mode",
            autorestart: false,
            interpreter: "none",
          },
          ...getPlasmicCodegenApps(),
          ...getPlasmicHostingApps(),
        ]),
  ],
};
