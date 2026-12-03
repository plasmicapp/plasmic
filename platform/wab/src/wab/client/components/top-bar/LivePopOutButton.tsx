import {
  getUrlsForLiveMode,
  isLiveMode,
  usePreviewCtx,
} from "@/wab/client/components/live/PreviewCtx";
import { useLivePreview } from "@/wab/client/components/live/PreviewFrame";
import { untilClosed } from "@/wab/client/dom-utils";
import {
  DefaultLivePopOutButtonProps,
  PlasmicLivePopOutButton,
} from "@/wab/client/plasmic/plasmic_kit_top_bar/PlasmicLivePopOutButton";
import { useHistory } from "@/wab/client/route/HistoryProvider";
import { useStudioCtx } from "@/wab/client/studio-ctx/StudioCtx";
import { getFrameHeight } from "@/wab/shared/Arenas";
import { spawn } from "@/wab/shared/common";
import { observer } from "mobx-react";
import * as React from "react";

type LivePopOutButtonProps = DefaultLivePopOutButtonProps;

const LivePopOutButton = observer(function LivePopOutButton(
  props: LivePopOutButtonProps,
) {
  const history = useHistory();
  const studioCtx = useStudioCtx();
  const previewCtx = usePreviewCtx();
  const curPopup = previewCtx.popup;
  const { src, setFrameWindow } = useLivePreview(previewCtx);

  const clearPopup = React.useCallback(() => {
    previewCtx.popup = undefined;
    previewCtx.parseRoute(previewCtx.hostFrameCtx.history.location);
    setFrameWindow(null);
  }, [previewCtx, setFrameWindow]);

  React.useEffect(() => {
    const listener = (event: MessageEvent) => {
      const popup = previewCtx.popup;
      if (
        event.data?.source !== "plasmic-popup" ||
        !popup ||
        event.source !== popup
      ) {
        return;
      }

      switch (event.data.type) {
        case "frameReload":
          setFrameWindow(popup.frames[0] ?? null);
          break;
        case "load":
          setFrameWindow(popup.frames[0] ?? null);
          spawn(
            (async () => {
              const location = await getUrlsForLiveMode(studioCtx, true);

              if (previewCtx.popup !== popup) {
                return;
              }
              popup.postMessage(
                {
                  source: "plasmic-studio",
                  type: "replaceHistory",
                  url:
                    (location.pathname ?? "") +
                    (location.search ?? "") +
                    (location.hash ?? ""),
                },
                "*",
              );
            })(),
          );
          break;
        case "popstate":
          previewCtx.parseRoute(new URL(event.data.url));
          break;
        case "unload":
          clearPopup();
          break;
      }
    };

    window.addEventListener("message", listener);
    return () => {
      window.removeEventListener("message", listener);
    };
  }, [clearPopup, previewCtx, studioCtx, setFrameWindow]);

  const openLivePopup = () => {
    if (curPopup && !curPopup.closed) {
      curPopup.focus();
      return;
    }

    let windowOptions = "resizable";
    const vc = studioCtx.focusedViewCtx();
    if (vc && !isLiveMode(history.location.pathname)) {
      windowOptions += `,width=${vc.arenaFrame().width},height=${getFrameHeight(
        vc.arenaFrame(),
      )}`;
    }

    spawn(
      (async () => {
        const studioUrl = await studioCtx.appCtx.api.getStudioUrl();
        const popup = window.open(
          `${studioUrl}/static/popup.html#${src}`,
          "_blank",
          windowOptions,
        );
        if (popup) {
          previewCtx.popup = popup;
          await untilClosed(popup);
          if (previewCtx.popup === popup) {
            clearPopup();
          }
        }
      })(),
    );
  };

  React.useEffect(() => {
    return () => {
      curPopup?.close();
      if (curPopup && previewCtx.popup === curPopup) {
        previewCtx.popup = undefined;
      }
    };
  }, [curPopup, previewCtx]);

  return (
    <PlasmicLivePopOutButton
      {...props}
      tooltip={`Preview the artboard in new window`}
      disabled={studioCtx.currentArenaEmpty && !previewCtx.popup}
      onClick={openLivePopup}
    />
  );
});

export default LivePopOutButton;
