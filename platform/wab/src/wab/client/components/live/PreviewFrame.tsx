import {
  HandlePosition,
  ResizingHandle,
} from "@/wab/client/components/ResizingHandle";
import { PreviewCtx } from "@/wab/client/components/live/PreviewCtx";
import { pushPreviewModules } from "@/wab/client/components/live/live-syncer";
import { usePreviewFrame } from "@/wab/client/components/live/usePreviewFrame";
import { isComponentArena } from "@/wab/shared/Arenas";
import { assert, spawn } from "@/wab/shared/common";
import {
  getCustomFrameForActivatedVariants,
  getFrameForActivatedVariants,
} from "@/wab/shared/component-arenas";
import { isPageComponent } from "@/wab/shared/core/components";
import { getDedicatedArena } from "@/wab/shared/core/sites";
import { autorun } from "mobx";
import { observer } from "mobx-react";
import React from "react";
import { usePreviousDistinct } from "react-use";

interface PreviewFrameProps {
  previewCtx: PreviewCtx;
}

export function useLivePreview(previewCtx: PreviewCtx) {
  const handleLink = (href: string) => {
    if (href) {
      spawn(previewCtx.handleNavigation(href));
    }
  };
  const frame = usePreviewFrame(previewCtx.studioCtx, {
    onAnchorClick: handleLink,
    onNavigation(doc, destination) {
      if (destination.startsWith("#")) {
        doc
          .getElementById(destination.slice(1))
          ?.scrollIntoView({ behavior: "smooth" });
      } else {
        handleLink(destination);
      }
    },
    captureExceptions: true,
  });
  const doc = frame.readyDocument;
  React.useEffect(() => {
    const win = doc?.defaultView;
    if (!win) {
      return;
    }
    return pushPreviewModules(win, previewCtx);
  }, [doc, previewCtx]);
  React.useEffect(() => {
    if (!doc) {
      return;
    }
    return autorun(() => {
      if (!previewCtx.isLive && !previewCtx.popup) {
        return;
      }
      const hash = previewCtx.pageHash;
      if (hash) {
        // Wait for route-driven renders before locating the anchor.
        setTimeout(
          () =>
            setTimeout(
              () => doc.getElementById(hash.slice(1))?.scrollIntoView(),
              0,
            ),
          0,
        );
      } else {
        doc.defaultView?.scrollTo(0, 0);
      }
    });
  }, [doc, previewCtx]);
  useFrameBgColor(doc, previewCtx);
  return frame;
}

export const PreviewFrame = observer(function PreviewFrame(
  props: PreviewFrameProps,
) {
  const { previewCtx } = props;

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);
  const { src, onIframeLoad } = useLivePreview(previewCtx);

  const [deltaX, setDeltaX] = React.useState(0);
  const [deltaY, setDeltaY] = React.useState(0);
  const [wrapperWidth, setWrapperWidth] = React.useState(0);

  const [dragging, setDragging] = React.useState(false);
  const ensureMaxViewportSize = () => {
    const wrapper = containerRef.current?.parentElement;
    if (!wrapper || previewCtx.full) {
      return;
    }
    const { width, height } = wrapper.getBoundingClientRect();
    const maxWidth = Math.floor(width - 40);
    const maxHeight = Math.floor(height - 120);

    const newWidth = previewCtx.width > maxWidth ? maxWidth : undefined;
    const newHeight = previewCtx.height > maxHeight ? maxHeight : undefined;
    if (newWidth || newHeight) {
      spawn(
        previewCtx.replaceViewport({
          width: newWidth,
          height: newHeight,
        }),
      );
    }
  };

  React.useEffect(() => {
    // Reset delta AFTER width/height change to avoid scrollbars flashing back to original position
    // before width/height change gets propagated to previewCtx.
    setDeltaX(0);
    setDeltaY(0);

    ensureMaxViewportSize();
  }, [previewCtx.width, previewCtx.height, containerRef.current]);

  const previousComponent = usePreviousDistinct(previewCtx.component);
  const adjustPreviewSize = () => {
    if (!previewCtx.component) {
      return;
    }
    if (!previousComponent) {
      // Initial load: the URL (from getUrlsForLiveMode or a shared preview
      // link) may already specify an explicit viewport size; respect it and
      // only default to the arena frame size when it doesn't. Otherwise this
      // races the URL-driven viewport and can clobber it with stale
      // dimensions. (This race predates the react-router removal; it just
      // resolved in the URL's favor on some environments.)
      const hashParams = new URLSearchParams(
        previewCtx.hostFrameCtx.history.location.hash.replace(/^#/, ""),
      );
      if (hashParams.has("width") || hashParams.has("height")) {
        return;
      }
    }
    if (
      previousComponent &&
      isPageComponent(previousComponent) &&
      isPageComponent(previewCtx.component)
    ) {
      return;
    }
    const arena = previewCtx.studioCtx.getDedicatedArena(previewCtx.component);
    if (!arena) {
      return;
    }

    if (arena.matrix.rows.length > 0 && arena.matrix.rows[0].cols.length > 0) {
      const frame = arena.matrix.rows[0].cols[0].frame;
      spawn(
        previewCtx.replaceViewport({
          height: frame.height,
          width: frame.width,
        }),
      );
    }
  };

  React.useEffect(() => {
    adjustPreviewSize();
  }, [previewCtx.component]);

  // Set wrapperWidth according to browser resizing.
  const wrapperObserver = new ResizeObserver(
    (entries: ResizeObserverEntry[]) => {
      setWrapperWidth(entries[0].contentRect.width);
      ensureMaxViewportSize();
    },
  );
  React.useEffect(() => {
    const wrapper = containerRef.current?.parentElement;
    if (wrapper) {
      wrapperObserver.observe(wrapper);
    }
    return () => {
      if (wrapper) {
        wrapperObserver.unobserve(wrapper);
      }
    };
  }, [containerRef.current]);

  const onStartDragging = () => {
    setDragging(true);
  };

  const onStopDragging = () => {
    setDragging(false);
    spawn(
      previewCtx.pushViewport({
        width: previewCtx.width + deltaX * 2,
        height: previewCtx.height + deltaY,
      }),
    );
  };

  const onDrag = ({ deltaX: newDeltaX = 0, deltaY: newDeltaY = 0 }) => {
    if (!containerRef.current) {
      return;
    }

    setDeltaX(newDeltaX);
    setDeltaY(newDeltaY);
  };

  const adjustedWidth = previewCtx.width + deltaX * 2;
  const adjustedHeight = previewCtx.height + deltaY;
  const adjustedLeft = (wrapperWidth - adjustedWidth) / 2;
  const style = previewCtx.full
    ? {
        width: "100%",
        height: "100%",
        left: 0,
        top: 0,
      }
    : {
        width: adjustedWidth,
        height: adjustedHeight,
        left: adjustedLeft,
        top: 100,
      };

  return (
    <div
      className="CanvasFrame__Container CanvasFrame__Container--live"
      ref={containerRef}
      style={{
        display: "block",
        ...style,
      }}
    >
      <iframe
        src={src}
        ref={iframeRef}
        onLoad={onIframeLoad}
        style={{
          width: "100%",
          height: "100%",
          userSelect: "none",
        }}
        data-test-id="live-frame"
      />
      {
        // This cover is put on top of the iframe when the container is being
        // resized so that the dragEnd event is handled by ResizingHandler.
        !previewCtx.full && dragging && <div className="CanvasFrame__Cover" />
      }
      {!previewCtx.full &&
        [HandlePosition.bottom, HandlePosition.left, HandlePosition.right].map(
          (pos) => (
            <ResizingHandle
              key={`${pos}.${previewCtx.width}.${previewCtx.height}`}
              position={pos}
              zoom={1}
              onDrag={onDrag}
              onStartDragging={onStartDragging}
              onStopDragging={onStopDragging}
              size={
                pos === HandlePosition.bottom
                  ? iframeRef.current?.offsetWidth
                  : iframeRef.current?.offsetHeight
              }
            />
          ),
        )}
    </div>
  );
});

function useFrameBgColor(doc: Document | null, previewCtx: PreviewCtx) {
  const adjustBackgroundColor = () => {
    if (!doc) {
      return;
    }
    if (!previewCtx.component || isPageComponent(previewCtx.component)) {
      doc.body.style.backgroundColor = "";
      return;
    }

    // We go directly through `getDedicatedArena` because studioCtx.getDedicatedArena
    // checks for editing mode, which is not relevant for picking the color of the frame.
    const componentArena = getDedicatedArena(
      previewCtx.studioCtx.site,
      previewCtx.component,
    );

    if (!componentArena) {
      doc.body.style.backgroundColor = "";
      return;
    }

    assert(isComponentArena(componentArena), "Expected component arena");

    const activeVariants = new Set(previewCtx.getVariants());
    const currentFrame =
      getCustomFrameForActivatedVariants(componentArena, activeVariants) ??
      getFrameForActivatedVariants(componentArena, activeVariants);

    doc.body.style.backgroundColor = currentFrame?.bgColor ?? "";
  };

  React.useEffect(() => {
    adjustBackgroundColor();
  }, [
    previewCtx.component,
    previewCtx.variants,
    previewCtx.global,
    previewCtx.studioCtx.focusedFrame()?.bgColor,
    doc,
  ]);
}
