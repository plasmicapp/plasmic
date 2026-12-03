import { showCanvasPageNavigationNotification } from "@/wab/client/components/canvas/studio-canvas-util";
import { CodePreviewCtx } from "@/wab/client/components/docs/CodePreviewSnippet";
import { DocsPortalCtx } from "@/wab/client/components/docs/DocsPortalCtx";
import { syncDocsPreview } from "@/wab/client/components/docs/serialize-docs-preview";
import { usePreviewFrame } from "@/wab/client/components/live/usePreviewFrame";
import { nodeJsName } from "@/wab/shared/codegen/react-p";
import { getExportedComponentName } from "@/wab/shared/codegen/react-p/serialize-utils";
import { toJsIdentifier } from "@/wab/shared/codegen/util";
import { TplNamable } from "@/wab/shared/core/tpls";
import { Component } from "@/wab/shared/model/classes";
import { autorun } from "mobx";
import { observer } from "mobx-react";
import React from "react";

export const DocsPreviewCanvas = observer(function DocsPreviewCanvas(props: {
  docsCtx: DocsPortalCtx;
  codePreviewCtx?: CodePreviewCtx;
}) {
  const { docsCtx, codePreviewCtx } = props;
  const studioCtx = docsCtx.studioCtx;
  const component = docsCtx.tryGetFocusedComponent();
  const icon = docsCtx.tryGetFocusedIcon();
  const [error, setError] = React.useState<Error | null>(null);
  const navigate = (href: string) =>
    showCanvasPageNavigationNotification(studioCtx, href);
  const {
    readyDocument: doc,
    src,
    onIframeLoad,
  } = usePreviewFrame(studioCtx, {
    onAnchorClick: navigate,
    onNavigation: (_doc, href) => navigate(href),
    captureExceptions: false,
  });
  React.useEffect(() => {
    if ((!component && !icon) || !doc) {
      return;
    }

    const reposition = () => {
      // Repositions the hover box according to current view state
      if (component) {
        const focusedNode = docsCtx.getFocusedNode();
        repositionHoverBox(doc, component, focusedNode);
      }
    };

    const disposeSync = syncDocsPreview(docsCtx, doc, {
      onError: (err) => {
        setError(err);
        reposition();
      },
      onRendered: () => {
        setError(null);
        reposition();
      },
      codePreviewCtx,
    });

    // Whenever the focused node changes, reposition the hover box
    const disposeHover = autorun(reposition, {
      name: "DocsPreviewCanvas.hover",
    });

    return () => {
      disposeSync();
      disposeHover();
    };
  }, [component, icon, doc, docsCtx, codePreviewCtx]);

  if (!component && !icon) {
    return null;
  }

  return (
    <>
      <iframe
        src={src}
        onLoad={onIframeLoad}
        style={{
          width: "100%",
          height: "100%",
          display: error ? "none" : "block",
        }}
      />
      {error && (
        <div className="fill-width fill-height code error-bg p-xlg">
          Error: {error.message}
        </div>
      )}
    </>
  );
});

/**
 * Positions a hover box within `doc` to highlight the rendered
 * element corresponding to `node`.
 */
function repositionHoverBox(
  doc: Document,
  component: Component,
  node: TplNamable | undefined,
) {
  /**
   * Get existing highlighter box, or create one if one doesn't exit yet
   */
  const getHoverElt = () => {
    const existing = doc.querySelector(".__plasmic__hover");
    if (existing) {
      return existing as HTMLElement;
    }

    const elt = doc.createElement("div");
    elt.className = "__plasmic__hover";
    elt.style.position = "absolute";
    elt.style.zIndex = "10000";
    elt.style.boxShadow = "0 0 0 2px #04A4F4";
    doc.body.appendChild(elt);
    return elt;
  };

  const hoverElt = getHoverElt();

  if (!node) {
    // Nothing to highlight
    hoverElt.style.display = "none";
    return;
  }

  // For now, we fetch the element corresponding to `node` with this
  // hacky trick -- by re-creating the class name that it would have
  // for the base variant, and querying by it.  We should think about
  // more robust ways of doing this (like, marking elements with an
  // explicit data-plasmic-id attribute in the generated code, etc)
  // The nice-ish thing here is that we don't have to muck with code
  // generation to achieve this.
  const focusedNodeClassName = `${getExportedComponentName(
    component,
  )}__${nodeJsName(component, node)}__${toJsIdentifier(
    node.uuid.substring(0, 5),
  )}`;
  const canvasElt = doc.querySelector(`.${focusedNodeClassName}`);

  if (!canvasElt) {
    // Doesn't exist; element not rendered
    hoverElt.style.display = "none";
    return;
  }

  const canvasEltBox = canvasElt.getBoundingClientRect();

  // Position hoverElt at exactly the same location
  hoverElt.style.display = "block";
  hoverElt.style.left = `${canvasEltBox.left}px`;
  hoverElt.style.top = `${canvasEltBox.top}px`;
  hoverElt.style.width = `${canvasEltBox.width}px`;
  hoverElt.style.height = `${canvasEltBox.height}px`;
}
