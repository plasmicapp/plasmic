import { onLoadInjectLiveRuntime } from "@/wab/client/components/live/live-syncer";
import { liveFrame } from "@/wab/client/components/live/preview-sync";
import {
  getSortedHostLessPkgs,
  getVersionForCanvasPackages,
} from "@/wab/client/components/studio/studio-bundles";
import { scriptExec } from "@/wab/client/dom-utils";
import { StudioCtx } from "@/wab/client/studio-ctx/StudioCtx";
import { maybeToggleTrailingSlash } from "@/wab/client/utils/app-hosting-utils";
import { usedHostLessPkgs } from "@/wab/shared/cached-selectors";
import { spawn } from "@/wab/shared/common";
import { getPublicUrl, getStaticBaseUrl } from "@/wab/shared/urls";
import { notification } from "antd";
import React from "react";
import { useLatest } from "react-use";

export function usePreviewFrame(
  studioCtx: StudioCtx,
  options: {
    onAnchorClick: (href: string) => void;
    onNavigation: (doc: Document, href: string) => void;
    captureExceptions: boolean;
  },
) {
  const callbacks = useLatest(options);
  const [doc, setDoc] = React.useState<Document | null>(null);
  const [retrySlash, setRetrySlash] = React.useState(false);
  const [runtime, setRuntime] = React.useState<{
    doc: Document;
    signal: AbortSignal;
  } | null>(null);
  const [installed, setInstalled] = React.useState<Set<string>>(
    () => new Set(),
  );
  const packages = usedHostLessPkgs(studioCtx.site);

  React.useEffect(() => {
    const win = doc?.defaultView;
    if (!doc || !win) {
      return;
    }
    const controller = new win.AbortController();
    const unload = () => {
      controller.abort();
      setDoc(null);
    };
    win.addEventListener("pagehide", unload, { signal: controller.signal });
    spawn(
      (async () => {
        await onLoadInjectLiveRuntime(
          studioCtx,
          win,
          doc,
          controller.signal,
          (href) => callbacks.current.onAnchorClick(href),
          (href) => callbacks.current.onNavigation(doc, href),
          callbacks.current.captureExceptions,
        );
        if (!controller.signal.aborted) {
          setInstalled(new Set());
          setRuntime({ doc, signal: controller.signal });
        }
      })(),
    );
    return () => {
      controller.abort();
      setRuntime(null);
    };
  }, [studioCtx, doc, callbacks]);

  React.useEffect(() => {
    const win = doc?.defaultView;
    if (!win || !runtime || doc !== runtime.doc) {
      return;
    }
    const missing = packages.filter((pkg) => !installed.has(pkg));
    if (!missing.length) {
      return;
    }
    let cancelled = false;
    spawn(
      (async () => {
        const added: string[] = [];
        try {
          const bundles = await getSortedHostLessPkgs(
            missing,
            getVersionForCanvasPackages(win),
          );
          if (cancelled || runtime.signal.aborted) {
            return;
          }
          for (const [name, code] of bundles) {
            scriptExec(win, code);
            added.push(name);
          }
        } catch (error) {
          if (!cancelled && !runtime.signal.aborted) {
            await liveFrame(win).showError(error);
          }
        } finally {
          if (!cancelled && !runtime.signal.aborted && added.length) {
            setInstalled(new Set([...installed, ...added]));
          }
        }
      })(),
    );
    return () => {
      cancelled = true;
    };
  }, [doc, runtime, packages, installed]);

  const setFrameWindow = React.useCallback(
    (win: Window | null, retry = false) => {
      try {
        setDoc(win?.document ?? null);
      } catch (error) {
        setDoc(null);
        if ((error as Error).name !== "SecurityError") {
          throw error;
        }
        if (retry && !retrySlash) {
          setRetrySlash(true);
        } else {
          notification.error({
            message:
              "Preview could not access the app host after it redirected.",
          });
        }
      }
    },
    [retrySlash],
  );
  const onIframeLoad = (event: React.SyntheticEvent<HTMLIFrameElement>) => {
    setFrameWindow(event.currentTarget.contentWindow, true);
  };
  return {
    src:
      maybeToggleTrailingSlash(retrySlash, studioCtx.getHostUrl()) +
      `#live=true&origin=${encodeURIComponent(getPublicUrl())}&staticBaseUrl=${encodeURIComponent(getStaticBaseUrl())}`,
    readyDocument:
      doc?.defaultView &&
      doc === runtime?.doc &&
      packages.every((pkg) => installed.has(pkg))
        ? doc
        : null,
    onIframeLoad,
    setFrameWindow,
  };
}
