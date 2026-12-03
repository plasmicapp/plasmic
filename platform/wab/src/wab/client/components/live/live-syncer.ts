import {
  absorbLinkClick,
  showCanvasAuthNotification,
  trapInteractionError,
} from "@/wab/client/components/canvas/studio-canvas-util";
import { SubDeps } from "@/wab/client/components/canvas/subdeps";
import { PreviewCtx } from "@/wab/client/components/live/PreviewCtx";
import { buildPreviewUpdate } from "@/wab/client/components/live/preview-codegen";
import {
  liveFrame,
  syncPreview,
} from "@/wab/client/components/live/preview-sync";
import {
  getLiveFrameClientJs,
  getReactWebBundle,
} from "@/wab/client/components/studio/studio-bundles";
import { scriptExec } from "@/wab/client/dom-utils";
import { PlasmicWindowInternals } from "@/wab/client/frame-ctx/windows";
import { StudioCtx } from "@/wab/client/studio-ctx/StudioCtx";
import { VariantCombo } from "@/wab/shared/Variants";
import { getBuiltinComponentRegistrations } from "@/wab/shared/code-components/builtin-code-components";
import { withTimeout } from "@/wab/shared/common";
import {
  InteractionArgLoc,
  InteractionLoc,
  isInteractionLoc,
} from "@/wab/shared/core/exprs";
import * as Sentry from "@sentry/browser";
import L from "lodash";
import { autorun, untracked } from "mobx";

const LIVE_HOST_TIMEOUT_MS = 3 * 60 * 1000;

export function pushPreviewModules(win: Window, previewCtx: PreviewCtx) {
  const disposeRun = syncPreview(
    win,
    () => {
      if (!previewCtx.previewData) {
        return undefined;
      }
      return buildPreviewUpdate(previewCtx.studioCtx, {
        component: previewCtx.component,
        previewPath: previewCtx.previewPath,
        variants: untracked(() => previewCtx.variants),
        globals: untracked(() => previewCtx.global),
        pageParams: previewCtx.pageParams,
        pageQuery: previewCtx.pageQuery,
        appUser: {
          user: previewCtx.studioCtx.currentAppUser,
          userAuthToken: previewCtx.studioCtx.currentAppUserCtx.fakeAuthToken,
        },
      });
    },
    (error) => {
      if (error) {
        console.error("Live frame refresh error", error);
        Sentry.captureException(error);
      }
    },
    { name: "liveUpdate" },
  );

  // Variant changes update state without remounting the preview.
  let curVariants: VariantCombo = previewCtx.getVariants();
  const disposeVariants = autorun(
    () => {
      if (!L.isEqual(curVariants, previewCtx.getVariants())) {
        liveFrame(win).setGlobals(previewCtx.global);
        liveFrame(win).setProps(previewCtx.variants);
        curVariants = previewCtx.getVariants();
      }
    },
    { name: "liveUpdateVariants" },
  );
  return () => {
    disposeRun();
    disposeVariants();
  };
}

export async function onLoadInjectLiveRuntime(
  studioCtx: StudioCtx,
  frameWindow: Window,
  doc: Document,
  signal: AbortSignal,
  onAnchorClick: (href: string) => void,
  onNavigation: (destination: string) => void,
  captureExceptions: boolean,
) {
  await waitForLiveHost(frameWindow, doc, signal);
  if (signal.aborted) {
    return;
  }
  if (!(frameWindow as any).__PlasmicReactWebBundle) {
    const bundle = await getReactWebBundle();
    if (signal.aborted) {
      return;
    }
    scriptExec(frameWindow, bundle);
  }
  (frameWindow as any).__PlasmicBuiltinRegistry = Object.values(
    getBuiltinComponentRegistrations({
      ...(frameWindow as any).__Sub,
      reactWeb: (frameWindow as any).__PlasmicReactWebBundle,
      dataSources: (frameWindow as any).__PlasmicDataSourcesBundle,
      dataSourcesContext: (frameWindow as any)
        .__PlasmicDataSourcesContextBundle,
    }),
  );
  (frameWindow as any).__PLASMIC__ = {
    EXECUTE_SERVER_QUERY: studioCtx.executeServerQuery,
  } as PlasmicWindowInternals;
  (frameWindow as any).__PLASMIC_EXECUTE_DATA_OP =
    studioCtx.executePlasmicDataOp;
  (frameWindow as any).__PLASMIC_MUTATE_DATA_OP =
    studioCtx.refreshFetchedDataFromPlasmicQuery;
  (frameWindow as any).__PLASMIC_GET_ALL_CACHE_KEYS =
    studioCtx.getAllDataOpCacheKeys;
  // We don't cache interaction data in live preview since
  // it can be very confusing to have values cached in $steps and event args
  // that differ from what is currently rendered in the artboard.
  (frameWindow as any).__PLASMIC_CACHE_$STEP_VALUE = () => {};
  (frameWindow as any).__PLASMIC_CACHE_EVENT_ARGS = () => {};
  (frameWindow as any).__PLASMIC_STUDIO_PATH = () => {
    return studioCtx.previewCtx?.component?.pageMeta?.path;
  };
  (frameWindow as any).__PLASMIC_AUTH_OVERRIDE = () => {
    showCanvasAuthNotification("preview mode");
  };
  const liveFrameClientJs = await getLiveFrameClientJs();
  if (signal.aborted) {
    return;
  }
  scriptExec(frameWindow, liveFrameClientJs);
  (frameWindow as any).__PlasmicWrapUserFunction = (
    loc: InteractionLoc | InteractionArgLoc,
    fn: () => any,
    args: Record<string, any>,
  ) => {
    try {
      if (isInteractionLoc(loc) && loc.actionName === "navigation") {
        onNavigation(`${args.destination}`);
        return;
      }
      return fn();
    } catch (e) {
      trapInteractionError(studioCtx, loc, e);
      throw e;
    }
  };
  (frameWindow as any).__PlasmicWrapUserPromise = async (
    loc: InteractionLoc | InteractionArgLoc,
    promise: Promise<any>,
  ) => {
    try {
      return await promise;
    } catch (e) {
      trapInteractionError(studioCtx, loc, e);
      throw e;
    }
  };

  // Listen in the capture phase so we catch clicks even if a child
  // component (like a button) calls stopPropagation.
  doc.body.addEventListener(
    "click",
    (event) => absorbLinkClick(event, onAnchorClick),
    {
      capture: true,
      signal,
    },
  );
  const removeErrorListener = (
    frameWindow as unknown as { __Sub: SubDeps }
  ).__Sub.hostUtils.registerRenderErrorListener((error: Error) => {
    console.error("Live frame render error", error);
    if (captureExceptions) {
      Sentry.captureException(error);
    }
  });
  signal.addEventListener("abort", removeErrorListener, { once: true });
}

// The host can load `@plasmicapp/host` after the frame's load event.
async function waitForLiveHost(
  win: Window,
  doc: Document,
  signal: AbortSignal,
) {
  const isReady = () =>
    !!(win as any).__Sub && !!doc.querySelector(".__wab_user-body");
  if (isReady()) {
    return;
  }
  let cleanup = () => {
    /* */
  };
  try {
    await withTimeout(
      new Promise<void>((resolve) => {
        const check = () => isReady() && resolve();
        const observer = new MutationObserver(check);
        const onAbort = () => resolve();
        signal.addEventListener("abort", onAbort);
        observer.observe(doc, { childList: true, subtree: true });
        // MutationObserver sometimes stops firing in Chrome
        const intervalId = window.setInterval(check, 500);
        cleanup = () => {
          signal.removeEventListener("abort", onAbort);
          observer.disconnect();
          window.clearInterval(intervalId);
        };
      }),
      "Couldn't find the live preview host",
      LIVE_HOST_TIMEOUT_MS,
    );
  } finally {
    cleanup();
  }
}
