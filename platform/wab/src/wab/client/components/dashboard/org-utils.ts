import { useTeamSubscription } from "@/wab/client/api-hooks";
import { AppCtx } from "@/wab/client/app-ctx";
import { ApiTeam } from "@/wab/shared/ApiSchema";
import {
  getExternalPriceTierName,
  getOrgStatus,
  getTierRank,
} from "@/wab/shared/pricing/pricing-utils";
import { sortBy } from "lodash";

export function getDefaultOrg(appCtx: AppCtx): ApiTeam | undefined {
  return sortBy(
    appCtx.getAllTeams(),
    (t) => -getTierRank(t.featureTier?.name),
    (t) => new Date(t.createdAt).getTime(),
  )[0];
}

export function getOrgInitials(name: string): string {
  const trimmed = name.trim();
  const words = trimmed.split(/\s+/);

  return (
    (words.length >= 2
      ? words[0][0] + words[1][0]
      : trimmed.slice(0, 2)
    ).toUpperCase() || "?"
  );
}

export function useOrgPlan(appCtx: AppCtx, org: ApiTeam | undefined) {
  // Workspace-only members may see an org without access to its billing details.
  const canReadPlan =
    (org?.stripeSubscriptionId || org?.parentTeamId) &&
    appCtx.teams.some((team) => team.id === org.id);
  const { data } = useTeamSubscription(
    appCtx,
    canReadPlan ? org.id : undefined,
    {
      poll: false,
    },
  );
  const team = data?.team ?? org;
  if (!team) {
    return undefined;
  }
  // A retained tier can outlast paid access.
  const effectiveTeam =
    data?.subscriptionStatus === "free"
      ? { ...team, featureTier: null, featureTierId: null }
      : team;
  return {
    team: effectiveTeam,
    name: getExternalPriceTierName(effectiveTeam.featureTier?.name),
    ...getOrgStatus(effectiveTeam, appCtx.appConfig.freeTrialDays),
  };
}
