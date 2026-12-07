import { mkStyleToken } from "@/wab/commons/StyleToken";
import { Bundler, FastBundler } from "@/wab/shared/bundler";
import { ComponentType } from "@/wab/shared/core/components";
import {
  ChangeRecorder,
  ModelChange,
} from "@/wab/shared/core/observable-model";
import { createSite } from "@/wab/shared/core/sites";
import { undoChanges } from "@/wab/shared/core/undo-util";
import { Component, Site, StyleToken } from "@/wab/shared/model/classes";
import { TplMgr } from "@/wab/shared/TplMgr";

const projectId = "project";

function setup() {
  // Load the site from the server, as Studio does
  const bundler = new FastBundler();
  const site = bundler.unbundleAndRecomputeParents(
    new Bundler().bundle(createSite(), projectId, ""),
    projectId,
  ) as Site;
  const recorder = new ChangeRecorder({ site });
  const addPage = recorder.withRecording(() =>
    new TplMgr({ site }).addComponent({
      name: "Page",
      type: ComponentType.Page,
    }),
  );
  const page = site.components[site.components.length - 1];
  const pageArena = site.pageArenas[site.pageArenas.length - 1];
  expect(pageArena.component).toBe(page);
  return { bundler, site, recorder, addPage, page, pageArena };
}

describe("undoChanges", () => {
  it("undoes and redoes adding a page", () => {
    const { site, recorder, addPage, page, pageArena } = setup();

    const undoAddPage = recorder.withRecording(() =>
      undoChanges(addPage.changes),
    );
    expect(site.components).not.toContain(page);
    expect(site.pageArenas).not.toContain(pageArena);

    recorder.withRecording(() => undoChanges(undoAddPage.changes));
    expect(site.components.filter((c) => c === page)).toHaveLength(1);
    expect(site.pageArenas.filter((a) => a === pageArena)).toHaveLength(1);
  });

  it("re-applies an unsaved change that a server update already has (PLA-13414)", () => {
    const { bundler, site, recorder, addPage, page, pageArena } = setup();

    // A save with the page reaches the server, but the change record is still
    // unsaved when a server update arrives (e.g. the save response hasn't been
    // handled yet, or it timed out), so the server update has the page too.
    const serverBundle = bundler.fastBundle(
      site,
      projectId,
      addPage.changes.map((change) => change.changeNode),
    );

    // Mirrors StudioCtx.fetchUpdatesInternal: revert the unsaved change,
    // apply the server update, then re-apply the change.
    const undoAddPage = recorder.withRecording(() =>
      undoChanges(addPage.changes),
    );
    recorder.withRecording(() =>
      bundler.unbundlePartial(
        JSON.parse(JSON.stringify(serverBundle)),
        projectId,
      ),
    );
    const replay = recorder.withRecording(() =>
      undoChanges(undoAddPage.changes),
    );

    expect(site.components.filter((c) => c === page)).toHaveLength(1);
    expect(site.pageArenas.filter((a) => a === pageArena)).toHaveLength(1);
    expect(replay.changes).toEqual([]);
  });

  it("leaves an unsaved addition where a server update moved it", () => {
    const { bundler, site, recorder, addPage, page } = setup();

    const serverBundle = bundler.fastBundle(
      site,
      projectId,
      addPage.changes.map((change) => change.changeNode),
    );

    const undoAddPage = recorder.withRecording(() =>
      undoChanges(addPage.changes),
    );
    let remote: Component | undefined;
    recorder.withRecording(() => {
      bundler.unbundlePartial(
        JSON.parse(JSON.stringify(serverBundle)),
        projectId,
      );
      // Another editor added a page and moved ours after it
      remote = new TplMgr({ site }).addComponent({
        name: "Remote",
        type: ComponentType.Page,
      });
      site.components = [...site.components.filter((c) => c !== page), page];
    });
    const serverOrder = [...site.components];
    expect(serverOrder.slice(-2)).toEqual([remote, page]);

    const replay = recorder.withRecording(() =>
      undoChanges(undoAddPage.changes),
    );

    expect(site.components).toEqual(serverOrder);
    expect(replay.changes).toEqual([]);
  });

  it("undoes a move made in one assignment", () => {
    const { site, recorder, page } = setup();
    recorder.withRecording(() =>
      new TplMgr({ site }).addComponent({
        name: "Other",
        type: ComponentType.Page,
      }),
    );
    const other = site.components[site.components.length - 1];
    const order = [...site.components];
    expect(order.slice(-2)).toEqual([page, other]);

    // Recorded as one splice whose `added` and `removed` both have `page`
    const move = recorder.withRecording(() => {
      site.components = [...site.components.slice(0, -2), other, page];
    });
    expect(move.changes).toHaveLength(1);

    recorder.withRecording(() => undoChanges(move.changes));
    expect(site.components).toEqual(order);
  });

  it("undoes a move that briefly has the instance twice", () => {
    const { site, recorder, page } = setup();
    const order = [...site.components];
    expect(order[order.length - 1]).toBe(page);

    // Insert at the new position before removing from the old one
    const move = recorder.withRecording(() => {
      site.components = [page, ...site.components];
      site.components = site.components.slice(0, -1);
    });
    expect(site.components[0]).toBe(page);

    recorder.withRecording(() => undoChanges(move.changes));
    expect(site.components).toEqual(order);
  });

  describe("when the array has changed since the splice", () => {
    // Each test sets `site.styleTokens` to what it is after a concurrent edit,
    // then undoes a splice recorded before that edit.
    const site = createSite();
    const [a, b, c, d, x, y, z] = ["a", "b", "c", "d", "x", "y", "z"].map(
      (name) => mkStyleToken({ name, type: "Color", value: "red" }),
    );
    const undoSplice = (
      current: StyleToken[],
      splice: { index: number; removed: StyleToken[]; added: StyleToken[] },
    ) => {
      site.styleTokens = current;
      const change: ModelChange = {
        type: "array-splice",
        object: current,
        ...splice,
        changeNode: { inst: site, field: "styleTokens" },
      };
      undoChanges([change]);
      return site.styleTokens.map((t) => t.name).join(",");
    };

    it("removes what the splice added and re-inserts what it removed", () => {
      // [a, b, c] → [a, y, c], then another editor inserted x at 1
      expect(
        undoSplice([a, x, y, c], { index: 1, removed: [b], added: [y] }),
      ).toBe("a,b,x,c");
    });

    it("leaves a removed inst where a server update put it", () => {
      // [a, c, z] → [a, x, y, z], then the server has b inserted and c restored
      // after it, instead of at the splice's index 1
      expect(
        undoSplice([a, b, c, z], { index: 1, removed: [c], added: [x, y] }),
      ).toBe("a,b,c,z");
    });

    it("undoes a move within the splice", () => {
      // [a, b, c] → [a, c, b], then another editor inserted x at 1
      expect(
        undoSplice([a, x, c, b], { index: 1, removed: [b, c], added: [c, b] }),
      ).toBe("a,b,c,x");
    });

    it("clamps the index when the array got shorter", () => {
      // [a, b, c, d] → [a, b, c, y], then another editor removed a and b
      expect(undoSplice([c, y], { index: 3, removed: [d], added: [y] })).toBe(
        "c,d",
      );
    });
  });
});
