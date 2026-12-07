import { DateTimePicker } from "@/wab/client/components/time/DateTimePicker";
import { ExactTime } from "@/wab/shared/utils/date-utils";
import * as React from "react";
import { Temporal } from "temporal-polyfill";

export interface ExactTimePlaygroundProps {
  initialDateTime?: string;
  initialTimeZone: string;
  initialZoned?: boolean;
  children: (props: {
    value: ExactTime;
    zoned: Temporal.ZonedDateTime;
  }) => React.ReactNode;
}

/**
 * Picks a time and zone with {@link DateTimePicker}, and passes it to children
 * as an Instant or a ZonedDateTime. Starts 5 seconds from now, so relative
 * times can be seen changing.
 */
export function ExactTimePlayground({
  initialDateTime,
  initialTimeZone,
  initialZoned,
  children,
}: ExactTimePlaygroundProps) {
  const [zoned, setZoned] = React.useState(() =>
    initialDateTime
      ? Temporal.PlainDateTime.from(initialDateTime).toZonedDateTime(
          initialTimeZone,
        )
      : Temporal.Now.zonedDateTimeISO(initialTimeZone)
          .add({ seconds: 5 })
          .round({ smallestUnit: "second", roundingMode: "floor" }),
  );
  const [isZoned, setIsZoned] = React.useState(initialZoned);

  const value = isZoned === false ? zoned.toInstant() : zoned;

  return (
    <div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          marginBottom: 16,
        }}
      >
        <div style={{ width: 360 }}>
          <DateTimePicker
            aria-label="Date and time"
            value={zoned}
            onChange={(picked) => {
              if (picked) {
                setZoned(picked);
              }
            }}
          />
        </div>
        {isZoned !== undefined &&
          (
            [
              [false, "Instant"],
              [true, "ZonedDateTime"],
            ] as const
          ).map(([z, label]) => (
            <label key={label}>
              <input
                type="radio"
                name="zoned"
                checked={isZoned === z}
                onChange={() => setIsZoned(z)}
              />{" "}
              {label}
            </label>
          ))}
      </div>
      {children({ value, zoned })}
    </div>
  );
}
