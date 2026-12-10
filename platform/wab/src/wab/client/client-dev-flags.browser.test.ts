import {
  getClientDevFlagOverrides,
  setStoredDevFlag,
} from "@/wab/client/client-dev-flags";
import { DEVFLAGS, DevFlagsType } from "@/wab/shared/devflags";
import { cloneDeep } from "lodash";

const frame = vi.hoisted(() => ({ isTop: true }));
vi.mock("@/wab/client/cli-routes", () => ({ isTopFrame: () => frame.isTop }));
vi.mock("@/wab/client/frame-ctx/plasmic-studio-args", () => ({
  getPlasmicStudioArgs: () => ({ appConfigOverrides: "dockview=false" }),
}));

function configWithExperiment(key: string): DevFlagsType {
  return {
    ...DEVFLAGS,
    experiments: [{ key, name: key, description: "", audience: "everyone" }],
  };
}

beforeEach(() => {
  frame.isTop = true;
  localStorage.clear();
  history.replaceState(null, "", "/");
});

it("prefers URL flags and preserves stored false and zero", () => {
  setStoredDevFlag("dockview", true);
  setStoredDevFlag("previewSteps", false);
  setStoredDevFlag("liveArenas", 0);
  setStoredDevFlag("autoSave", "false");
  history.replaceState(
    null,
    "",
    "/?dockview=false&debug=&hostUrl=x&previewSteps=invalid",
  );
  expect(
    getClientDevFlagOverrides(configWithExperiment("previewSteps")),
  ).toEqual({
    dockview: false,
    previewSteps: false,
    liveArenas: 0,
    autoSave: false,
    hostUrl: "x",
  });
  setStoredDevFlag("previewSteps", undefined);
  expect(
    getClientDevFlagOverrides(configWithExperiment("previewSteps"))
      .previewSteps,
  ).toBeUndefined();
});

it("gets host experiment preferences from the top frame", () => {
  frame.isTop = false;
  setStoredDevFlag("previewSteps", true);
  setStoredDevFlag("liveArenas", 2);
  setStoredDevFlag("hiddenDataSources", ["a"]);
  expect(
    getClientDevFlagOverrides(configWithExperiment("previewSteps")),
  ).toEqual({
    dockview: false,
    liveArenas: 2,
    hiddenDataSources: ["a"],
  });
});

it("preserves experiment links across redirects and reads current URL flags", async () => {
  vi.resetModules();
  const { initClientFlags, getClientDevFlagOverrides } =
    await import("./client-dev-flags");
  history.replaceState(null, "", "/?hideBlankStarter=true&demo=true");
  initClientFlags(cloneDeep(DEVFLAGS));
  history.replaceState(null, "", "/projects/x?dockview=false");
  const config = configWithExperiment("hideBlankStarter");
  expect(getClientDevFlagOverrides(config)).toEqual({
    hideBlankStarter: true,
    dockview: false,
  });
  history.replaceState(null, "", "/projects/x?hideBlankStarter=false");
  expect(getClientDevFlagOverrides(config).hideBlankStarter).toBe(false);
});
