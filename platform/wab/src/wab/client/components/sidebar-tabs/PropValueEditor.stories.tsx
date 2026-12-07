import { PropValueEditor } from "@/wab/client/components/sidebar-tabs/PropValueEditor";
import { SidebarModalProvider } from "@/wab/client/components/sidebar/SidebarModal";
import { SidebarSection } from "@/wab/client/components/sidebar/SidebarSection";
import { LabeledItemRow } from "@/wab/client/components/sidebar/sidebar-helpers";
import { sand6 } from "@/wab/styles/_tokens";
import type { Meta, StoryObj } from "@storybook/react";
import React from "react";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";

type Props = React.ComponentProps<typeof PropValueEditor>;

/**
 * Controls `value` with local state rather than `updateArgs()`, since an args
 * update during `play` remounts the story and resets the `fn()` mocks.
 */
function ControlledPropValueEditor(props: Props) {
  const [value, setValue] = React.useState(props.value);
  return (
    <PropValueEditor
      {...props}
      value={value}
      onChange={(newValue) => {
        props.onChange(newValue);
        setValue(newValue);
      }}
    />
  );
}

export default {
  component: PropValueEditor,
  render: (args) => <ControlledPropValueEditor {...args} />,
  args: {
    attr: "Attr",
    label: "Label",
    value: undefined,
    onChange: fn(),
  },
  // updateArgs re-runs loaders, and the default mock restore can
  // wipe the onChange call before the play function asserts it.
  parameters: { test: { restoreMocks: false } },
  decorators: [
    (Story, { args }) => (
      <SidebarModalProvider>
        <RightPaneRow label={args.label}>
          <Story />
        </RightPaneRow>
      </SidebarModalProvider>
    ),
  ],
} as Meta<typeof PropValueEditor>;

/**
 * Shows the editor in a prop row of a right pane section, at the pane's default
 * width, so it gets as much room as it does in Studio.
 */
function RightPaneRow(props: { label: string; children: React.ReactNode }) {
  return (
    <div
      style={{
        // $right-pane-content-width + $scroll-width + $right-pane-padding * 2
        width: 280 + 7 + 8 * 2,
        background: "white",
        border: `1px solid ${sand6}`,
      }}
    >
      <SidebarSection title="Props">
        <LabeledItemRow label={props.label} noMenuButton>
          <div className="flex-col fill-width flex-align-start">
            {props.children}
          </div>
        </LabeledItemRow>
      </SidebarSection>
    </div>
  );
}

export const boolean: StoryObj<typeof PropValueEditor> = {
  args: {
    propType: "boolean",
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const editor = canvas.getByRole("switch");
    await userEvent.click(editor);
    await waitFor(() => expect(args.onChange).toHaveBeenCalledWith(true));
  },
};

export const number: StoryObj<typeof PropValueEditor> = {
  args: {
    propType: "number",
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const editor = canvas.getByRole("spinbutton");
    await userEvent.click(editor);
    await userEvent.type(editor, "2023");
    // doesn't work because of antd
    // https://github.com/ant-design/ant-design/issues/43251
    // await userEvent.keyboard("{Enter}");
    // instead, click outside
    await userEvent.click(canvasElement);
    await waitFor(() => expect(args.onChange).toHaveBeenCalledWith(2023));
  },
};

export const href: StoryObj<typeof PropValueEditor> = {
  args: {
    propType: "href",
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const editor = canvas.getByRole("textbox");
    await userEvent.type(editor, "https://plasmic.app{Enter}");
    await waitFor(() =>
      expect(args.onChange).toHaveBeenCalledWith("https://plasmic.app"),
    );
  },
};

export const dateString: StoryObj<typeof PropValueEditor> = {
  args: {
    propType: { type: "dateString" },
    value: "2026-11-26T17:00:00.000Z",
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("spinbutton", { name: /minute/ }));
    await userEvent.keyboard("{ArrowUp}");
    await waitFor(() =>
      expect(args.onChange).toHaveBeenCalledWith("2026-11-26T17:01:00.000Z"),
    );
  },
};

export const dateRangeStrings: StoryObj<typeof PropValueEditor> = {
  args: {
    propType: { type: "dateRangeStrings" },
    value: ["2026-11-26T17:00:00.000Z", "2026-11-30T17:00:00.000Z"],
    // Its own mock, since the shared one keeps calls from other stories.
    onChange: fn(),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const end = canvas.getByRole("group", { name: "End" });

    // The zone only changes how the end is shown, so it isn't stored.
    const [_startZone, endZone] = canvas.getAllByRole("button", {
      name: /Time zone:/,
    });
    await userEvent.click(endZone);
    await userEvent.keyboard("tokyo");
    await userEvent.click(await screen.findByRole("option", { name: /Tokyo/ }));
    const endDay = within(end).getByRole("spinbutton", { name: /day/ });
    await waitFor(() => expect(endDay).toHaveTextContent(/^1$/));
    await expect(args.onChange).not.toHaveBeenCalled();

    // Nov 30, 17:00 UTC is Dec 1, 02:00 in Tokyo, so this picks Dec 2 there.
    await userEvent.click(endDay);
    await userEvent.keyboard("{ArrowUp}");
    await waitFor(() =>
      expect(args.onChange).toHaveBeenCalledWith([
        "2026-11-26T17:00:00.000Z",
        "2026-12-01T17:00:00.000Z",
      ]),
    );
  },
};
