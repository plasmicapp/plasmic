import { DbMgr } from "@/wab/server/db/DbMgr";
import {
  ApiCopilotCreditTransaction,
  CreditBalanceId,
  TeamId,
  UserId,
} from "@/wab/shared/ApiSchema";
import { MicroCredit } from "@/wab/shared/billing/credits";

export function getSelfUsage() {}

export function getTeamUsage() {}

export async function getFreeDailyCreditsUsed() {
  return 0n as MicroCredit;
}

export async function getCopilotMonthlyCredits() {
  return undefined;
}

export async function spendCopilotCredits() {}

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

export function recordUsage() {}

export function recordUsages() {}

export function recordPulledUsage() {}
