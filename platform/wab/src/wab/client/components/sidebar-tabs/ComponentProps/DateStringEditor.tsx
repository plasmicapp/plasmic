import styles from "@/wab/client/components/sidebar-tabs/ComponentProps/DateStringEditor.module.scss";
import { DateTimePicker } from "@/wab/client/components/time/DateTimePicker";
import {
  formatDateMediumTimeShort,
  localTimeZone,
  parseIsoString,
  toIsoString,
} from "@/wab/shared/utils/date-utils";
import React from "react";

/**
 * Edits a date prop, an ISO string in UTC. The zone only changes how the time
 * is entered and shown, so it isn't stored. Clearing the picker doesn't unset
 * the prop, since that's done from the prop's menu.
 */
const DateStringEditor = ({
  onChange,
  value,
  disabled,
  defaultValueHint,
  "data-plasmic-prop": dataPlasmicProp,
}: {
  onChange: (value: string) => void;
  value?: string;
  disabled?: boolean;
  defaultValueHint?: string;
  "data-plasmic-prop"?: string;
}) => {
  const [timeZone, setTimeZone] = React.useState(localTimeZone);
  const instant = parseIsoString(value);
  return (
    <div
      className={styles.DateStringEditor}
      data-plasmic-prop={dataPlasmicProp}
    >
      <DateTimePicker
        aria-label="Date"
        value={instant?.toZonedDateTimeISO(timeZone) ?? null}
        onChange={(picked, newTimeZone) => {
          setTimeZone(newTimeZone);
          if (
            picked &&
            picked.epochMilliseconds !== instant?.epochMilliseconds
          ) {
            onChange(toIsoString(picked));
          }
        }}
        isDisabled={disabled}
      />
      {!value && defaultValueHint && (
        <DefaultValueHint hint={defaultValueHint} />
      )}
    </div>
  );
};

/** E.g. "Default: Nov 26, 2026, 9:00 AM" in the viewer's zone. */
export function DefaultValueHint({ hint }: { hint: string }) {
  const instant = parseIsoString(hint);
  return (
    <div className={styles.hint}>
      Default: {instant ? formatDateMediumTimeShort(instant) : hint}
    </div>
  );
}

export default DateStringEditor;
