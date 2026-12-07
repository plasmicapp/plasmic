import styles from "@/wab/client/components/time/DateTimePicker.module.scss";
import { TimeTooltip } from "@/wab/client/components/time/TimeTooltip";
import CheckSvgIcon from "@/wab/client/plasmic/plasmic_kit_icons/icons/PlasmicIcon__CheckSvg";
import ChevronLeftSvgIcon from "@/wab/client/plasmic/plasmic_kit_icons/icons/PlasmicIcon__ChevronLeftSvg";
import ChevronRightSvgIcon from "@/wab/client/plasmic/plasmic_kit_icons/icons/PlasmicIcon__ChevronRightSvg";
import SearchSvgIcon from "@/wab/client/plasmic/plasmic_kit_icons/icons/PlasmicIcon__SearchSvg";
import {
  formatZoneGeneric,
  formatZoneShort,
  localTimeZone,
} from "@/wab/shared/utils/date-utils";
import { fromAbsolute } from "@internationalized/date";
import { uniq } from "lodash";
import * as React from "react";
import {
  Autocomplete,
  Button,
  Calendar,
  CalendarCell,
  CalendarGrid,
  DateInput,
  DatePicker,
  DateSegment,
  Dialog,
  DialogTrigger,
  Group,
  Heading,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  SearchField,
  Text,
  useFilter,
  useLocale,
} from "react-aria-components";
import { Temporal } from "temporal-polyfill";

export interface DateTimePickerProps {
  value: Temporal.ZonedDateTime | null;
  timeZone?: string;
  onChange: (value: Temporal.ZonedDateTime | null, timeZone: string) => void;
  /** Called when focus leaves the field and its calendar. */
  onBlur?: () => void;
  label?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  isDisabled?: boolean;
}

/** Date, time, and zone picker. */
export function DateTimePicker({
  value,
  timeZone: timeZoneProp,
  onChange,
  onBlur,
  label,
  isDisabled,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
}: DateTimePickerProps) {
  // referenceMs is used as the reference point in time for time zones.
  const mountedMs = React.useMemo(() => Date.now(), []);
  const referenceMs = value?.epochMilliseconds ?? mountedMs;

  const [fallbackTimeZone, setFallbackTimeZone] = React.useState(localTimeZone);
  const timeZone = value?.timeZoneId ?? timeZoneProp ?? fallbackTimeZone;

  const [isZoneListOpen, setZoneListOpen] = React.useState(false);
  const controlRef = React.useRef<HTMLDivElement>(null);
  const popoverRef = React.useRef<HTMLDivElement>(null);
  const calendar = useCalendarWhileEditingDate(controlRef, popoverRef, onBlur);

  const valueRacZdt = React.useMemo(
    () => (value ? fromAbsolute(value.epochMilliseconds, timeZone) : null),
    [value?.epochMilliseconds, timeZone],
  );
  const placeholderRacZdt = React.useMemo(
    () =>
      fromAbsolute(mountedMs, timeZone).set({
        hour: 0,
        minute: 0,
        second: 0,
        millisecond: 0,
      }),
    [timeZone],
  );

  return (
    <DatePicker
      className={styles.root}
      value={valueRacZdt}
      onChange={(newValueRacZdt) => {
        onChange(
          newValueRacZdt
            ? Temporal.Instant.fromEpochMilliseconds(
                newValueRacZdt.toDate().getTime(),
              ).toZonedDateTimeISO(timeZone)
            : null,
          timeZone,
        );
      }}
      placeholderValue={placeholderRacZdt}
      granularity="minute"
      hideTimeZone // hide DatePicker's built-in time zone readonly label
      isDisabled={isDisabled}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      isOpen={calendar.isOpen}
      onOpenChange={calendar.setOpen}
    >
      {/* Hidden while the calendar or zone list covers it. */}
      <TimeTooltip
        value={calendar.isOpen || isZoneListOpen ? null : value}
        className={styles.tooltipTarget}
      >
        {label && <Label className={styles.label}>{label}</Label>}
        <div
          ref={controlRef}
          className={styles.control}
          onFocus={calendar.onControlFocus}
          onBlur={calendar.onBlur}
          onKeyDown={calendar.onControlKeyDown}
        >
          <Group className={styles.group}>
            <DateInput key={timeZone}>
              {(segment) => (
                <DateSegment segment={segment} className={styles.segment} />
              )}
            </DateInput>
          </Group>
          <TimeZonePicker
            referenceMs={referenceMs}
            value={timeZone}
            onChange={(newTimeZone: string) => {
              setFallbackTimeZone(newTimeZone);
              if (value) {
                if (value.timeZoneId !== newTimeZone) {
                  onChange(value.withTimeZone(newTimeZone), newTimeZone);
                }
              } else {
                onChange(null, newTimeZone);
              }
            }}
            isOpen={isZoneListOpen}
            onOpenChange={setZoneListOpen}
            isDisabled={isDisabled}
          />
        </div>
      </TimeTooltip>
      <Popover
        ref={popoverRef}
        className={styles.popover}
        placement="bottom start"
        isNonModal
      >
        <div
          onBlur={calendar.onBlur}
          onMouseDown={(event) => event.preventDefault()}
        >
          <Calendar
            className={styles.calendar}
            autoFocus={false}
            onChange={calendar.onPick}
          >
            <header className={styles.calendarHeader}>
              <Button slot="previous" className={styles.calendarNavButton}>
                <ChevronLeftSvgIcon className={styles.icon} aria-hidden />
              </Button>
              <Heading className={styles.calendarHeading} />
              <Button slot="next" className={styles.calendarNavButton}>
                <ChevronRightSvgIcon className={styles.icon} aria-hidden />
              </Button>
            </header>
            <CalendarGrid className={styles.calendarGrid}>
              {(date) => (
                <CalendarCell date={date} className={styles.calendarCell} />
              )}
            </CalendarGrid>
          </Calendar>
        </div>
      </Popover>
    </DatePicker>
  );
}

/**
 * Opens the calendar while a month, day or year segment is focused, and closes
 * it when focus moves to the time, the zone button, or out of the picker.
 * Focus in the calendar itself keeps it open. Picking a day moves focus to the
 * hour, to go on to the time.
 */
function useCalendarWhileEditingDate(
  controlRef: React.RefObject<HTMLDivElement | null>,
  popoverRef: React.RefObject<HTMLDivElement | null>,
  onLeave: (() => void) | undefined,
) {
  const [isOpen, setOpen] = React.useState(false);

  // Focuses the hour once the calendar has closed. Doing it while open doesn't
  // stick: the picked day takes focus back, and when the popover unmounts, it
  // restores focus to the segment that opened it, which would reopen it.
  const focusHourOnClose = React.useRef(false);
  React.useEffect(() => {
    if (!isOpen && focusHourOnClose.current) {
      focusHourOnClose.current = false;
      controlRef.current
        ?.querySelector<HTMLElement>('[data-type="hour"]')
        ?.focus();
    }
  }, [isOpen]);

  return {
    isOpen,
    setOpen,
    onControlFocus: (event: React.FocusEvent) => {
      // Open for a month, day or year segment, rather than part of the time.
      const { target } = event;
      setOpen(
        target instanceof HTMLElement &&
          ["era", "year", "month", "day"].includes(target.dataset.type ?? ""),
      );
    },
    onBlur: (event: React.FocusEvent) => {
      const next = event.relatedTarget as Node | null;
      if (
        !controlRef.current?.contains(next) &&
        !popoverRef.current?.contains(next)
      ) {
        setOpen(false);
        onLeave?.();
      }
    },
    onControlKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === "Escape" && isOpen) {
        event.stopPropagation();
        setOpen(false);
      }
    },
    onPick: () => {
      focusHourOnClose.current = true;
      setOpen(false);
    },
  };
}

function TimeZonePicker({
  referenceMs,
  value,
  onChange,
  isOpen,
  onOpenChange: setOpen,
  isDisabled,
}: {
  referenceMs: number;
  value: string;
  onChange: (timeZone: string) => void;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  isDisabled?: boolean;
}) {
  const zoned =
    Temporal.Instant.fromEpochMilliseconds(referenceMs).toZonedDateTimeISO(
      value,
    );
  const { locale } = useLocale();
  const shortName = formatZoneShort(zoned, { locale });
  const fullName = `${formatZoneGeneric(zoned, { locale })} (${shortName})`;
  return (
    <DialogTrigger isOpen={isOpen} onOpenChange={setOpen}>
      <Button
        // Ignore the DatePicker's button props, which open the calendar.
        slot={null}
        className={styles.zoneButton}
        aria-label={`Time zone: ${fullName}`}
        isDisabled={isDisabled}
      >
        {/* The full name is in its label and the zone list. */}
        <span>{withOffsetBreak(shortName)}</span>
      </Button>
      <Popover className={styles.popover} placement="bottom end">
        <Dialog aria-label="Time zone">
          <TimeZoneList
            referenceMs={referenceMs}
            value={value}
            onSelect={(picked) => {
              onChange(picked);
              setOpen(false);
            }}
          />
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}

/**
 * Lets an offset zone name, e.g. "GMT+5:30", wrap after the "GMT", to fit the
 * zone button. Allows for locales' own words and bidi marks, e.g. he-IL's
 * "GMT‎+2‎".
 */
function withOffsetBreak(zoneName: string): React.ReactNode {
  const match = /^(\p{L}+)(\p{Cf}*[+\-−].*)$/u.exec(zoneName);
  if (!match) {
    return zoneName;
  }
  const [, prefix, offset] = match;
  return (
    <>
      {prefix}
      <wbr />
      {offset}
    </>
  );
}

function TimeZoneList({
  referenceMs,
  value,
  onSelect,
}: {
  referenceMs: number;
  value: string;
  onSelect: (timeZone: string) => void;
}) {
  const { locale } = useLocale();
  const options = React.useMemo(
    () => makeTimeZoneOptions(referenceMs, locale),
    [referenceMs, locale],
  );
  const { contains } = useFilter({ sensitivity: "base" });
  const viewerTimeZone = localTimeZone();

  // Start scrolled to the picked zone. The list fills in after mounting.
  const listRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const frame = requestAnimationFrame(() =>
      listRef.current
        ?.querySelector('[aria-selected="true"]')
        ?.scrollIntoView({ block: "center" }),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <Autocomplete filter={contains}>
      <SearchField
        autoFocus
        aria-label="Search time zones"
        className={styles.search}
      >
        <SearchSvgIcon className={styles.icon} aria-hidden />
        <Input placeholder="Search time zones" className={styles.searchInput} />
      </SearchField>
      <ListBox
        ref={listRef}
        aria-label="Time zones"
        className={styles.zoneList}
        items={options}
        selectionMode="single"
        selectedKeys={[value]}
        onSelectionChange={(keys) => {
          // Picking the selected zone again deselects it, so keep the zone.
          const [picked] = keys === "all" ? [] : [...keys];
          onSelect(picked === undefined ? value : String(picked));
        }}
        renderEmptyState={() => (
          <div className={styles.empty}>No matching time zones</div>
        )}
      >
        {(option) => (
          <ListBoxItem
            id={option.timeZone}
            textValue={option.searchText}
            className={styles.zoneOption}
          >
            {({ isSelected }) => (
              <>
                <div className={styles.zoneText}>
                  <Text slot="label">{option.city}</Text>
                  <Text slot="description" className={styles.zoneDetails}>
                    {option.timeZone === viewerTimeZone
                      ? `${option.details} · Your time zone`
                      : option.details}
                  </Text>
                </div>
                {isSelected && (
                  <CheckSvgIcon className={styles.icon} aria-hidden />
                )}
              </>
            )}
          </ListBoxItem>
        )}
      </ListBox>
    </Autocomplete>
  );
}

function makeTimeZoneOptions(referenceMs: number, locale: string) {
  return uniq([localTimeZone(), "UTC", ...Intl.supportedValuesOf("timeZone")])
    .filter((timeZone) => !timeZone.startsWith("Etc/"))
    .map((timeZone) => {
      // E.g. "Los Angeles" for America/Los_Angeles, and "North Dakota / New
      // Salem" for America/North_Dakota/New_Salem.
      const city = timeZone.includes("/")
        ? timeZone.split("/").slice(1).join(" / ").replaceAll("_", " ")
        : timeZone;

      const zoned =
        Temporal.Instant.fromEpochMilliseconds(referenceMs).toZonedDateTimeISO(
          timeZone,
        );
      const details = uniq([
        formatZoneGeneric(zoned, { locale }),
        formatZoneShort(zoned, { locale }),
      ])
        .filter((detail) => detail !== city)
        .join(" · ");
      return {
        timeZone,
        city,
        details,
        searchText: [timeZone, city, details].join(" ").toLowerCase(),
      };
    });
}
