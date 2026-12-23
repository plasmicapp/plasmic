import { DbMgr, normalActor, SUPER_USER } from "@/wab/server/db/DbMgr";
import { TestFeatureTiers } from "@/wab/server/db/seed/feature-tier";
import {
  FeatureTier,
  SubscriptionStatusRecord,
  Team,
  User,
} from "@/wab/server/entities/Entities";
import {
  getCopilotMonthlyCredits,
  recordUsage,
  seedCopilotMonthlyCredits,
  spendCopilotCredits,
} from "@/wab/server/usage/usage";
import { BillingFrequency, StripeSubscriptionId } from "@/wab/shared/ApiSchema";
import { getMonthlyAllowancePeriod } from "@/wab/shared/billing/billing-util";
import { toMicroCredits } from "@/wab/shared/billing/credits";
import { ensure, mkUuid } from "@/wab/shared/common";
import { kebabCase } from "lodash";
import { Temporal } from "temporal-polyfill";
import { EntityManager } from "typeorm";

export async function seedTestTeams(
  em: EntityManager,
  {
    owner,
    member,
    billingOwner,
    tiers,
  }: {
    owner: User;
    member: User;
    billingOwner: User;
    tiers: TestFeatureTiers;
  },
) {
  const db0 = new DbMgr(em, SUPER_USER);
  const now = Temporal.Now.instant();
  const daysAgo = (days: number) =>
    new Date(now.subtract({ hours: 24 * days }).epochMilliseconds);

  const createTeam = async (name: string, user = owner) =>
    new DbMgr(em, normalActor(user.id)).createTeam(name);

  const addMembers = async (team: Team, user: User, emails: string[]) => {
    const db = new DbMgr(em, normalActor(user.id));
    for (const email of emails) {
      await db.grantTeamPermissionByEmail(team.id, email, "editor");
    }
  };

  const setPlan = async (
    team: Team,
    plan: {
      tier: FeatureTier;
      seats: number;
      billingFrequency: BillingFrequency;
      renewedDaysAgo: number;
      creditsSpent?: { user: User; share: number }[];
    },
  ) => {
    const updated = await db0.sudoUpdateTeam({
      id: team.id,
      featureTierId: plan.tier.id,
      seats: plan.seats,
      billingFrequency: plan.billingFrequency,
      billingCycleAnchor: daysAgo(plan.renewedDaysAgo),
    });
    const anchor = ensure(updated.billingCycleAnchor, "anchor was just set");
    const periodStart = getMonthlyAllowancePeriod(
      Temporal.Instant.fromEpochMilliseconds(anchor.getTime()),
      now,
    ).start;
    const allowance = updated.monthlyAiCredits ?? 0;
    await seedCopilotMonthlyCredits(db0, {
      teamId: updated.id,
      periodStart,
      microCredits: toMicroCredits(allowance),
      reason: "Seeded monthly AI credits",
    });
    const balance = await getCopilotMonthlyCredits(
      db0,
      updated.id,
      periodStart,
    );
    for (const { user, share } of plan.creditsSpent ?? []) {
      if (balance) {
        await spendCopilotCredits(db0, {
          balanceId: balance.balanceId,
          microCredits: toMicroCredits(allowance * share),
          userId: user.id,
        });
      }
    }
    return updated;
  };

  const enterpriseTeam = await createTeam("Test Enterprise Org");
  await db0.sudoUpdateTeam({
    id: enterpriseTeam.id,
    featureTierId: tiers.enterpriseFt.id,
  });
  for (const name of [
    "Test Enterprise Child Org A",
    "Test Enterprise Child Org B",
  ]) {
    await db0.sudoUpdateTeam({
      id: (await createTeam(name)).id,
      featureTierId: tiers.enterpriseFt.id,
      parentTeamId: enterpriseTeam.id,
    });
  }

  await setPlan(await createTeam("Test Scale Org"), {
    tier: tiers.teamFt,
    seats: 8,
    billingFrequency: "year",
    renewedDaysAgo: 100,
  });
  const proTeam = await setPlan(await createTeam("Test Pro Org", member), {
    tier: tiers.proFt,
    seats: 4,
    billingFrequency: "month",
    renewedDaysAgo: 10,
  });
  const starterTeam = await setPlan(
    await createTeam("Test Starter Org", member),
    {
      tier: tiers.starterFt,
      seats: 3,
      billingFrequency: "month",
      renewedDaysAgo: 20,
    },
  );
  await addMembers(proTeam, member, [owner.email]);
  await addMembers(starterTeam, member, [owner.email]);

  const pro2026Team = await setPlan(await createTeam("Test Pro 2026 Org"), {
    tier: tiers.pro2026Ft,
    seats: 2,
    billingFrequency: "month",
    renewedDaysAgo: 5,
  });
  await addMembers(pro2026Team, owner, [member.email]);

  const growthTeam = await setPlan(await createTeam("Test Growth Org"), {
    tier: tiers.growthFt,
    seats: 8,
    billingFrequency: "year",
    renewedDaysAgo: 200,
  });
  await addMembers(growthTeam, owner, [member.email]);

  const basicTeam = await setPlan(await createTeam("Test Basic Org"), {
    tier: tiers.basicFt,
    seats: 4,
    billingFrequency: "month",
    renewedDaysAgo: 15,
  });
  await addMembers(basicTeam, owner, [member.email]);

  const trialTeam = await createTeam("Test Trial Org");
  await db0.sudoUpdateTeam({
    id: trialTeam.id,
    featureTierId: tiers.teamFt.id,
    seats: tiers.teamFt.maxUsers,
    trialStartDate: daysAgo(5),
  });
  await addMembers(trialTeam, owner, [member.email]);

  const trialEndedTeam = await createTeam("Test Trial Ended Org");
  await db0.sudoUpdateTeam({
    id: trialEndedTeam.id,
    trialStartDate: daysAgo((trialEndedTeam.trialDays ?? 0) + 2),
  });
  await addMembers(trialEndedTeam, owner, [member.email]);

  const overSeatsTeam = await setPlan(await createTeam("Test Over Seats Org"), {
    tier: tiers.proFt,
    seats: 4,
    billingFrequency: "month",
    renewedDaysAgo: 12,
  });
  await addMembers(overSeatsTeam, owner, [
    member.email,
    "over-seats-1@example.com",
    "over-seats-2@example.com",
    "over-seats-3@example.com",
    "over-seats-4@example.com",
  ]);

  const cdnOverLimitTeam = await setPlan(
    await createTeam("Test CDN Over Limit Org"),
    {
      tier: tiers.proFt,
      seats: 4,
      billingFrequency: "month",
      renewedDaysAgo: 10,
    },
  );
  await addMembers(cdnOverLimitTeam, owner, [member.email]);
  await recordUsage(db0, {
    type: "cdn-loader-code-published-bytes",
    value: BigInt((cdnOverLimitTeam.monthlyCdnGb ?? 0) * 1.3 * 1e9),
    teamId: cdnOverLimitTeam.id,
    userId: null,
    usageAt: now.subtract({ hours: 24 }),
  });

  const lowCreditsTeam = await setPlan(
    await createTeam("Test Low Credits Org"),
    {
      tier: tiers.proFt,
      seats: 4,
      billingFrequency: "month",
      renewedDaysAgo: 25,
      creditsSpent: [
        { user: owner, share: 0.6 },
        { user: member, share: 0.32 },
      ],
    },
  );
  await addMembers(lowCreditsTeam, owner, [member.email]);

  for (const { name, status, statusDaysAgo } of [
    { name: "Test Paid Org", status: "paid", statusDaysAgo: 8 },
    { name: "Test Past Due Org", status: "past_due", statusDaysAgo: 2 },
    { name: "Test Blocked Org", status: "past_due", statusDaysAgo: 10 },
  ] as const) {
    const team = await setPlan(await createTeam(name, billingOwner), {
      tier: tiers.pro2026Ft,
      seats: 2,
      billingFrequency: "month",
      renewedDaysAgo: 8,
    });
    const stripeSubscriptionId =
      `sub_demo_${kebabCase(name)}` as StripeSubscriptionId;
    await db0.sudoUpdateTeam({ id: team.id, stripeSubscriptionId });
    await em.getRepository(SubscriptionStatusRecord).save({
      id: mkUuid(),
      createdAt: daysAgo(statusDaysAgo),
      updatedAt: daysAgo(statusDaysAgo),
      teamId: team.id,
      stripeSubscriptionId,
      status,
      blockWarningSentAt: null,
      pastDuePhaseOverride: null,
    });
    await addMembers(team, billingOwner, [owner.email, member.email]);
  }
}
