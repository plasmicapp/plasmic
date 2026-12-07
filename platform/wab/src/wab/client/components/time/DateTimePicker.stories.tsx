import {
  DateTimePicker,
  DateTimePickerProps,
} from "@/wab/client/components/time/DateTimePicker";
import { ensure } from "@/wab/shared/common";
import { localTimeZone } from "@/wab/shared/utils/date-utils";
import type { Meta, StoryObj } from "@storybook/react";
import * as React from "react";
import { I18nProvider, useLocale } from "react-aria-components";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import { Temporal } from "temporal-polyfill";

/**
 * Keeps the picked time in state and shows it, for checking in tests. While
 * empty, it shows the zone a time would be entered in, which the value carries
 * otherwise.
 */
function ControlledDateTimePicker(
  props: Omit<DateTimePickerProps, "value" | "onChange"> & {
    onChange?: DateTimePickerProps["onChange"];
    /** A zoned ISO time, e.g. "2026-11-26T09:00[America/New_York]". */
    initialValue?: string;
    width?: number;
  },
) {
  const { initialValue, width = 300, onChange, ...rest } = props;
  const [value, setValue] = React.useState(() =>
    initialValue ? Temporal.ZonedDateTime.from(initialValue) : null,
  );
  const [timeZone, setTimeZone] = React.useState(
    () => value?.timeZoneId ?? props.timeZone ?? localTimeZone(),
  );
  return (
    <div style={{ width, display: "flex", flexDirection: "column" }}>
      <DateTimePicker
        {...rest}
        value={value}
        onChange={(newValue, newTimeZone) => {
          onChange?.(newValue, newTimeZone);
          setValue(newValue);
          setTimeZone(newTimeZone);
        }}
      />
      <output style={{ marginTop: 16, fontSize: 11 }}>
        Value: {value?.toString({ smallestUnit: "minute" }) ?? "none"}
      </output>
      {!value && (
        <output style={{ fontSize: 11 }}>Time zone: {timeZone}</output>
      )}
    </div>
  );
}

export default {
  component: ControlledDateTimePicker,
  args: {
    label: "Start",
    initialValue: "2026-11-26T09:00[America/New_York]",
  },
} as Meta<typeof ControlledDateTimePicker>;

type Story = StoryObj<typeof ControlledDateTimePicker>;

const NEW_YORK_9AM = "2026-11-26T09:00-05:00[America/New_York]";

const openTimeZoneList = async (canvasElement: HTMLElement) => {
  await userEvent.click(
    within(canvasElement).getByRole("button", { name: /Time zone:/ }),
  );
  return screen.findByRole("searchbox", { name: "Search time zones" });
};

export const Default: Story = {};

/**
 * Hovering anywhere on the picker, or focusing it with the keyboard, shows the
 * time in the viewer's zone and UTC. The zone list and calendar hide it, since
 * they'd cover it.
 */
export const TimeTooltip: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    canvas.getByRole("spinbutton", { name: /hour/ }).focus();
    await userEvent.tab();
    const minute = canvas.getByRole("spinbutton", { name: /minute/ });
    await expect(minute).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("tooltip")).toBeVisible());
    minute.blur();
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    const month = canvas.getByRole("spinbutton", { name: /month/ });
    await userEvent.hover(month);
    const tooltip = await screen.findByRole("tooltip");
    await waitFor(() => expect(tooltip).toBeVisible());
    // Checks the description, since in a zone like Europe/London, the
    // viewer's row and the UTC row can show the same time.
    await expect(
      within(tooltip).getByRole("group").getAttribute("aria-label"),
    ).toContain("Thursday, November 26, 2026 at 2:00 PM, UTC");
    await userEvent.unhover(month);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    const zoneButton = canvas.getByRole("button", { name: /Time zone:/ });
    await userEvent.hover(zoneButton);
    await waitFor(() => expect(screen.getByRole("tooltip")).toBeVisible());
    await openTimeZoneList(canvasElement);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());

    await userEvent.hover(month);
    await waitFor(() => expect(screen.getByRole("tooltip")).toBeVisible());
    await userEvent.click(month);
    await screen.findByRole("grid");
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  },
};

/**
 * Empty, entering a time in the viewer's zone. The zone can be changed while
 * empty, and typing enters the time in it.
 */
export const Empty: Story = {
  args: {
    initialValue: undefined,
    onChange: fn(),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(`Time zone: ${localTimeZone()}`),
    ).toBeVisible();

    await openTimeZoneList(canvasElement);
    await userEvent.keyboard("tokyo");
    await userEvent.click(await screen.findByRole("option", { name: /Tokyo/ }));
    await waitFor(() =>
      expect(canvas.getByText("Time zone: Asia/Tokyo")).toBeVisible(),
    );
    await expect(args.onChange).toHaveBeenLastCalledWith(null, "Asia/Tokyo");
    await expect(canvas.getByText("Value: none")).toBeVisible();

    await userEvent.click(canvas.getByRole("spinbutton", { name: /month/ }));
    // Each segment moves to the next once it's full.
    await userEvent.keyboard("11262026");
    await userEvent.keyboard("0900");
    await waitFor(() =>
      expect(
        canvas.getByText("Value: 2026-11-26T09:00+09:00[Asia/Tokyo]"),
      ).toBeVisible(),
    );
  },
};

/** Empty, entering a time in the zone given by the timeZone prop. */
export const TimeZoneProp: Story = {
  args: {
    initialValue: undefined,
    timeZone: "Asia/Tokyo",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", {
        name: "Time zone: Japan Standard Time (GMT+9)",
      }),
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("spinbutton", { name: /month/ }));
    await userEvent.keyboard("112620260900");
    await waitFor(() =>
      expect(
        canvas.getByText("Value: 2026-11-26T09:00+09:00[Asia/Tokyo]"),
      ).toBeVisible(),
    );
  },
};

/** The value's zone takes precedence over the timeZone prop. */
export const ValueTimeZoneOverridesProp: Story = {
  args: {
    timeZone: "Asia/Tokyo",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "Time zone: Eastern Time (EST)" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("spinbutton", { name: /hour/ }),
    ).toHaveTextContent("9");
  },
};

/** Zone names depend on the picked time, e.g. EDT in the summer. */
export const DaylightSavingTime: Story = {
  args: {
    initialValue: "2026-07-01T09:00[America/New_York]",
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", {
        name: "Time zone: Eastern Time (EDT)",
      }),
    ).toBeVisible();
  },
};

export const Disabled: Story = {
  args: {
    isDisabled: true,
  },
};

/**
 * The calendar opens while the month, day or year is focused, leaving focus
 * there to keep typing, and closes for the time or Escape. Picking a day keeps
 * the time of day, and moves focus to the hour.
 */
export const Calendar: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const month = canvas.getByRole("spinbutton", { name: /month/ });
    await userEvent.click(month);
    await screen.findByRole("grid");
    await expect(month).toHaveFocus();

    await userEvent.keyboard("{ArrowRight}");
    await expect(canvas.getByRole("spinbutton", { name: /day/ })).toHaveFocus();
    await expect(screen.getByRole("grid")).toBeVisible();

    await userEvent.click(canvas.getByRole("spinbutton", { name: /hour/ }));
    await waitFor(() => expect(screen.queryByRole("grid")).toBeNull());

    const year = canvas.getByRole("spinbutton", { name: /year/ });
    await userEvent.click(year);
    await screen.findByRole("grid");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("grid")).toBeNull());
    await expect(year).toHaveFocus();

    await userEvent.click(canvas.getByRole("spinbutton", { name: /day/ }));
    const grid = await screen.findByRole("grid");
    await userEvent.click(within(grid).getByRole("button", { name: /30/ }));
    await waitFor(() =>
      expect(
        canvas.getByText("Value: 2026-11-30T09:00-05:00[America/New_York]"),
      ).toBeVisible(),
    );
    await waitFor(() => expect(screen.queryByRole("grid")).toBeNull());
    await expect(
      canvas.getByRole("spinbutton", { name: /hour/ }),
    ).toHaveFocus();
  },
};

/** Clearing a segment clears the value, but keeps the zone. */
export const ClearSegment: Story = {
  args: {
    onChange: fn(),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("spinbutton", { name: /day/ }));
    await userEvent.keyboard("{Backspace}{Backspace}");
    await waitFor(() =>
      expect(args.onChange).toHaveBeenLastCalledWith(null, "America/New_York"),
    );
    await expect(canvas.getByText("Value: none")).toBeVisible();
    await expect(canvas.getByText("Time zone: America/New_York")).toBeVisible();
  },
};

/**
 * The zone list opens with its search focused, scrolled to the picked zone.
 * Escape closes it without changing the zone. A zone can be found by its city
 * or generic name and picked with Enter, or clicked, which keeps the same
 * instant, shown in the new zone.
 */
export const TimeZoneList: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const search = await openTimeZoneList(canvasElement);
    await waitFor(() => expect(search).toHaveFocus());
    const picked = await screen.findByRole("option", { selected: true });
    await expect(picked).toHaveTextContent("New York");
    await waitFor(() => expect(picked).toBeVisible());

    await userEvent.keyboard("tokyo");
    await screen.findByRole("option", { name: /Tokyo/ });
    // A zone with a region is found by its city and shown with both.
    await userEvent.clear(search);
    await userEvent.keyboard("la rioja");
    await screen.findByRole("option", { name: /Argentina \/ La Rioja/ });
    // The first Escape clears the search, the second closes the list.
    await userEvent.keyboard("{Escape}{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    await expect(canvas.getByText(`Value: ${NEW_YORK_9AM}`)).toBeVisible();

    await openTimeZoneList(canvasElement);
    await userEvent.keyboard("pacific time");
    await screen.findByRole("option", { name: /Los Angeles/ });
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    await expect(
      canvas.getByText(/Value: 2026-11-26T06:00-08:00\[America\/.*\]/),
    ).toBeVisible();

    await openTimeZoneList(canvasElement);
    await userEvent.keyboard("tokyo");
    await userEvent.click(await screen.findByRole("option", { name: /Tokyo/ }));
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    await expect(
      canvas.getByText("Value: 2026-11-26T23:00+09:00[Asia/Tokyo]"),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", {
        name: "Time zone: Japan Standard Time (GMT+9)",
      }),
    ).toBeVisible();
  },
};

/**
 * In a locale picked from the list, as narrow as the sidebar, in a zone in its
 * country. The list has each locale React Aria has translations for, plus
 * en-MM. The test checks day first (de-DE), year first (ja-JP), the widest
 * (ko-KR), a zone whose abbreviation is clipped (en-MM), and right to left
 * (he-IL), where the zone button lines up with the box's left. The segments,
 * including whether the time is 12- or 24-hour, and zone names follow the
 * locale, while the tooltip follows the browser's.
 * Studio has no I18nProvider, so all of them follow the browser's there.
 */
export const Locales: Story = {
  render: (args) => <LocalePicker {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const { locale, offset, date, time, direction } of LOCALE_CASES) {
      await userEvent.selectOptions(
        canvas.getByRole("combobox", { name: "Locale" }),
        locale,
      );
      const section = canvas.getByRole("region", { name: locale });
      await expect(section).toHaveAttribute("dir", direction);
      const picker = within(section).getByRole("group", { name: "Start" });
      await expect(picker).toHaveTextContent(date);
      await expect(picker).toHaveTextContent(time);
      await expect(
        within(section).getByText(
          `Value: 2026-11-26T09:00${offset}[${LOCALE_TIME_ZONES[locale]}]`,
        ),
      ).toBeVisible();
    }
  },
};

/**
 * The locales React Aria has translations for, plus en-MM, each with a zone in
 * its country.
 */
const LOCALE_TIME_ZONES: Record<string, string> = {
  "ar-AE": "Asia/Dubai",
  "bg-BG": "Europe/Sofia",
  "cs-CZ": "Europe/Prague",
  "da-DK": "Europe/Copenhagen",
  "de-DE": "Europe/Berlin",
  "el-GR": "Europe/Athens",
  // A zone off by half an hour, abbreviated "GMT+6:30", longer than the zone
  // button, so it wraps after the "GMT".
  "en-MM": "Asia/Yangon",
  "en-US": "America/New_York",
  "es-ES": "Europe/Madrid",
  "et-EE": "Europe/Tallinn",
  "fi-FI": "Europe/Helsinki",
  "fr-FR": "Europe/Paris",
  "he-IL": "Asia/Jerusalem",
  "hr-HR": "Europe/Zagreb",
  "hu-HU": "Europe/Budapest",
  "it-IT": "Europe/Rome",
  "ja-JP": "Asia/Tokyo",
  "ko-KR": "Asia/Seoul",
  "lt-LT": "Europe/Vilnius",
  "lv-LV": "Europe/Riga",
  "nb-NO": "Europe/Oslo",
  "nl-NL": "Europe/Amsterdam",
  "pl-PL": "Europe/Warsaw",
  "pt-BR": "America/Sao_Paulo",
  "pt-PT": "Europe/Lisbon",
  "ro-RO": "Europe/Bucharest",
  "ru-RU": "Europe/Moscow",
  "sk-SK": "Europe/Bratislava",
  "sl-SI": "Europe/Ljubljana",
  "sr-SP": "Europe/Belgrade",
  "sv-SE": "Europe/Stockholm",
  "tr-TR": "Europe/Istanbul",
  "uk-UA": "Europe/Kyiv",
  "zh-CN": "Asia/Shanghai",
  "zh-TW": "Asia/Taipei",
};

/** What each tested locale shows at 9 AM in its zone. */
const LOCALE_CASES = [
  {
    locale: "de-DE",
    offset: "+01:00",
    date: "26.11.2026",
    time: "9:00",
    direction: "ltr",
  },
  {
    locale: "ja-JP",
    offset: "+09:00",
    date: "2026/11/26",
    time: "9:00",
    direction: "ltr",
  },
  {
    locale: "ko-KR",
    offset: "+09:00",
    date: "2026. 11. 26.",
    time: "9:00",
    direction: "ltr",
  },
  {
    locale: "en-MM",
    offset: "+06:30",
    date: "11/26/2026",
    time: "9:00",
    direction: "ltr",
  },
  {
    locale: "he-IL",
    offset: "+02:00",
    date: "26.11.2026",
    time: "9:00",
    direction: "rtl",
  },
];

/**
 * A locale list and a picker in that locale, starting at 9 AM in a zone in its
 * country.
 */
function LocalePicker(
  props: React.ComponentProps<typeof ControlledDateTimePicker>,
) {
  const selectId = React.useId();
  const [locale, setLocale] = React.useState("de-DE");
  const timeZone = ensure(
    LOCALE_TIME_ZONES[locale],
    `No time zone for locale ${locale}`,
  );
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 16,
      }}
    >
      <div style={{ display: "flex", gap: 8, fontSize: 11 }}>
        <label htmlFor={selectId}>Locale</label>
        <select
          id={selectId}
          value={locale}
          onChange={(e) => setLocale(e.target.value)}
        >
          {Object.keys(LOCALE_TIME_ZONES).map((l) => (
            <option key={l} value={l}>
              {l} · {new Intl.DisplayNames(["en"], { type: "language" }).of(l)}
            </option>
          ))}
        </select>
      </div>
      <I18nProvider locale={locale}>
        <LocaleSection>
          <ControlledDateTimePicker
            key={locale}
            {...props}
            initialValue={`2026-11-26T09:00[${timeZone}]`}
            width={172}
          />
        </LocaleSection>
      </I18nProvider>
    </div>
  );
}

/** A section in the locale's language and text direction. */
function LocaleSection({ children }: { children: React.ReactNode }) {
  const { locale, direction } = useLocale();
  return (
    <section aria-label={locale} lang={locale} dir={direction}>
      {children}
    </section>
  );
}
