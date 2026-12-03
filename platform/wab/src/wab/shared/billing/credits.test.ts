import {
  MicroCredit,
  toCredits,
  toMicroCredits,
} from "@/wab/shared/billing/credits";

describe("toMicroCredits", () => {
  it("rounds to the nearest micro-credit", () => {
    expect(toMicroCredits(2.5)).toBe(2_500_000n);
    expect(toMicroCredits(0.0000004)).toBe(0n);
    expect(toMicroCredits(0.0000005)).toBe(1n);
  });

  it("throws on a value that is not a number of credits", () => {
    expect(() => toMicroCredits(NaN)).toThrow(RangeError);
    expect(() => toMicroCredits(Infinity)).toThrow(RangeError);
  });
});

describe("toCredits", () => {
  it("converts micro-credits to credits", () => {
    expect(toCredits(-1_234_500n as MicroCredit)).toBe(-1.2345);
  });
});
