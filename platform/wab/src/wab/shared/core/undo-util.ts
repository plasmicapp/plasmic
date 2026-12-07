import { arrayReversed } from "@/wab/shared/collections";
import { arrayEq, ensure } from "@/wab/shared/common";
import { ModelChange } from "@/wab/shared/core/observable-model";
import { isModelInst } from "@/wab/shared/model/model-meta";
import { omit, range } from "lodash";

/**
 * Undoes `changes`, most recent first. A collection change is undone by
 * assigning a new collection made from the field's current one, which may
 * have changed since (e.g. by concurrent edits).
 */
export function undoChanges(changes: ModelChange[]) {
  const reversedChange = arrayReversed(
    ensure(changes, "Expected a list of model changes to undo"),
  );
  for (const [changeIndex, change] of reversedChange.entries()) {
    const lastNode = change.changeNode;
    const { inst, field } = lastNode;
    if (change.type === "array-splice") {
      const arr: readonly unknown[] = inst[field];
      const end = change.index + change.added.length;
      const before = arr.slice(0, change.index);
      const spliced = arr.slice(change.index, end);
      const after = arr.slice(end);

      // Elements to be added by the undo. The important invariant is to ensure
      // we don't add a duplicate inst element. This needs to consider server
      // updates that may have mutated this array.
      const toAdd = change.removed.filter(
        (v) =>
          // Always add non-insts, which can't trigger the invariant.
          !isModelInst(v) ||
          // Add insts that aren't in the array.
          !arr.includes(v) ||
          // Add insts that are in the array but would be removed by undoing
          // this change or a later change to be undone.
          change.added.includes(v) ||
          reversedChange
            .slice(changeIndex + 1)
            .some(
              (c) =>
                c.type === "array-splice" &&
                c.changeNode.inst === inst &&
                c.changeNode.field === field &&
                c.added.includes(v),
            ),
      );
      if (arrayEq(spliced, change.added)) {
        // Simple path if the spliced elements are exactly the added elements.
        inst[field] = [...before, ...toAdd, ...after];
      } else {
        // Complex path otherwise (e.g. server update).
        // We'll try to remove all elements that have been added previously
        // by the change, and add `toAdd` elements at the provided index.
        const kept = arr.filter(
          (v) => !change.added.includes(v) && !toAdd.includes(v),
        );
        const index = Math.min(change.index, kept.length);
        inst[field] = [...kept.slice(0, index), ...toAdd, ...kept.slice(index)];
      }
    } else if (change.type === "array-update") {
      const arr: readonly unknown[] = inst[field];
      const setAt = (index: number) =>
        (inst[field] = arr.map((v, i) => (i === index ? change.oldValue : v)));
      if (arr[change.index] === change.newValue) {
        setAt(change.index);
      } else {
        // Index is stale (probably due to concurrent editing). We need to
        // resolve it somehow. If there's just one index in the array with the
        // updated value, maybe the desired position got shifted; otherwise,
        // maybe the value was replaced by another one, but we still want to
        // update the same index; otherwise, assume the value has been deleted
        // and don't update it.
        // TODO: We might need a better approach.
        const indexes = range(arr.length).filter(
          (i) => arr[i] === change.newValue,
        );
        // We might have several indexes, e.g., if it's an array of strings (but
        // hopefully at most one when it's an array of instances).
        if (indexes.length === 1) {
          // Assume the desired element got shifted
          setAt(indexes[0]);
        } else if (arr[change.index] != null) {
          // Since the value is not null (not out of bounds), we might want
          // to asusme that someone else just updated the same position and not
          // deleted it.
          setAt(change.index);
        }
      }
    } else if (change.type === "obj-add") {
      inst[field] = omit(inst[field], change.key);
    } else if (change.type === "obj-update" || change.type === "obj-delete") {
      inst[field] = { ...inst[field], [change.key]: change.oldValue };
    } else if (change.type === "update") {
      inst[field] = change.oldValue;
    } else {
      throw new Error(`Unknown change type ${(change as any).type}`);
    }
  }
}
