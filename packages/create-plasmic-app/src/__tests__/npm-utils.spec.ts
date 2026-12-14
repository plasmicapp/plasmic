import { initHoistedPnpmProject } from "../utils/npm-utils";
import execa from "execa";
import fs from "fs";
import os from "os";
import path from "path";
import { expect, it } from "vitest";

it("hoists dependencies without changing the parent pnpm workspace", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cpa-pnpm-"));
  const projectPath = path.join(root, "app");
  const workspace = path.join(root, "pnpm-workspace.yaml");
  const config = 'packages: ["*"]\n';
  try {
    fs.writeFileSync(workspace, config);
    fs.mkdirSync(projectPath);
    fs.writeFileSync(path.join(projectPath, "package.json"), "{}");

    await initHoistedPnpmProject(projectPath);

    expect(fs.readFileSync(workspace, "utf8")).toBe(config);
    const { stdout } = await execa.command("pnpm config get node-linker", {
      cwd: projectPath,
    });
    expect(stdout).toBe("hoisted");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
