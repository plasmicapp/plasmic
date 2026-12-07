import {
  DefaultDotSeparatedSegmentProps,
  PlasmicDotSeparatedSegment,
  PlasmicDotSeparatedSegment__OverridesType,
} from "@/wab/client/plasmic/plasmic_kit_design_system/PlasmicDotSeparatedSegment";
import * as React from "react";

export interface DotSeparatedSegmentProps extends DefaultDotSeparatedSegmentProps {
  label?: PlasmicDotSeparatedSegment__OverridesType["label"];
}

function DotSeparatedSegment(props: DotSeparatedSegmentProps) {
  return <PlasmicDotSeparatedSegment {...props} />;
}

export default DotSeparatedSegment;
