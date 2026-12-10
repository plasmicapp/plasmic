import { mockMatchMedia } from "@/wab/__mocks__/matchMedia";
import { ConsoleLogAnalytics } from "@/wab/shared/observability/ConsoleLogAnalytics";
import "fake-indexeddb/auto";
import { TransformStream } from "stream/web";
import { TextDecoder, TextEncoder } from "util";
import { vi } from "vitest";
import "whatwg-fetch";
import { BroadcastChannel as NodeBroadcastChannel } from "worker_threads";

mockMatchMedia();

vi.mock("@/wab/client/observability", async (importOriginal) => {
  const observability = await importOriginal();
  observability._testonly.setGlobalAnalytics(new ConsoleLogAnalytics());
  return observability;
});

vi.mock("@/wab/client/image/metadata");

// StudioCtx requests these bundles on construction. Tests run without the static server.
vi.mock(
  "@/wab/client/components/studio/studio-bundles",
  async (importOriginal) => ({
    ...(await importOriginal()),
    getCanvasPkgs: async () => "",
    getReactWebBundle: async () => "",
    getLiveFrameClientJs: async () => "",
    getHostLessPkg: async () => "",
    getSortedHostLessPkgs: async (pkgs) => pkgs.map((pkg) => [pkg, ""]),
  }),
);

// Suppress notification timers that can outlive jsdom teardown.
vi.mock("antd", async (importOriginal) => {
  const antd = await importOriginal();
  for (const method of ["open", "success", "info", "warning", "error"]) {
    antd.notification[method] = () => {};
  }
  return antd;
});

global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;
global.TransformStream = TransformStream;

// Let workers exit with open channels.
global.BroadcastChannel = class BroadcastChannel extends NodeBroadcastChannel {
  constructor(name) {
    super(name);
    this.unref();
  }
};

let objectURLCounter = 0;
global.URL.createObjectURL = () => `blob:${++objectURLCounter}`;
global.URL.revokeObjectURL = () => {};
