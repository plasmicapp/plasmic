import { DbMgr } from "@/wab/server/db/DbMgr";
import {
  ApiCopilotCreditTransaction,
  CreditBalanceId,
  TeamId,
  UserId,
} from "@/wab/shared/ApiSchema";
import { MicroCredit } from "@/wab/shared/billing/credits";
import { Temporal } from "temporal-polyfill";

export function getSelfUsage() {}

export function getTeamUsage() {}

export async function getFreeDailyCreditsUsed() {
  return 0n as MicroCredit;
}

export async function getCopilotMonthlyCredits(
  _dbMgr: DbMgr,
  _teamId: TeamId,
  _periodStart: Temporal.Instant,
): Promise<
  { balanceId: CreditBalanceId; microCredits: MicroCredit } | undefined
> {
  return undefined;
}

export async function seedCopilotMonthlyCredits(
  _dbMgr: DbMgr,
  _args: {
    teamId: TeamId;
    periodStart: Temporal.Instant;
    microCredits: MicroCredit;
    reason: string | null;
  },
) {}

export async function spendCopilotCredits(
  _dbMgr: DbMgr,
  _args: {
    balanceId: CreditBalanceId;
    microCredits: MicroCredit;
    userId: UserId | null;
  },
) {}

export async function getCopilotExtraCredits(
  _dbMgr: DbMgr,
  _teamId: TeamId,
): Promise<
  { balanceId: CreditBalanceId; microCredits: MicroCredit } | undefined
> {
  return undefined;
}

export async function addCopilotExtraCredits(
  _dbMgr: DbMgr,
  _args: {
    id?: string;
    teamId: TeamId;
    microCredits: MicroCredit;
    reason: string;
    createdById: UserId;
  },
) {
  return 0n as MicroCredit;
}

export async function listCopilotExtraCreditTransactions(
  _dbMgr: DbMgr,
  _teamId: TeamId,
): Promise<ApiCopilotCreditTransaction[]> {
  return [];
}

export function safeRecordUsage() {}

export function recordUsage(
  _dbMgr: DbMgr,
  _args: {
    id?: string;
    type: string;
    value: bigint;
    teamId: TeamId | null;
    userId: UserId | null;
    provider?: string | null;
    model?: string | null;
    usageAt?: Temporal.Instant;
    usageTimeZone?: Temporal.TimeZoneLike;
  },
) {}

export function recordUsages() {}

export function recordPulledUsage() {}
