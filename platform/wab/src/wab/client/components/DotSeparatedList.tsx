import {
  DefaultDotSeparatedListProps,
  PlasmicDotSeparatedList,
} from "@/wab/client/plasmic/plasmic_kit_design_system/PlasmicDotSeparatedList";
import * as React from "react";

export type DotSeparatedListProps = DefaultDotSeparatedListProps;

function DotSeparatedList(props: DotSeparatedListProps) {
  return <PlasmicDotSeparatedList {...props} />;
}

export default DotSeparatedList;
