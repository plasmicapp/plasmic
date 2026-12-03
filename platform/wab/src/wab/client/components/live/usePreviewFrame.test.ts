import { usePreviewFrame } from "@/wab/client/components/live/usePreviewFrame";
import * as bundles from "@/wab/client/components/studio/studio-bundles";
import * as dom from "@/wab/client/dom-utils";
import type { StudioCtx } from "@/wab/client/studio-ctx/StudioCtx";
import * as selectors from "@/wab/shared/cached-selectors";
import { ensure } from "@/wab/shared/common";
import { act, renderHook, waitFor } from "@testing-library/react";

vi.mock("@/wab/client/components/live/live-syncer", () => ({
  onLoadInjectLiveRuntime: vi.fn(),
}));

it("installs added packages once and discards an install when the frame unloads", async () => {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const win = ensure(
    iframe.contentDocument?.defaultView,
    "Expected a frame window",
  );
  const ctx = { getHostUrl: () => "/host" } as StudioCtx;
  const used = vi.spyOn(selectors, "usedHostLessPkgs").mockReturnValue(["one"]);
  const pending = Promise.withResolvers<string[][]>();
  const fetchPkgs = vi
    .spyOn(bundles, "getSortedHostLessPkgs")
    .mockResolvedValueOnce([["one", "first script"]])
    .mockReturnValueOnce(pending.promise);
  const execute = vi
    .spyOn(dom, "scriptExec")
    .mockImplementation(() => undefined);
  const hook = renderHook(() =>
    usePreviewFrame(ctx, {
      onAnchorClick: vi.fn(),
      onNavigation: vi.fn(),
      captureExceptions: false,
    }),
  );
  try {
    act(() => hook.result.current.setFrameWindow(win));
    await waitFor(() =>
      expect(hook.result.current.readyDocument).toBe(win.document),
    );
    used.mockReturnValue(["one", "two"]);
    hook.rerender();
    expect(fetchPkgs).toHaveBeenLastCalledWith(["two"], "");
    expect(hook.result.current.readyDocument).toBeNull();
    await act(async () => {
      win.dispatchEvent(new win.Event("pagehide"));
      pending.resolve([["two", "stale script"]]);
      await pending.promise;
    });
    expect(execute.mock.calls).toEqual([[win, "first script"]]);
  } finally {
    hook.unmount();
    iframe.remove();
    vi.restoreAllMocks();
  }
});
