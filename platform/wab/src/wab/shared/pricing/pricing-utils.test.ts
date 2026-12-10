import {
  allFeatureTierNames,
  getFeatureTierNamesForSale,
  getPlanDisplayName,
} from "@/wab/shared/pricing/pricing-utils";

describe("getPlanDisplayName", () => {
  it("uses the external name of a known tier", () => {
    expect(getPlanDisplayName("pro2026")).toBe("Pro");
    expect(getPlanDisplayName("Team")).toBe("Scale");
    expect(getPlanDisplayName("Starter")).toBe("Starter");
  });

  it("keeps the name of a tier without an external name", () => {
    expect(getPlanDisplayName("Basic")).toBe("Basic");
    expect(getPlanDisplayName("Growth")).toBe("Growth");
  });
});

describe("getFeatureTierNamesForSale", () => {
  it("puts the 2026 plans on sale with pricing2026", () => {
    expect(getFeatureTierNamesForSale(true)).toEqual([
      "pro2026",
      "Team",
      "Enterprise",
    ]);
    expect(getFeatureTierNamesForSale(false)).toEqual([
      "Starter",
      "Pro",
      "Team",
      "Enterprise",
    ]);
  });

  it("only offers plans that admins can assign", () => {
    for (const pricing2026 of [true, false]) {
      for (const name of getFeatureTierNamesForSale(pricing2026)) {
        expect(allFeatureTierNames).toContain(name);
      }
    }
  });
});
