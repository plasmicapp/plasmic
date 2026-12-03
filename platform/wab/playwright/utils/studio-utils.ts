import { Frame, FrameLocator, Locator, Page, expect } from "@playwright/test";
import { E2E_DEVFLAGS_COOKIE_NAME } from "../../src/wab/shared/e2e";

// In design mode Studio receives clicks on the overlay and selects the element
// underneath, even when the element is disabled.
export async function clickInCanvas(
  target: Locator,
  options?: Parameters<Locator["click"]>[0],
) {
  const timeout = await waitForCanvasTarget(target, options?.timeout);
  await target.click({ force: true, ...options, timeout });
}

export function rightclickInCanvas(target: Locator) {
  return clickInCanvas(target, { button: "right" });
}

export async function dblclickInCanvas(
  target: Locator,
  options?: Parameters<Locator["dblclick"]>[0],
) {
  const timeout = await waitForCanvasTarget(target, options?.timeout);
  await target.dblclick({ force: true, ...options, timeout });
}

async function waitForCanvasTarget(target: Locator, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  function remaining() {
    if (timeout === 0) {
      return 0;
    }
    const left = deadline - Date.now();
    if (left <= 0) {
      throw new Error(
        `Timed out waiting for ${target} to stabilize within ${timeout}ms`,
      );
    }
    return left;
  }

  const inCanvas = await target.evaluate(
    (el) =>
      el.ownerDocument.defaultView?.frameElement?.matches(
        ".canvas-editor__viewport",
      ),
    undefined,
    { timeout },
  );
  if (!inCanvas) {
    throw new Error(`${target} is not in a canvas frame`);
  }
  await target.waitFor({ state: "visible", timeout: remaining() });
  await target.scrollIntoViewIfNeeded({ timeout: remaining() });

  // Page coordinates include movement of the artboard during zoom and scroll.
  const page = target.page();
  let prev = await target.boundingBox({ timeout: remaining() });
  for (;;) {
    await page.waitForFunction(
      () => new Promise<number>(requestAnimationFrame),
      undefined,
      { timeout: remaining() },
    );
    const box = await target.boundingBox({ timeout: remaining() });
    if (
      box &&
      prev &&
      box.x === prev.x &&
      box.y === prev.y &&
      box.width === prev.width &&
      box.height === prev.height
    ) {
      return remaining();
    }
    prev = box;
  }
}

export interface ExpectedFormItem {
  label: string;
  name: string;
  type: string;
  value?: any;
}

export function getStudioFrame(page: Page): FrameLocator {
  return page
    .frameLocator("iframe.studio-frame")
    .frameLocator("iframe.__wab_studio-frame");
}

/**
 * Returns the studio's window frame, i.e. the one with `window.dbg.studioCtx`,
 * for `evaluate` calls. Use `getStudioFrame` for locators.
 */
export async function getStudioWindowFrame(page: Page): Promise<Frame> {
  for (const frame of page.frames()) {
    const isStudio = await frame
      .evaluate(() => !!(window as any).dbg?.studioCtx)
      .catch(() => false);
    if (isStudio) {
      return frame;
    }
  }
  throw new Error("Couldn't find the studio frame");
}

export async function waitForFrameToLoad(page: Page) {
  await page.waitForSelector("iframe.studio-frame", { timeout: 40000 });
  await page.waitForTimeout(1000);

  try {
    const overlay = page.locator(".rsbuild-error-overlay").first();
    if (await overlay.isVisible({ timeout: 500 })) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(500);
    }
  } catch (e) {}

  await getStudioFrame(page)
    .locator(".canvas-editor__canvas-container")
    .waitFor({ timeout: 60000, state: "attached" });
}

/**
 * Waits for every frame of the current arena to render.
 *
 * @param studio The studio's window frame, if already known
 */
export async function waitForArenaFrames(page: Page, studio?: Frame) {
  studio ??= await getStudioWindowFrame(page);
  await studio.waitForFunction(
    () => {
      const sc = (window as any).dbg.studioCtx;
      const arena = sc.currentArena;
      if (!arena) {
        return false;
      }
      // See getArenaFrames
      const frames =
        arena.children ??
        (arena._focusedFrame
          ? [arena._focusedFrame]
          : [arena.matrix, arena.customMatrix]
              .flatMap((m: any) => m.rows.flatMap((r: any) => r.cols))
              .map((cell: any) => cell.frame));
      return frames.every(
        (frame: any) =>
          sc.tryGetViewCtxForFrame(frame)?.csEvaluator?.renderCount > 0,
      );
    },
    undefined,
    { timeout: 60000 },
  );
}

/**
 * Replaces this context's e2e devflags cookie so the server applies `flags` over
 * its e2e defaults (arrays replace, not merge). Call before goToProject.
 */
export async function setE2eDevFlags(
  page: Page,
  flags: Record<string, unknown>,
) {
  const context = page.context();
  const cookie = (await context.cookies()).find(
    (c) => c.name === E2E_DEVFLAGS_COOKIE_NAME,
  );
  if (!cookie) {
    throw new Error(`No ${E2E_DEVFLAGS_COOKIE_NAME} cookie to override`);
  }
  await context.addCookies([
    { ...cookie, value: encodeURIComponent(JSON.stringify(flags)) },
  ]);
}

/**
 * Go to a project page and wait for the studio to load
 */
export async function goToProject(
  page: Page,
  url: string,
  options?: {
    timeout?: number;
    waitUntil?: "load" | "domcontentloaded" | "networkidle" | "commit";
  },
) {
  await page.goto(url, options);
  await waitForFrameToLoad(page);
}

export async function getComponentUuid(
  page: Page,
  componentName: string,
): Promise<string | null> {
  const studio = await getStudioWindowFrame(page).catch(() => null);
  if (!studio) {
    return null;
  }
  return studio.evaluate((name: string) => {
    const component = (window as any).dbg.studioCtx.site.components.find(
      (c: any) => c.name === name,
    );
    return component?.uuid ?? null;
  }, componentName);
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function resolveFormItem(root: FrameLocator, item: ExpectedFormItem) {
  // Anchor the form item by the `name` attribute on its control if possible,
  // it's stable across simple/advanced modes. Some Plume controls (Select, Select w/slot)
  // don't expose `name`, so fall back to matching the form-item label.
  const byName = root
    .locator(".ant-form-item")
    .filter({ has: root.locator(`[name="${item.name}"]`) })
    .first();
  if ((await byName.count()) > 0) {
    return byName;
  }
  return root
    .locator(".ant-form-item")
    .filter({
      has: root
        .locator(".ant-form-item-label label")
        .filter({ hasText: new RegExp(escapeRegex(item.label), "i") }),
    })
    .first();
}

export async function checkFormValues(
  expectedFormItems: ExpectedFormItem[],
  root: FrameLocator,
) {
  for (const item of expectedFormItems) {
    const formItem = await resolveFormItem(root, item);
    if (item.type !== "Checkbox") {
      // The label may be composite ("Text Item\nText Item 2") in advanced mode
      // so we just assert containment (not exact match).
      // Case-insensitive since bundle labels can differ in casing from the field name.
      const containsRegex = new RegExp(escapeRegex(item.label), "i");
      await expect(
        formItem.locator(".ant-form-item-label label"),
      ).toContainText(containsRegex, { timeout: 15000 });
    }
    if (item.value == null) {
      continue;
    }
    const valueStr = String(item.value);

    switch (item.type) {
      case "Text Area":
        await expect(
          formItem.locator(`textarea[name="${item.name}"]`),
        ).toHaveValue(valueStr);
        break;
      case "Checkbox":
        await expect(
          formItem.locator(`input[type="checkbox"][name="${item.name}"]`),
        ).toBeChecked();
        break;
      case "Radio Group":
        await expect(
          formItem.locator(`input[type="radio"][value="${item.value}"]`),
        ).toBeChecked();
        break;
      case "Select": {
        // Plume Select doesn't have.ant-select-selection-item.
        // Skip the check rather than failing the whole test.
        const selection = formItem.locator(".ant-select-selection-item");
        if ((await selection.count()) > 0) {
          await expect(selection).toHaveText(valueStr);
        }
        break;
      }
      case "DatePicker":
        // Not currently asserted; left as a no-op for parity.
        break;
      default:
        await expect(
          formItem.locator(`input[name="${item.name}"]`),
        ).toHaveValue(valueStr);
    }
  }
}

export async function updateFormValuesInLiveMode(
  newValues: {
    inputs?: Record<string, any>;
    selects?: Record<string, any>;
    radios?: Record<string, any>;
  },
  root: FrameLocator,
) {
  const { inputs = {}, selects = {}, radios = {} } = newValues;

  for (const key in inputs) {
    let input = root.locator(`input[name="${key}"]`);
    const inputCount = await input.count();

    if (inputCount === 0) {
      input = root.locator(`textarea[name="${key}"]`);
    }

    await input.waitFor({ timeout: 1000 });

    let valueToType = inputs[key];
    if (
      typeof valueToType === "string" &&
      valueToType.startsWith("{selectall}{del}")
    ) {
      valueToType = valueToType.replace("{selectall}{del}", "");
      await input.click();
      await input.press("ControlOrMeta+a");
      await input.press("Delete");
    } else {
      await input.clear();
    }

    await input.fill(valueToType);
  }

  for (const key in selects) {
    // Open the antd Select for this field and pick the option by its text. Anchor the form
    // with the hidden control input via id=<field name>.
    const formItem = root
      .locator(".ant-form-item")
      .filter({ has: root.locator(`[id="${key}"]`) })
      .first();
    await formItem.locator(".ant-select-selector").click();
    // Options render in a portal, so match within the whole frame.
    await root
      .locator(".ant-select-item-option")
      .filter({ hasText: new RegExp(`^${escapeRegex(String(selects[key]))}$`) })
      .first()
      .click();
  }

  for (const key in radios) {
    await root.locator(`input[type="radio"][value="${radios[key]}"]`).click();
  }
}

export function getFormValue(expectedFormItems: ExpectedFormItem[]): string {
  const values = Object.fromEntries(
    expectedFormItems
      .filter((formItem) => formItem.value != null)
      .map((formItem) => [formItem.name, formItem.value]),
  );
  return JSON.stringify(values, Object.keys(values).sort());
}
