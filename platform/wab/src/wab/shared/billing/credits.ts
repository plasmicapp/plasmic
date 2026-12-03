import type { Tagged } from "type-fest";

/** A millionth of an AI credit. One AI credit is $0.01 of model cost. */
export type MicroCredit = Tagged<bigint, "MicroCredit">;

const MICRO_CREDITS_PER_CREDIT = 1_000_000;

/** Rounds to the nearest micro-credit. */
export function toMicroCredits(credits: number): MicroCredit {
  return BigInt(Math.round(credits * MICRO_CREDITS_PER_CREDIT)) as MicroCredit;
}

export function toCredits(microCredits: MicroCredit): number {
  return Number(microCredits) / MICRO_CREDITS_PER_CREDIT;
}
