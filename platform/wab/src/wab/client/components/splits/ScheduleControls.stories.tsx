import ScheduleControls from "@/wab/client/components/splits/ScheduleControls";
import type { Meta, StoryObj } from "@storybook/react";
import * as React from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";

/** Keeps the condition in state, at the width of the right pane. */
function ControlledScheduleControls(props: { initialValue: string }) {
  const [value, setValue] = React.useState(props.initialValue);
  return (
    <div style={{ width: 280, display: "flex", flexDirection: "column" }}>
      <ScheduleControls value={value} onChange={setValue} />
      <output style={{ marginTop: 16, fontSize: 11, wordBreak: "break-all" }}>
        {value}
      </output>
    </div>
  );
}

export default {
  component: ControlledScheduleControls,
  args: {
    initialValue:
      '{"<=":["2026-11-26T17:00:00.000Z",{"var":"time"},"2026-12-01T01:00:00.000Z"]}',
  },
} as Meta<typeof ControlledScheduleControls>;

type Story = StoryObj<typeof ControlledScheduleControls>;

export const Default: Story = {};

/** A new schedule's empty condition. */
export const Empty: Story = {
  args: {
    initialValue: "{}",
  },
};

/**
 * Picking one end fills an empty other end with the same time. The filled end
 * follows the time as it's typed, until focus leaves the picker.
 */
export const PickingStartFillsEnd: Story = {
  args: {
    initialValue: "{}",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const start = within(canvas.getByRole("group", { name: "Start date" }));
    const end = within(canvas.getByRole("group", { name: "End date" }));
    const expectEnd = (name: RegExp, text: string) =>
      waitFor(() =>
        expect(end.getByRole("spinbutton", { name })).toHaveTextContent(text),
      );
    await userEvent.click(start.getByRole("spinbutton", { name: /month/ }));
    // The picker reports 9:03 AM on the first minute digit.
    await userEvent.keyboard("112620260930p");
    await expectEnd(/day/, "26");
    await expectEnd(/hour/, "9");
    await expectEnd(/minute/, "30");
    await expectEnd(/AM\/PM/, "PM");

    // Once focus has left, changing the start doesn't change the end.
    await userEvent.click(canvasElement);
    await userEvent.click(start.getByRole("spinbutton", { name: /hour/ }));
    await userEvent.keyboard("8");
    await waitFor(() =>
      expect(start.getByRole("spinbutton", { name: /hour/ })).toHaveTextContent(
        "8",
      ),
    );
    await expectEnd(/hour/, "9");
  },
};

/** Changing either picker's zone shows both ends in it, without saving. */
export const ChangeTimeZone: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const [startZone] = canvas.getAllByRole("button", { name: /Time zone:/ });
    await userEvent.click(startZone);
    await userEvent.keyboard("tokyo");
    await userEvent.click(await screen.findByRole("option", { name: /Tokyo/ }));
    await waitFor(() =>
      expect(
        canvas.getAllByRole("button", {
          name: "Time zone: Japan Standard Time (GMT+9)",
        }),
      ).toHaveLength(2),
    );
    await expect(canvas.getByText(args.initialValue)).toBeVisible();
  },
};

/** Changing an empty end's zone shows the other empty end in it too. */
export const ChangeTimeZoneWhileEmpty: Story = {
  args: {
    initialValue: "{}",
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const [startZone] = canvas.getAllByRole("button", { name: /Time zone:/ });
    await userEvent.click(startZone);
    await userEvent.keyboard("tokyo");
    await userEvent.click(await screen.findByRole("option", { name: /Tokyo/ }));
    await waitFor(() =>
      expect(
        canvas.getAllByRole("button", {
          name: "Time zone: Japan Standard Time (GMT+9)",
        }),
      ).toHaveLength(2),
    );
    await expect(canvas.getByText(args.initialValue)).toBeVisible();
  },
};
