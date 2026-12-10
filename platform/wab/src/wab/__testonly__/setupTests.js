import * as jestExtendedMatchers from "jest-extended";
import { expect, vi } from "vitest";

vi.mock("@/wab/shared/devflags", async (importOriginal) => {
  const flags = await importOriginal();
  flags.DEVFLAGS.hostUrl = "http://localhost";
  return flags;
});
expect.extend(jestExtendedMatchers);

function hasEquals(x) {
  return typeof x === "object" && x && "equals" in x;
}

expect.addEqualityTesters([
  (a, b) => {
    // MobX boxes use Vitest's default equality.
    if (
      hasEquals(a) &&
      hasEquals(b) &&
      a.constructor.name !== "ObservableValue" &&
      b.constructor.name !== "ObservableValue"
    ) {
      return a.equals(b) && b.equals(a);
    }
    return undefined;
  },
]);
