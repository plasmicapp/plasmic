import { DefaultValueHint } from "@/wab/client/components/sidebar-tabs/ComponentProps/DateStringEditor";
import styles from "@/wab/client/components/sidebar-tabs/ComponentProps/DateStringEditor.module.scss";
import { DateTimePicker } from "@/wab/client/components/time/DateTimePicker";
import {
  localTimeZone,
  parseIsoString,
  toIsoString,
} from "@/wab/shared/utils/date-utils";
import React from "react";

type DateRangeStrings = [string | undefined, string | undefined];

const ENDS = [
  { index: 0, label: "Start" },
  { index: 1, label: "End" },
] as const;

/**
 * Edits a date range prop, a pair of ISO strings in UTC, with a DateTimePicker
 * for each end. Each end has its own zone, which only changes how its time is
 * entered and shown, so it isn't stored. Clearing an end doesn't unset it,
 * since that's done from the prop's menu.
 */
const DateRangeStringsEditor = ({
  onChange,
  value = [undefined, undefined],
  disabled,
  defaultValueHint,
}: {
  onChange: (value: DateRangeStrings) => void;
  value: DateRangeStrings;
  disabled?: boolean;
  defaultValueHint?: [string, string];
}) => {
  const [timeZones, setTimeZones] = React.useState<[string, string]>(() => [
    localTimeZone(),
    localTimeZone(),
  ]);
  return (
    <div className={styles.DateRangeStringsEditor}>
      {ENDS.map(({ index, label }) => {
        const instant = parseIsoString(value[index]);
        const hint = defaultValueHint?.[index];
        return (
          <div key={label} className={styles.DateStringEditor}>
            <DateTimePicker
              label={label}
              value={instant?.toZonedDateTimeISO(timeZones[index]) ?? null}
              onChange={(picked, timeZone) => {
                setTimeZones((prev) => withEnd(prev, index, timeZone));
                if (
                  picked &&
                  picked.epochMilliseconds !== instant?.epochMilliseconds
                ) {
                  onChange(withEnd(value, index, toIsoString(picked)));
                }
              }}
              isDisabled={disabled}
            />
            {!value[index] && hint && <DefaultValueHint hint={hint} />}
          </div>
        );
      })}
    </div>
  );
};

function withEnd<T>(pair: [T, T], index: 0 | 1, end: T): [T, T] {
  return index === 0 ? [end, pair[1]] : [pair[0], end];
}

export default DateRangeStringsEditor;
