import { expect } from "@playwright/test";
import { test } from "../fixtures/test";
import {
  clickInCanvas,
  goToProject,
  rightclickInCanvas,
} from "../utils/studio-utils";
import { undoAndRedo } from "../utils/undo-and-redo";

test.describe("generic-slots", () => {
  let projectId: string;
  test.beforeEach(async ({ apiClient, page }) => {
    projectId = await apiClient.setupNewProject({ name: "generic-slots" });
    await goToProject(page, `/projects/${projectId}`);
  });

  test.afterEach(async ({ apiClient }) => {
    await apiClient.removeProjectAfterTest(
      projectId,
      "user2@example.com",
      "!53kr3tz!",
    );
  });

  test("can create, override content, edit default content", async ({
    page,
    models,
  }) => {
    await models.studio.leftPanel.addComponent("Widget");
    const widgetFrame = models.studio.frame
      .locator("iframe")
      .first()
      .contentFrame();
    await models.studio.leftPanel.addNewFrame();
    await models.studio.zoomOut();
    const artboardFrame = models.studio.frame
      .locator("iframe")
      .nth(1)
      .contentFrame();
    await models.studio.addNodeToSelectedFrame("Widget", 10, 10);
    await models.studio.rightPanel.componentNameInput.fill("widget1");
    await models.studio.addNodeToSelectedFrame("Widget", 10, 150);
    await models.studio.rightPanel.componentNameInput.fill("widget2");
    await rightclickInCanvas(
      widgetFrame.getByText("vertical stack", { exact: true }),
    );
    await models.studio.convertToSlotButton.click();
    const firstWidgetSlot = artboardFrame.getByText("Widget Slot").first();
    await clickInCanvas(firstWidgetSlot);
    await models.studio.insertTextNodeWithContent("so rough");
    await clickInCanvas(firstWidgetSlot);
    await models.studio.insertTextNodeWithContent("so tough");
    await rightclickInCanvas(artboardFrame.getByText("so tough"));
    await models.studio.revertSlotToDefaultButton.click();
    await clickInCanvas(widgetFrame.getByText("Widget Slot"));
    await models.studio.leftPanel.insertNode("Free box");
    await clickInCanvas(artboardFrame.getByText("free box"));
    await models.studio.leftPanel.insertNode("Text");

    await expect(artboardFrame.getByText("so rough")).toBeVisible();
    await expect(artboardFrame.getByText("Enter some text")).toBeVisible();
    await undoAndRedo(page);
    await expect(artboardFrame.getByText("so rough")).toBeVisible();
    await expect(artboardFrame.getByText("Enter some text")).toBeVisible();
    await models.studio.withinLiveMode(async (liveFrame) => {
      await expect(liveFrame.locator("body")).toBeVisible();
      await expect(liveFrame.getByText("so rough")).toBeVisible();
      await expect(liveFrame.getByText("Enter some text")).toBeVisible();
    });
  });
});
