import { showError } from "@/wab/client/ErrorNotifications";
import { MenuBuilder } from "@/wab/client/components/menu-builder";
import { ExperimentsMenu } from "@/wab/client/components/top-bar/ExperimentsMenu";
import { ExperimentsState } from "@/wab/client/components/top-bar/ExperimentsState";
import MenuButton from "@/wab/client/components/widgets/MenuButton";
import type {
  ExperimentOverrides,
  TopFrameApi,
} from "@/wab/client/frame-ctx/top-frame-api";
import type { StudioCtx } from "@/wab/client/studio-ctx/StudioCtx";
import { ensure } from "@/wab/shared/common";
import { DEVFLAGS } from "@/wab/shared/devflags";
import { getVisibleExperiments } from "@/wab/shared/experiments";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { mock } from "vitest-mock-extended";

vi.mock("@/wab/client/ErrorNotifications", () => ({ showError: vi.fn() }));
vi.mock("@/wab/client/observability", () => ({
  analytics: () => ({ track: vi.fn() }),
}));

function setup(
  overrides: ExperimentOverrides = {
    dockview: { base: DEVFLAGS.dockview, stored: undefined, url: undefined },
    previewSteps: { base: false, stored: undefined, url: false },
  },
) {
  const api = mock<TopFrameApi>();
  const studio = mock<StudioCtx>({
    appCtx: { topFrameApi: api },
  });
  api.getExperimentOverrides.mockResolvedValue(overrides);
  api.setExperimentOverride.mockImplementation(async (key, value) => {
    ensure(overrides[key], "Expected a visible experiment").stored =
      value ?? undefined;
  });
  const state = new ExperimentsState(
    studio,
    getVisibleExperiments(
      [
        {
          key: "dockview",
          name: "Bottom panel",
          description: "",
          audience: "everyone",
        },
        {
          key: "previewSteps",
          name: "Interaction step preview",
          description: "",
          audience: "everyone",
        },
        {
          key: "codePreview",
          name: "Code preview",
          description: "",
          audience: "admin",
        },
      ],
      false,
    ),
  );
  return { api, studio, state };
}

it("restores defaults and resets only visible experiments", async () => {
  const overrides: ExperimentOverrides = {
    dockview: { base: true, stored: undefined, url: undefined },
    previewSteps: { base: true, stored: true, url: false },
    codePreview: { base: false, stored: true, url: undefined },
  };
  const { api, state } = setup(overrides);
  await state.refresh();
  await state.toggle("previewSteps");
  expect(api.setExperimentOverride).not.toHaveBeenCalled();
  await state.toggle("dockview");
  expect(api.setExperimentOverride).toHaveBeenLastCalledWith("dockview", false);
  await state.toggle("dockview");
  expect(api.setExperimentOverride).toHaveBeenLastCalledWith("dockview", null);
  expect(state.desired("dockview")).toBe(true);
  await state.reset();
  expect(api.setExperimentOverride).toHaveBeenLastCalledWith(
    "previewSteps",
    null,
  );
  expect(overrides.codePreview?.stored).toBe(true);
  expect(state.storedKeys).toEqual([]);
});

it("reloads only after all project edits are saved", async () => {
  const { api, studio, state } = setup();
  await state.refresh();
  await state.toggle("dockview");
  studio.needsSaving.mockReturnValue(true);
  studio.hasUnsavedChanges.mockReturnValueOnce(true).mockReturnValueOnce(false);
  await state.apply();
  expect(studio.save).toHaveBeenCalledOnce();
  expect(showError).toHaveBeenCalled();
  expect(api.applyExperiments).not.toHaveBeenCalled();
  studio.save.mockRejectedValueOnce(new Error("Offline"));
  await state.apply();
  expect(api.applyExperiments).not.toHaveBeenCalled();
  await state.apply();
  expect(api.applyExperiments).toHaveBeenCalledOnce();
});

it("keeps the submenu open for preference changes and dismisses it on trigger or Escape", async () => {
  const { api, state } = setup();
  render(
    <MenuButton
      menu={() => {
        const builder = new MenuBuilder();
        builder.genSection(undefined, (push) =>
          push(<ExperimentsMenu key="experiments" state={state} />),
        );
        return builder.build({ keepSubMenusOpen: true });
      }}
    />,
  );
  const trigger = screen.getByRole("button");
  fireEvent.click(trigger);
  fireEvent.mouseEnter(await screen.findByText("Experimental features"));
  const item = await screen.findByRole("menuitemcheckbox", {
    name: "Bottom panel",
  });
  expect(screen.queryByText("Plasmic team only")).toBeNull();
  const locked = screen.getByRole("menuitemcheckbox", { name: /Set by URL/ });
  expect(locked.getAttribute("aria-disabled")).toBe("true");
  fireEvent.keyDown(screen.getByText("Everything is applied"), {
    key: "Enter",
    keyCode: 13,
  });
  expect(api.applyExperiments).not.toHaveBeenCalled();
  fireEvent.click(item);
  await waitFor(() => expect(item.getAttribute("aria-checked")).toBe("true"));
  expect(screen.getByText("Reload to apply")).toBeTruthy();
  fireEvent.click(screen.getByText("Reset to defaults"));
  await screen.findByText("Everything is applied");
  fireEvent.click(trigger);
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  fireEvent.click(trigger);
  fireEvent.keyDown(await screen.findByText("Experimental features"), {
    key: "Escape",
  });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
});
