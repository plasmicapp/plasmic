import PlasmicColorSwatch from "@/wab/client/plasmic/plasmic_kit_style_controls/PlasmicColorSwatch";
import { Tooltip } from "antd";
import React from "react";

export function ColorSwatch(props: {
  color?: string;
  image?: string;
  isSelected?: boolean;
  small?: boolean;
  tooltip?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { color, image, isSelected, small, tooltip, className, style } = props;
  let content = (
    <PlasmicColorSwatch
      root={{ className, style }}
      color={{
        style: {
          backgroundColor: color,
          ...(image && {
            backgroundImage: `url("${image}")`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            backgroundRepeat: "no-repeat",
          }),
        },
      }}
      isSelected={isSelected}
      small={small}
    />
  );

  if (tooltip) {
    content = <Tooltip title={tooltip}>{content}</Tooltip>;
  }
  return content;
}

export default ColorSwatch;
