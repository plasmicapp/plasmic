import { useRerenderEverySecond } from "@/wab/client/hooks/useRerenderEverySecond";
import { PlasmicTimeTooltip } from "@/wab/client/plasmic/plasmic_kit_design_system/PlasmicTimeTooltip";
import { isNonNil } from "@/wab/shared/common";
import {
  ExactTime,
  displayTimeZone,
  formatDateFullTimeShort,
  formatRelative,
  formatZoneShort,
  localTimeZone,
  toInstant,
} from "@/wab/shared/utils/date-utils";
import classNames from "classnames";
import * as React from "react";

export interface TimeTooltipProps {
  value: ExactTime | null;
  children: React.ReactNode;
  className?: string;
  /** Hide the relative time if it's already shown in children. */
  hideRelative?: boolean;
}

/** Shows the detailed time in different time zones on hover and focus. */
export function TimeTooltip({
  value,
  children,
  className,
  hideRelative = false,
}: TimeTooltipProps) {
  const descriptionId = React.useId();
  const [triggerOpen, setTriggerOpen] = React.useState(false);
  const open = value !== null && triggerOpen;
  const showRelative = open && !hideRelative;
  useRerenderEverySecond(showRelative);
  const relative =
    showRelative && value !== null
      ? { text: formatRelative(value), label: "Relative" }
      : undefined;
  const { zoned, local, utc } = React.useMemo(
    () =>
      open && value !== null
        ? formatTimeZones(value)
        : { zoned: undefined, local: undefined, utc: undefined },
    [open, value],
  );
  const description = [relative, zoned, local, utc]
    .filter(isNonNil)
    .map(({ text, label }) => `${text}, ${label}`)
    .join(". ");

  return (
    <PlasmicTimeTooltip
      className={classNames("no-root-reset", className ?? "inline-block")}
      isOpen={open}
      onOpenChange={setTriggerOpen}
      overrides={{
        trigger: {
          render: (triggerProps) => (
            <time
              className={className ? undefined : triggerProps.className}
              style={className ? undefined : triggerProps.style}
              dateTime={
                value === null ? undefined : toInstant(value).toString()
              }
              tabIndex={value === null || className ? undefined : 0}
              aria-describedby={open ? descriptionId : undefined}
              onFocus={className ? undefined : triggerProps.onFocus}
              onBlur={className ? undefined : triggerProps.onBlur}
              onKeyDown={(event) => {
                if (!className && event.key === "Escape" && open) {
                  event.stopPropagation();
                  setTriggerOpen(false);
                }
              }}
            >
              {children}
            </time>
          ),
        },
        columns: {
          props: { id: descriptionId, "aria-label": description },
        },
        ...(relative
          ? {
              relativeValue: relative.text,
              relativeLabel: undefined,
            }
          : {
              relativeValue: hiddenCell,
              relativeLabel: hiddenCell,
            }),
        ...(zoned
          ? {
              zonedValue: zoned.text,
              zonedLabel: zoned.label,
            }
          : {
              zonedValue: hiddenCell,
              zonedLabel: hiddenCell,
            }),
        ...(local
          ? {
              localValue: local.text,
              localLabel: local.label,
            }
          : {
              localValue: hiddenCell,
              localLabel: hiddenCell,
            }),
        ...(utc
          ? {
              utcValue: utc.text,
              utcLabel: utc.label,
            }
          : {
              utcValue: hiddenCell,
              utcLabel: hiddenCell,
            }),
      }}
    />
  );
}

const hiddenCell = { render: () => null };

function formatTimeZones(value: ExactTime) {
  const instant = toInstant(value);
  const displayZone = displayTimeZone(value);
  const localZone = localTimeZone();

  function formatZone(zone: string) {
    const zoned = instant.toZonedDateTimeISO(zone);
    return {
      text: formatDateFullTimeShort(zoned),
      label:
        formatZoneShort(zoned) +
        (zone === localZone && zone !== "UTC" ? " (your time)" : ""),
    };
  }

  return {
    // If zoned and local are the same time zone, omit zoned.
    zoned: displayZone === localZone ? undefined : formatZone(displayZone),
    local: formatZone(localZone),
    utc:
      displayZone === "UTC" || localZone === "UTC"
        ? undefined
        : formatZone("UTC"),
  };
}
