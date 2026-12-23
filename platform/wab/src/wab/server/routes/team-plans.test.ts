import { addEndErrorHandlers } from "@/wab/server/AppServer";
import {
  DbTestArgs,
  getTeamAndWorkspace,
  withDb,
} from "@/wab/server/__testonly__/backend-util";
import { startTestServer } from "@/wab/server/__testonly__/test-server";
import { DbMgr } from "@/wab/server/db/DbMgr";
import { InternalDbMgr } from "@/wab/server/db/internal/InternalDbMgr";
import { seedTestFeatureTiers } from "@/wab/server/db/seed/feature-tier";
import { setupEmailTest } from "@/wab/server/emails/__testonly__/email-test-util";
import {
  Permission,
  SubscriptionStatusRecord,
  Team,
} from "@/wab/server/entities/Entities";
import { sendPastDueWarnings } from "@/wab/server/internal/sync-subscriptions";
import { getProjectIdAndTokenForDomain } from "@/wab/server/routes/internal/hosting";
import {
  cancelSubscription,
  changeSubscription,
  createSubscription,
  updatePaymentMethod,
} from "@/wab/server/routes/internal/payment";
import { addStripeWebhook } from "@/wab/server/routes/internal/stripe-webhook";
import {
  getProjectSubscriptionStatus,
  getSubscriptionStatus,
} from "@/wab/server/routes/subscription-status";
import {
  checkAndResetTeamTrial,
  checkFreeTrialDuration,
  maybeTriggerPaywall,
  stripe,
  syncTeamSubscription,
} from "@/wab/server/routes/team-plans";
import { mkApiTeams } from "@/wab/server/routes/teams";
import { getStripeSecrets } from "@/wab/server/secrets";
import {
  PAST_DUE_POLICY_START,
  getTeamSubscription,
  isPaidTeam,
} from "@/wab/server/subscription-status";
import { BadRequestError } from "@/wab/shared/ApiErrors/errors";
import {
  StripeCustomerId,
  StripeSubscriptionId,
  TeamId,
} from "@/wab/shared/ApiSchema";
import { ensure } from "@/wab/shared/common";
import { DEVFLAGS } from "@/wab/shared/devflags";
import { pluralizeResourceId } from "@/wab/shared/perms";
import express from "express";
import { Request, Response } from "express-serve-static-core";
import Stripe from "stripe";
import { Temporal } from "temporal-polyfill";
import type { EntityManager } from "typeorm";
import { mock } from "vitest-mock-extended";

vi.mock("@/wab/server/app-backend-real", () => ({ runAppServer: vi.fn() }));
vi.mock("@/wab/server/secrets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/wab/server/secrets")>()),
  getStripeSecrets: vi.fn(),
}));
vi.mock("@/wab/server/analytics/paywall", () => ({
  isUnderMonthlyViewsLimit: vi.fn(async () => ({ valid: true })),
}));

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-06-01T12:00:00Z").getTime();

function withTrial(
  run: (fixture: Awaited<ReturnType<typeof setupTrial>>) => Promise<void>,
) {
  return withDb(async (...args) => run(await setupTrial(...args)));
}

async function setupTrial(...[sudo, users, dbs, project, em]: DbTestArgs) {
  const { team, workspace } = await getTeamAndWorkspace(dbs[0]());
  const { teamFt } = await seedTestFeatureTiers(em);
  await sudo.sudoUpdateTeam({
    id: team.id,
    featureTierId: teamFt.id,
    seats: 10,
    trialStartDate: new Date(NOW - (DEVFLAGS.freeTrialDays + 1) * DAY),
  });
  await em.update(Team, team.id, { trialDays: null });
  const req = Object.assign(mock<Request>(), {
    txMgr: em,
    user: users[0],
    cookies: {},
    body: {},
    headers: {},
    timingStore: undefined,
    devflags: { ...DEVFLAGS },
    analytics: mock<Request["analytics"]>({ track: vi.fn() }),
  });
  const resources = [
    { type: "team" as const, id: team.id },
    { type: "workspace" as const, id: workspace.id },
    { type: "project" as const, id: project.id },
  ];
  return { sudo, users, dbs, em, team, teamFt, req, resources, project };
}

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});

describe("downgrade on trial expiration", () => {
  it("persists designer/content as commenter at all scopes, including pending invitations, and clears tier/seats", () =>
    withTrial(async ({ sudo, users, em, team, req, resources }) => {
      for (const resource of resources) {
        for (const role of ["designer", "content"] as const) {
          for (const email of [
            users[role === "designer" ? 1 : 2].email,
            `${role}@pending.test`,
          ]) {
            await sudo.grantResourcesPermissionByEmail(
              pluralizeResourceId(resource),
              email,
              role,
            );
          }
        }
      }
      const before = await em.find(Permission);
      const paid = before.filter((p) =>
        ["designer", "content"].includes(p.accessLevel),
      );
      expect(paid).toHaveLength(12);
      expect(paid.filter((p) => !p.userId)).toHaveLength(6);
      await checkFreeTrialDuration(req, await sudo.getTeamById(team.id));
      const after = await em.find(Permission);
      for (const perm of paid) {
        expect(after.find((p) => p.id === perm.id)).toMatchObject({
          accessLevel: "commenter",
          userId: perm.userId,
          email: perm.email,
        });
      }
      expect(await sudo.getTeamById(team.id)).toMatchObject({
        featureTierId: null,
        seats: null,
      });
    }));

  it("preserves other roles and unrelated teams and remains unchanged on repeated expiration", () =>
    withTrial(async ({ sudo, users, dbs, em, team, req, resources }) => {
      const unrelated = await getTeamAndWorkspace(dbs[1]());
      const { project } = await dbs[1]().createProject({
        name: "Unrelated",
        workspaceId: unrelated.workspace.id,
      });
      const otherResources = [
        { type: "team" as const, id: unrelated.team.id },
        { type: "workspace" as const, id: unrelated.workspace.id },
        { type: "project" as const, id: project.id },
      ];
      for (const resource of [...resources, ...otherResources]) {
        for (const role of [
          "viewer",
          "commenter",
          "editor",
          "designer",
          "content",
        ] as const) {
          await sudo.grantResourcesPermissionByEmail(
            pluralizeResourceId(resource),
            `${role}@pending.test`,
            role,
          );
        }
      }
      const before = await em.find(Permission);
      await checkFreeTrialDuration(req, await sudo.getTeamById(team.id));
      const after = await em.find(Permission);
      for (const perm of before) {
        const isTarget =
          resources.some((r) => perm[`${r.type}Id`] === r.id) &&
          ["designer", "content"].includes(perm.accessLevel);
        expect(after.find((p) => p.id === perm.id)).toEqual(
          isTarget
            ? {
                // eslint-disable-next-line @typescript-eslint/no-misused-spread -- toEqual ignores the prototype
                ...perm,
                accessLevel: "commenter",
                updatedAt: expect.any(Date),
                updatedById: null,
              }
            : perm,
        );
      }
      expect(
        before.some(
          (p) => p.userId === users[0].id && p.accessLevel === "owner",
        ),
      ).toBe(true);
      await checkFreeTrialDuration(req, await sudo.getTeamById(team.id));
      const repeated = await em.find(Permission);
      expect(repeated).toHaveLength(after.length);
      expect(repeated).toEqual(expect.arrayContaining(after));
    }));

  it.each([
    {
      name: "unexpired default trial",
      age: 1,
      trialDays: null,
      subscribed: false,
    },
    {
      name: "exact default expiration boundary",
      age: DEVFLAGS.freeTrialDays,
      trialDays: null,
      subscribed: false,
    },
    {
      name: "unexpired custom duration",
      age: DEVFLAGS.freeTrialDays + 1,
      trialDays: 30,
      subscribed: false,
    },
    {
      name: "exact custom expiration boundary",
      age: 30,
      trialDays: 30,
      subscribed: false,
    },
    {
      name: "no trial start date",
      age: null,
      trialDays: null,
      subscribed: false,
    },
    {
      name: "Stripe subscription",
      age: 100,
      trialDays: null,
      subscribed: true,
    },
  ])(
    "retains permissions and tier for $name",
    ({ age, trialDays, subscribed }) =>
      withTrial(async ({ sudo, em, team, teamFt, req, resources }) => {
        await sudo.sudoUpdateTeam({
          id: team.id,
          trialStartDate: age === null ? null : new Date(NOW - age * DAY),
          stripeSubscriptionId: subscribed
            ? ("sub_local_test" as StripeSubscriptionId)
            : null,
        });
        for (const resource of resources) {
          for (const role of ["designer", "content"] as const) {
            await sudo.grantResourcesPermissionByEmail(
              pluralizeResourceId(resource),
              `${role}@pending.test`,
              role,
            );
          }
        }
        await em.update(Team, team.id, { trialDays });
        const before = await em.find(Permission);
        await checkFreeTrialDuration(req, await sudo.getTeamById(team.id));
        expect(await em.find(Permission)).toEqual(before);
        expect(await sudo.getTeamById(team.id)).toMatchObject({
          featureTierId: teamFt.id,
          seats: 10,
        });
      }),
  );

  it("expires a custom-duration trial just beyond its boundary", () =>
    withTrial(async ({ sudo, em, team, req }) => {
      await sudo.sudoUpdateTeam({
        id: team.id,
        trialStartDate: new Date(NOW - 2 * DAY - 1),
      });
      await em.update(Team, team.id, { trialDays: 2 });
      await sudo.grantTeamPermissionByEmail(
        team.id,
        "designer@pending.test",
        "designer",
      );
      await checkFreeTrialDuration(req, await sudo.getTeamById(team.id));
      expect(await sudo.getTeamById(team.id)).toMatchObject({
        featureTierId: null,
        seats: null,
      });
      expect(await sudo.getPermissionsForTeams([team.id])).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            email: "designer@pending.test",
            accessLevel: "commenter",
          }),
        ]),
      );
    }));

  it.each(["team", "workspace", "project"] as const)(
    "passes publishing paywall after downgrading roles at %s scope",
    (scope) =>
      withTrial(async ({ sudo, users, em, team, teamFt, req, resources }) => {
        const resource = ensure(
          resources.find((r) => r.type === scope),
          "Missing test resource",
        );
        for (const [index, role] of (
          ["designer", "content"] as const
        ).entries()) {
          await sudo.grantResourcesPermissionByEmail(
            pluralizeResourceId(resource),
            users[index + 1].email,
            role,
          );
        }
        // Bypass sudoUpdateTeam, which would downgrade the roles, to demonstrate
        // the free-tier role paywall with the original permissions.
        await em.update(Team, team.id, { featureTierId: null, seats: null });
        expect(
          await maybeTriggerPaywall(req, resources, {}, "publish", undefined, {
            verifyMonthlyViews: true,
          }),
        ).toEqual({ paywall: "requireRole" });
        await sudo.sudoUpdateTeam({
          id: team.id,
          featureTierId: teamFt.id,
          seats: 10,
        });
        await checkFreeTrialDuration(req, await sudo.getTeamById(team.id));
        expect(
          await maybeTriggerPaywall(req, resources, {}, "publish", undefined, {
            verifyMonthlyViews: true,
          }),
        ).toEqual({ paywall: "pass", response: "publish" });
      }),
  );
});

function stripeSub(
  status: Stripe.Subscription.Status,
  {
    id = "sub_test",
    paymentMethod = "pm_test" as string | null,
    created = (NOW - DAY) / 1000,
    billingCycleAnchor = created,
  } = {},
) {
  return {
    id,
    status,
    default_payment_method: paymentMethod,
    created,
    billing_cycle_anchor: billingCycleAnchor,
  } as Stripe.Response<Stripe.Subscription>;
}

it("rejects a trial reset for a subscribed team before clearing its trial date", () =>
  withTrial(async ({ sudo, team }) => {
    const trialStartDate = (await sudo.getTeamById(team.id)).trialStartDate;
    await sudo.sudoUpdateTeam({
      id: team.id,
      stripeSubscriptionId: "sub_test" as StripeSubscriptionId,
    });
    vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(
      stripeSub("active") as any,
    );
    await expect(
      checkAndResetTeamTrial(team.id, sudo, DEVFLAGS),
    ).rejects.toThrow("paying team");
    expect((await sudo.getTeamById(team.id)).trialStartDate).toEqual(
      trialStartDate,
    );
  }));

describe("syncTeamSubscription", () => {
  async function subscribe(fixture: Awaited<ReturnType<typeof setupTrial>>) {
    const { sudo, team, teamFt } = fixture;
    await sudo.sudoUpdateTeam({
      id: team.id,
      featureTierId: teamFt.id,
      seats: 10,
      stripeSubscriptionId: "sub_test" as StripeSubscriptionId,
      stripeCustomerId: "cus_test" as StripeCustomerId,
      trialStartDate: null,
    });
    return { superMgr: sudo, devflags: DEVFLAGS };
  }

  async function latestRecord(sudo: DbMgr, teamId: TeamId) {
    return (
      await InternalDbMgr.fromDbMgr(sudo).getLatestSubscriptionStatuses([
        teamId,
      ])
    ).get(teamId);
  }

  const secret = "whsec_test";

  async function startWebhook(
    em?: EntityManager,
    webhookSecret: string | null = secret,
  ) {
    vi.mocked(getStripeSecrets).mockReturnValueOnce(
      webhookSecret ? { secretKey: "sk_test", webhookSecret } : undefined,
    );
    const app = express();
    addStripeWebhook(app, em);
    addEndErrorHandlers(app);
    const server = await startTestServer("127.0.0.1", app);
    onTestFinished(server.dispose);
    return async ({
      type = "customer.subscription.updated",
      customer = "cus_test",
      signingKey = secret,
    } = {}) => {
      const payload = JSON.stringify(
        {
          id: "evt_test",
          type,
          data: { object: { customer, status: "past_due", id: "sub_old" } },
        },
        null,
        2,
      );
      const headers = new Headers({ "Content-Type": "application/json" });
      if (signingKey) {
        headers.set(
          "Stripe-Signature",
          stripe.webhooks.generateTestHeaderString({
            payload,
            secret: signingKey,
          }),
        );
      }
      const response = await fetch(
        server.url + "/api/v1/billing/stripe-webhook",
        {
          method: "POST",
          headers,
          body: payload,
        },
      );
      return response.status;
    };
  }

  it("returns 500 when the webhook secret is missing", async () => {
    const deliver = await startWebhook(undefined, null);
    expect(await deliver({ type: "invoice.paid" })).toBe(500);
  });

  it("keeps a paused subscription free until Stripe resumes it", () =>
    withTrial(async (fixture) => {
      const { em, sudo, team } = fixture;
      const ctx = await subscribe(fixture);
      const deliver = await startWebhook(em);
      const paused = stripeSub("paused");
      const retrieve = vi
        .spyOn(stripe.subscriptions, "retrieve")
        .mockResolvedValue(paused);
      vi.spyOn(stripe.subscriptions, "list").mockResolvedValue(
        mock<Stripe.Response<Stripe.ApiList<Stripe.Subscription>>>({
          data: [paused],
          has_more: false,
        }),
      );
      const cancel = vi
        .spyOn(stripe.subscriptions, "cancel")
        .mockResolvedValue(paused);
      const cards = vi
        .spyOn(stripe.paymentMethods, "list")
        .mockRejectedValue(new Error("Unexpected card reset"));

      expect(await deliver({ type: "customer.subscription.paused" })).toBe(200);
      expect(await latestRecord(sudo, team.id)).toMatchObject({
        stripeSubscriptionId: "sub_test",
        status: "free",
      });
      expect(await syncTeamSubscription(ctx, team.id, null)).toBe("free");
      expect(cancel).not.toHaveBeenCalled();
      expect(cards).not.toHaveBeenCalled();

      retrieve.mockResolvedValue(stripeSub("active"));
      expect(await deliver({ type: "customer.subscription.resumed" })).toBe(
        200,
      );
      expect(await latestRecord(sudo, team.id)).toMatchObject({
        stripeSubscriptionId: "sub_test",
        status: "paid",
      });
    }));

  it("links a renewal that starts after the deletion webhook", () =>
    withTrial(async (fixture) => {
      const { em, team, sudo } = fixture;
      await subscribe(fixture);
      const deliver = await startWebhook(em);
      vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(
        stripeSub("canceled"),
      );
      const subscriptions: Stripe.Subscription[] = [];
      vi.spyOn(stripe.subscriptions, "list").mockResolvedValue(
        mock<Stripe.Response<Stripe.ApiList<Stripe.Subscription>>>({
          data: subscriptions,
        }),
      );
      expect(await deliver({ type: "customer.subscription.deleted" })).toBe(
        200,
      );
      expect(await latestRecord(sudo, team.id)).toMatchObject({
        status: "free",
        stripeSubscriptionId: "sub_test",
      });
      expect(await deliver()).toBe(200);
      subscriptions.push(stripeSub("active", { id: "sub_new" }));
      expect(await deliver({ type: "customer.subscription.created" })).toBe(
        200,
      );
      expect(await latestRecord(sudo, team.id)).toMatchObject({
        status: "paid",
        stripeSubscriptionId: "sub_new",
      });
    }));

  it("syncs the next team sharing a customer before asking Stripe to retry", () =>
    withTrial(async (fixture) => {
      const { dbs, em, sudo } = fixture;
      const other = await getTeamAndWorkspace(dbs[1]());
      await subscribe(fixture);
      await subscribe({ ...fixture, team: other.team });
      const [first, second] = await InternalDbMgr.fromDbMgr(
        sudo,
      ).listTeamIdsByStripeCustomerId("cus_test" as StripeCustomerId);
      await sudo.sudoUpdateTeam({
        id: first,
        stripeSubscriptionId: "sub_missing" as StripeSubscriptionId,
      });
      vi.spyOn(stripe.subscriptions, "retrieve")
        .mockRejectedValueOnce(new Error("Missing subscription"))
        .mockResolvedValue(stripeSub("active"));
      const deliver = await startWebhook(em);
      expect(await deliver()).toBe(500);
      expect((await latestRecord(sudo, second))?.status).toBe("paid");
    }));

  it("recovers a past-due team on retry and ignores stale event data", () =>
    withTrial(async (fixture) => {
      const { em, sudo, team } = fixture;
      const ctx = await subscribe(fixture);
      await syncTeamSubscription(ctx, team.id, stripeSub("past_due"));
      const deliver = await startWebhook(em);
      const retrieve = vi
        .spyOn(stripe.subscriptions, "retrieve")
        .mockRejectedValueOnce(new Error("Stripe unavailable"))
        .mockResolvedValue(stripeSub("active"));

      expect(await deliver({ signingKey: "" })).toBe(400);
      expect(await deliver({ signingKey: "wrong" })).toBe(400);
      expect(await deliver({ customer: "" })).toBe(400);
      expect(await deliver({ type: "invoice.paid" })).toBe(200);
      expect(await deliver({ customer: "cus_unknown" })).toBe(200);
      expect(retrieve).not.toHaveBeenCalled();

      expect(await deliver()).toBe(500);
      expect((await latestRecord(sudo, team.id))?.status).toBe("past_due");
      expect(await deliver()).toBe(200);
      expect(retrieve).toHaveBeenCalledWith("sub_test");
      const record = await latestRecord(sudo, team.id);
      expect(record?.status).toBe("paid");
      expect(await deliver()).toBe(200);
      expect((await latestRecord(sudo, team.id))?.id).toBe(record?.id);

      await em.update(Team, team.id, { deletedAt: new Date(NOW) });
      retrieve.mockClear();
      expect(await deliver({ type: "customer.subscription.deleted" })).toBe(
        200,
      );
      expect(retrieve).not.toHaveBeenCalled();
    }));

  it("loads latest statuses for more than 65,535 team IDs", () =>
    withTrial(async ({ sudo, team, dbs }) => {
      const mgr = InternalDbMgr.fromDbMgr(sudo);
      const { team: otherTeam } = await getTeamAndWorkspace(dbs[1]());
      await mgr.lockSubscriptionTeam(team.id);
      await mgr.recordSubscriptionStatus(team.id, null, "trial");
      await mgr.recordSubscriptionStatus(team.id, null, "free");
      await mgr.lockSubscriptionTeam(otherTeam.id);
      await mgr.recordSubscriptionStatus(otherTeam.id, null, "manual");

      const teamIds = Array.from(
        { length: 70_000 },
        (_, i) => `missing-team-${i}` as TeamId,
      );
      teamIds[0] = team.id;
      teamIds[teamIds.length - 1] = otherTeam.id;
      const statuses = await mgr.getLatestSubscriptionStatuses(teamIds);
      expect(statuses.size).toBe(2);
      expect(statuses.get(team.id)?.status).toBe("free");
      expect(statuses.get(otherTeam.id)?.status).toBe("manual");
      expect(await mgr.getLatestSubscriptionStatuses([])).toEqual(new Map());
    }));

  it("keeps valid subscriptions and resets invalid ones", () =>
    withTrial(async (fixture) => {
      const { team, sudo, em } = fixture;
      const list = vi
        .spyOn(stripe.subscriptions, "list")
        .mockResolvedValue({ data: [], has_more: false } as any);
      vi.spyOn(stripe.paymentMethods, "list").mockResolvedValue({
        data: [],
        has_more: false,
      } as any);
      for (const [status, expected] of [
        ["active", "paid"],
        ["past_due", "past_due"],
        ["canceled", "free"],
      ]) {
        const ctx = await subscribe(fixture);
        expect(
          await syncTeamSubscription(ctx, team.id, stripeSub(status)),
        ).toBe(expected);
        expect((await latestRecord(sudo, team.id))?.status).toBe(expected);
        expect((await sudo.getTeamById(team.id)).featureTierId !== null).toBe(
          expected !== "free",
        );
      }
      expect(list).toHaveBeenCalled();
      expect(await em.count(SubscriptionStatusRecord)).toBeGreaterThan(1);
    }));

  it("stores the subscription's billing cycle anchor and clears it on reset", () =>
    withTrial(async (fixture) => {
      const { team, sudo } = fixture;
      vi.spyOn(stripe.subscriptions, "list").mockResolvedValue({
        data: [],
        has_more: false,
      } as any);
      vi.spyOn(stripe.paymentMethods, "list").mockResolvedValue({
        data: [],
        has_more: false,
      } as any);
      const anchor = async () =>
        (await sudo.getTeamById(team.id)).billingCycleAnchor?.toISOString();
      const ctx = await subscribe(fixture);
      expect(await anchor()).toBeUndefined();

      const first = Date.parse("2026-03-10T14:25:31Z");
      await syncTeamSubscription(
        ctx,
        team.id,
        stripeSub("active", { billingCycleAnchor: first / 1000 }),
      );
      expect(await anchor()).toBe("2026-03-10T14:25:31.000Z");

      // e.g. reset from the Stripe dashboard
      const second = Date.parse("2026-04-02T08:00:00Z");
      await syncTeamSubscription(
        ctx,
        team.id,
        stripeSub("active", { billingCycleAnchor: second / 1000 }),
      );
      expect(await anchor()).toBe("2026-04-02T08:00:00.000Z");

      const canceled = stripeSub("canceled", {
        billingCycleAnchor: second / 1000,
      });
      vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(canceled);
      const deliver = await startWebhook(fixture.em);
      expect(await deliver({ type: "customer.subscription.deleted" })).toBe(
        200,
      );
      expect(await anchor()).toBe("2026-04-02T08:00:00.000Z");

      await syncTeamSubscription(ctx, team.id, null);
      expect(await anchor()).toBeUndefined();
    }));

  it("restores the hosted badge after cancellation without republishing the project", () =>
    withTrial(async (fixture) => {
      const { sudo, team, req, project } = fixture;
      const projectId = project.id;
      const domain = "badge-regression.plasmic.run";
      await sudo.setDomainsForProject([domain], projectId);
      await sudo.updateProjectExtraData(projectId, { hideHostingBadge: true });
      const ctx = await subscribe(fixture);
      vi.spyOn(stripe.subscriptions, "list").mockResolvedValue({
        data: [],
        has_more: false,
      } as any);
      vi.spyOn(stripe.paymentMethods, "list").mockResolvedValue({
        data: [],
        has_more: false,
      } as any);
      req.query = { domain };
      const res = mock<Response>();

      for (const [status, showBadge] of [
        ["active", false],
        ["past_due", false],
        ["canceled", true],
      ] as const) {
        await syncTeamSubscription(ctx, team.id, stripeSub(status));
        await getProjectIdAndTokenForDomain(req, res);
        expect(res.json).toHaveBeenLastCalledWith(
          expect.objectContaining({ projectId, showBadge }),
        );
      }
      // The entitlement overrides the saved preference
      expect(
        (await sudo.getProjectById(projectId)).extraData?.hideHostingBadge,
      ).toBe(true);
    }));

  it.each(["incomplete", "trialing"] as const)(
    "keeps %s checkout pending without granting paid access",
    (status) =>
      withTrial(async (fixture) => {
        const ctx = await subscribe(fixture);
        const cancel = vi.spyOn(stripe.subscriptions, "cancel");
        expect(
          await syncTeamSubscription(
            ctx,
            fixture.team.id,
            stripeSub(status, { paymentMethod: null, created: NOW / 1000 }),
          ),
        ).toBe("free");
        expect(
          (await fixture.sudo.getTeamById(fixture.team.id))
            .stripeSubscriptionId,
        ).toBe("sub_test");
        expect(cancel).not.toHaveBeenCalled();
        const mgr = fixture.dbs[0]();
        const { workspace } = await getTeamAndWorkspace(mgr);
        const { project } = await mgr.createProject({
          name: "Draft to transfer",
        });
        const transfer = () =>
          mgr.updateProject({ id: project.id, workspaceId: workspace.id });
        await expect(mgr.checkCanCreateTeam()).rejects.toThrow("one unpaid");
        await expect(transfer()).rejects.toThrow(
          "only be transferred to a paid",
        );
        const child = Object.assign(new Team(), {
          featureTierId: null,
          parentTeam: await mgr.getTeamById(fixture.team.id),
        });
        expect(await isPaidTeam(child, mgr)).toBe(false);
        const publish = () =>
          maybeTriggerPaywall(fixture.req, fixture.resources, {}, "publish", {
            fn: (f) => f.id === fixture.teamFt.id,
            description: "splitContentAccess",
          });
        expect(await publish()).toMatchObject({ paywall: "upsell" });
        expect(
          await syncTeamSubscription(ctx, fixture.team.id, stripeSub("active")),
        ).toBe("paid");
        expect(await publish()).toEqual({
          paywall: "pass",
          response: "publish",
        });
        await expect(mgr.checkCanCreateTeam()).resolves.toBeUndefined();
        await expect(transfer()).resolves.toBeDefined();
        expect(await isPaidTeam(child, mgr)).toBe(true);
      }),
  );

  it("applies the free seat limit during pending checkout", () =>
    withTrial(async (fixture) => {
      const ctx = await subscribe(fixture);
      const { sudo, team, req } = fixture;
      for (const i of [1, 2, 3, 4]) {
        await sudo.grantResourcesPermissionByEmail(
          pluralizeResourceId({ type: "team", id: team.id }),
          `editor${i}@seats.test`,
          "editor",
        );
      }
      const invite = () =>
        maybeTriggerPaywall(req, [{ type: "team", id: team.id }], {}, "invite");
      await syncTeamSubscription(
        ctx,
        team.id,
        stripeSub("incomplete", { paymentMethod: null, created: NOW / 1000 }),
      );
      expect(await invite()).toMatchObject({
        paywall: "upsell",
        description: "moreSeats",
      });
      await syncTeamSubscription(ctx, team.id, stripeSub("active"));
      expect(await invite()).toEqual({ paywall: "pass", response: "invite" });
    }));

  it("records confirmed checkout and sets the subscription payment method", () =>
    withTrial(async (fixture) => {
      const ctx = await subscribe(fixture);
      await syncTeamSubscription(
        ctx,
        fixture.team.id,
        stripeSub("trialing", { paymentMethod: null, created: NOW / 1000 }),
      );
      fixture.req.params = { teamId: fixture.team.id };
      fixture.req.body = { paymentMethodId: "pm_confirmed" };
      vi.spyOn(stripe.customers, "update").mockResolvedValue({} as any);
      vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(
        stripeSub("trialing", {
          paymentMethod: null,
          created: NOW / 1000,
        }) as any,
      );
      const update = vi
        .spyOn(stripe.subscriptions, "update")
        .mockResolvedValue(
          stripeSub("trialing", { paymentMethod: "pm_confirmed" }) as any,
        );
      await updatePaymentMethod(fixture.req, mock<Response>());
      expect(update).toHaveBeenCalledWith("sub_test", {
        default_payment_method: "pm_confirmed",
      });
      const [apiTeam] = await mkApiTeams(fixture.sudo, [
        await fixture.sudo.getTeamById(fixture.team.id),
      ]);
      expect(apiTeam).toMatchObject({
        onTrial: false,
      });
    }));

  it("resets an ended subscription instead of updating its card", () =>
    withTrial(async (fixture) => {
      await subscribe(fixture);
      fixture.req.params = { teamId: fixture.team.id };
      fixture.req.body = { paymentMethodId: "pm_new" };
      vi.spyOn(stripe.customers, "update").mockResolvedValue({} as any);
      vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(
        stripeSub("canceled") as any,
      );
      for (const list of [stripe.subscriptions, stripe.paymentMethods]) {
        vi.spyOn(list, "list").mockResolvedValue({
          data: [],
          has_more: false,
        } as any);
      }
      const update = vi.spyOn(stripe.subscriptions, "update");
      await updatePaymentMethod(fixture.req, mock<Response>());
      expect(update).not.toHaveBeenCalled();
      expect((await latestRecord(fixture.sudo, fixture.team.id))?.status).toBe(
        "free",
      );
    }));

  it("keeps a manual plan when its team cancels", () =>
    withTrial(async (fixture) => {
      const { sudo, team, teamFt, req } = fixture;
      await sudo.sudoUpdateTeam({ id: team.id, trialStartDate: null });
      req.params = { teamId: team.id };
      req.query = {};
      req.mailer = mock<Request["mailer"]>();
      req.config = mock<Request["config"]>();
      const cancel = vi.spyOn(stripe.subscriptions, "cancel");
      await cancelSubscription(req, mock<Response>());
      expect(cancel).not.toHaveBeenCalled();
      expect(await sudo.getTeamById(team.id)).toMatchObject({
        featureTierId: teamFt.id,
        seats: 10,
      });
      expect((await latestRecord(sudo, team.id))?.status).toBe("manual");
      const [apiTeam] = await mkApiTeams(sudo, [
        await sudo.getTeamById(team.id),
      ]);
      expect(apiTeam).toMatchObject({
        onTrial: false,
      });
    }));

  it.each([
    ["canceled", "active", "paid"],
    ["canceled", "past_due", "past_due"],
    ["paused", "active", "paid"],
  ] as const)(
    "replaces a %s subscription with a valid %s subscription",
    (current, status, expected) =>
      withTrial(async (fixture) => {
        const ctx = await subscribe(fixture);
        vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(
          stripeSub(current),
        );
        vi.spyOn(stripe.subscriptions, "list").mockResolvedValue({
          data: [
            stripeSub("trialing", { id: "sub_no_card", paymentMethod: null }),
            stripeSub(status, { id: "sub_replacement" }),
          ],
        } as any);
        expect(await syncTeamSubscription(ctx, fixture.team.id, null)).toBe(
          expected,
        );
        expect(
          (await latestRecord(fixture.sudo, fixture.team.id))
            ?.stripeSubscriptionId,
        ).toBe("sub_replacement");
      }),
  );

  it("fetches the team's subscription when the known one is no longer the team's", () =>
    withTrial(async (fixture) => {
      const ctx = await subscribe(fixture);
      const retrieve = vi
        .spyOn(stripe.subscriptions, "retrieve")
        .mockResolvedValue(stripeSub("past_due") as any);
      expect(
        await syncTeamSubscription(
          ctx,
          fixture.team.id,
          stripeSub("active", { id: "sub_old" }),
        ),
      ).toBe("past_due");
      expect(retrieve).toHaveBeenCalledWith("sub_test");
    }));

  it("records own-trial expiry and returns the updated team to paywall callers", () =>
    withTrial(async ({ sudo, req, team }) => {
      const loaded = await sudo.getTeamById(team.id);
      await checkFreeTrialDuration(req, loaded);
      expect(loaded.featureTierId).toBeNull();
      expect((await latestRecord(sudo, team.id))?.status).toBe("free");
      const [apiTeam] = await mkApiTeams(sudo, [loaded]);
      expect(apiTeam).toMatchObject({
        onTrial: false,
        featureTier: null,
      });
    }));

  it("does not write while the trial tier is current", () =>
    withTrial(async ({ sudo, req, team, em }) => {
      await sudo.sudoUpdateTeam({ id: team.id, trialStartDate: new Date(NOW) });
      await checkFreeTrialDuration(req, await sudo.getTeamById(team.id));
      expect(await em.count(SubscriptionStatusRecord)).toBe(0);
    }));

  it("appends only on status/subscription changes and batch-loads parent status", () =>
    withTrial(async (fixture) => {
      const ctx = await subscribe(fixture);
      const { team, sudo, em } = fixture;
      await syncTeamSubscription(ctx, team.id, stripeSub("active"));
      const first = await latestRecord(sudo, team.id);
      await syncTeamSubscription(ctx, team.id, stripeSub("active"));
      const second = await latestRecord(sudo, team.id);
      expect(second?.id).toBe(first?.id);
      expect(second?.updatedAt.getTime()).toBeGreaterThan(
        first?.updatedAt.getTime() ?? 0,
      );
      await syncTeamSubscription(ctx, team.id, stripeSub("past_due"));
      await sudo.sudoUpdateTeam({
        id: team.id,
        stripeSubscriptionId: "sub_new" as StripeSubscriptionId,
      });
      // A record for the previous subscription is stale until the new one syncs.
      expect(
        (await getTeamSubscription(sudo, await sudo.getTeamById(team.id)))
          .subscriptionStatus,
      ).toBe("paid");
      await syncTeamSubscription(
        ctx,
        team.id,
        stripeSub("past_due", { id: "sub_new" }),
      );
      expect(await em.count(SubscriptionStatusRecord)).toBe(3);
      const parent = await sudo.getTeamById(team.id);
      const child: Team = Object.assign(new Team(), {
        id: "child",
        featureTierId: null,
        parentTeam: parent,
      });
      const [childApi, parentApi] = await Promise.all(
        [child, parent].map((t) => getTeamSubscription(sudo, t)),
      );
      expect(childApi.subscriptionStatus).toBe("past_due");
      expect(parentApi.subscriptionStatus).toBe("past_due");
      expect(childApi.billingTeamId).toBe(parent.id);
      expect(parentApi.billingTeamId).toBe(parent.id);
      expect(childApi.pastDueLastDay).toEqual(parentApi.pastDueLastDay);

      // A child with its own plan does not inherit its parent's billing.
      child.featureTierId = parent.featureTierId;
      const ownPlanApi = await getTeamSubscription(sudo, child);
      expect(ownPlanApi.billingTeamId).toBe(child.id);
      expect(ownPlanApi.subscriptionStatus).toBe("manual");
      expect(ownPlanApi.pastDueLastDay).toBeNull();
    }));

  describe("past due", () => {
    const LATER =
      PAST_DUE_POLICY_START.toZonedDateTime("UTC").epochMilliseconds + 30 * DAY;
    beforeEach(() => {
      vi.spyOn(Date, "now").mockReturnValue(LATER);
      vi.spyOn(Temporal.Now, "instant").mockReturnValue(
        Temporal.Instant.fromEpochMilliseconds(LATER),
      );
    });

    async function startPastDue(
      fixture: Awaited<ReturnType<typeof setupTrial>>,
      since: number,
    ) {
      const ctx = await subscribe(fixture);
      await syncTeamSubscription(ctx, fixture.team.id, stripeSub("active"));
      await syncTeamSubscription(ctx, fixture.team.id, stripeSub("past_due"));
      const record = ensure(
        await latestRecord(fixture.sudo, fixture.team.id),
        "Expected status record",
      );
      await fixture.em.update(SubscriptionStatusRecord, record.id, {
        createdAt: new Date(since),
      });
      return record;
    }

    async function lastDay({ sudo, team }: { sudo: DbMgr; team: Team }) {
      return (await getTeamSubscription(sudo, await sudo.getTeamById(team.id)))
        .pastDueLastDay;
    }

    it("blocks a grace period after the episode starts, no earlier than the policy", () =>
      withTrial(async (fixture) => {
        const ctx = await subscribe(fixture);
        await syncTeamSubscription(ctx, fixture.team.id, stripeSub("active"));
        expect(await lastDay(fixture)).toBeNull();
        await startPastDue(fixture, LATER - 5 * DAY);
        expect(await lastDay(fixture)).toEqual(
          PAST_DUE_POLICY_START.add({ days: 32 }).toString(),
        );
        await startPastDue(fixture, LATER);
        expect(await lastDay(fixture)).toEqual(
          PAST_DUE_POLICY_START.add({ days: 37 }).toString(),
        );
        await startPastDue(
          fixture,
          PAST_DUE_POLICY_START.toZonedDateTime("UTC").epochMilliseconds -
            30 * DAY,
        );
        expect(await lastDay(fixture)).toEqual(
          PAST_DUE_POLICY_START.add({ days: 7 }).toString(),
        );
      }));

    it.each(["grace", "blocked"] as const)(
      "preserves manual %s on sync, inherits it, and resets it for a new episode",
      (phase) =>
        withTrial(async (fixture) => {
          const { sudo, team, em } = fixture;
          const record = await startPastDue(fixture, LATER - 10 * DAY);
          await em.update(SubscriptionStatusRecord, record.id, {
            pastDuePhaseOverride: phase,
          });
          const ctx = { superMgr: sudo, devflags: DEVFLAGS };
          await syncTeamSubscription(ctx, team.id, stripeSub("past_due"));
          const parent = await sudo.getTeamById(team.id);
          const child = Object.assign(new Team(), {
            id: "child",
            featureTierId: null,
            parentTeam: parent,
          });
          expect(await getTeamSubscription(sudo, child)).toMatchObject({
            pastDuePhaseOverride: phase,
          });
          const { config, mailer } = setupEmailTest();
          expect(
            await sendPastDueWarnings({
              mgr: InternalDbMgr.fromDbMgr(sudo),
              mailer,
              config,
            }),
          ).toEqual({ warned: 0, warnFailed: 0 });
          expect(mailer.sendMail).not.toHaveBeenCalled();
          await syncTeamSubscription(ctx, team.id, stripeSub("active"));
          await syncTeamSubscription(ctx, team.id, stripeSub("past_due"));
          expect(await getTeamSubscription(sudo, parent)).toMatchObject({
            pastDuePhaseOverride: null,
          });
        }),
    );

    it("emails each episode once, within 48 hours of the block", () =>
      withTrial(async (fixture) => {
        const { sudo, users, em, team } = fixture;
        await em.update(Team, team.id, { billingEmail: "billing@example.com" });
        const { config, mailer } = setupEmailTest();
        const mgr = InternalDbMgr.fromDbMgr(sudo);
        const warn = () => sendPastDueWarnings({ mgr, mailer, config });

        await startPastDue(fixture, LATER - 4 * DAY);
        expect(await warn()).toEqual({ warned: 0, warnFailed: 0 });

        mailer.sendMail.mockRejectedValueOnce(new Error("mailer down"));
        const record = await startPastDue(fixture, LATER - 7 * DAY);
        expect(
          await sendPastDueWarnings({
            mgr,
            mailer,
            config,
            syncedTeamIds: new Set(),
          }),
        ).toEqual({ warned: 0, warnFailed: 0 });
        expect(mailer.sendMail).not.toHaveBeenCalled();

        expect(await warn()).toEqual({ warned: 0, warnFailed: 1 });
        expect(await warn()).toEqual({ warned: 1, warnFailed: 0 });
        expect(await warn()).toEqual({ warned: 0, warnFailed: 0 });
        expect(mailer.sendMail).toHaveBeenCalledTimes(2);
        expect(mailer.sendMail).toHaveBeenLastCalledWith(
          expect.objectContaining({
            to: ["billing@example.com", users[0].email],
          }),
        );
        expect(
          (await em.findOne(SubscriptionStatusRecord, record.id))
            ?.blockWarningSentAt,
        ).toBeInstanceOf(Date);

        // A new episode warns again, unless its subscription is stale.
        await startPastDue(fixture, LATER - 7 * DAY);
        await sudo.sudoUpdateTeam({
          id: team.id,
          stripeSubscriptionId: "sub_new" as StripeSubscriptionId,
        });
        expect(await warn()).toEqual({ warned: 0, warnFailed: 0 });
      }));
  });
});

describe("subscription status endpoints", () => {
  it("separates billing data and respects team and project permissions", () =>
    withTrial(async ({ req, dbs, users, resources, sudo, team }) => {
      const projectId = ensure(
        resources.find((r) => r.type === "project"),
        "Expected project",
      ).id;
      req.params = { teamId: team.id };
      expect(await getSubscriptionStatus(req)).toEqual(
        expect.objectContaining({
          billingTeamId: team.id,
          subscriptionStatus: "trial",
        }),
      );
      expect(
        (await mkApiTeams(sudo, [await sudo.getTeamById(team.id)]))[0],
      ).not.toHaveProperty("subscriptionStatus");

      req.user = users[1];
      await expect(getSubscriptionStatus(req)).rejects.toThrow();
      req.params = { projectId };
      await expect(getProjectSubscriptionStatus(req)).rejects.toThrow();
      await dbs[0]().grantProjectPermissionByEmail(
        projectId,
        users[1].email,
        "content",
      );
      expect(await getProjectSubscriptionStatus(req)).toEqual(
        expect.objectContaining({ billingTeamId: team.id }),
      );
      await dbs[0]().grantProjectPermissionByEmail(
        projectId,
        users[1].email,
        "viewer",
      );
      expect(await getProjectSubscriptionStatus(req)).toEqual(null);
    }));
});

describe("subscription routes", () => {
  /** Puts the 2026 tiers on sale, which makes "Pro" a legacy tier. */
  async function setup(fixture: Awaited<ReturnType<typeof setupTrial>>) {
    const { sudo, team, req } = fixture;
    req.devflags.pricing2026 = true;
    req.config = { host: "https://studio.example.com" } as Request["config"];
    req.mailer = mock<Request["mailer"]>();
    req.query = {};
    req.params = { teamId: team.id };
    const tiers = await sudo.listAllFeatureTiers();
    const tierByName = (name: string) =>
      ensure(
        tiers.find((t) => t.name === name),
        `tier ${name}`,
      );
    for (const list of [stripe.subscriptions, stripe.paymentMethods]) {
      vi.spyOn(list, "list").mockResolvedValue({
        data: [],
        has_more: false,
      } as any);
    }
    return {
      pro2026Ft: tierByName("pro2026"),
      legacyProFt: tierByName("Pro"),
      growthFt: tierByName("Growth"),
    };
  }

  /** Gives the team an active monthly subscription to a tier. */
  async function subscribeTo(
    fixture: Awaited<ReturnType<typeof setupTrial>>,
    tier: { id: Team["featureTierId"] },
    seats: number,
    items: { id: string; price: { id: string | null } }[],
  ) {
    await fixture.sudo.sudoUpdateTeam({
      id: fixture.team.id,
      featureTierId: tier.id,
      seats,
      billingFrequency: "month",
      stripeSubscriptionId: "sub_test" as StripeSubscriptionId,
      stripeCustomerId: "cus_test" as StripeCustomerId,
      trialStartDate: null,
    });
    vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue({
      ...stripeSub("active"),
      items: { data: items },
    } as any);
    return vi
      .spyOn(stripe.subscriptions, "update")
      .mockResolvedValue(stripeSub("active") as any);
  }

  function request(
    fixture: Awaited<ReturnType<typeof setupTrial>>,
    tier: { id: Team["featureTierId"] },
    seats: number,
  ) {
    fixture.req.body = {
      teamId: fixture.team.id,
      featureTierId: tier.id,
      billingFrequency: "month",
      seats,
    };
    return fixture.req;
  }

  it("creates a seats-only subscription with any seat count within limits", () =>
    withTrial(async (fixture) => {
      const { sudo, team } = fixture;
      const { pro2026Ft } = await setup(fixture);
      vi.spyOn(stripe.customers, "create").mockResolvedValue({
        id: "cus_test",
      } as any);
      const create = vi
        .spyOn(stripe.subscriptions, "create")
        .mockResolvedValue({
          ...stripeSub("incomplete", {
            paymentMethod: null,
            created: NOW / 1000,
          }),
          latest_invoice: { confirmation_secret: { client_secret: "secret" } },
        } as any);
      const res = mock<Response>();
      await createSubscription(request(fixture, pro2026Ft, 2), res);
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          customer: "cus_test",
          items: [{ price: pro2026Ft.monthlySeatStripePriceId, quantity: 2 }],
        }),
      );
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ type: "needPayment" }),
      );
      expect(await sudo.getTeamById(team.id)).toMatchObject({
        featureTierId: pro2026Ft.id,
        seats: 2,
        stripeSubscriptionId: "sub_test",
      });
    }));

  it("rejects seat counts outside the tier's limits", () =>
    withTrial(async (fixture) => {
      const { pro2026Ft } = await setup(fixture);
      const update = await subscribeTo(fixture, pro2026Ft, 2, []);
      await expect(
        changeSubscription(request(fixture, pro2026Ft, 31), mock<Response>()),
      ).rejects.toThrow("does not allow 31 seats");
      await expect(
        changeSubscription(
          request(fixture, fixture.teamFt, 7),
          mock<Response>(),
        ),
      ).rejects.toThrow("does not allow 7 seats");
      expect(update).not.toHaveBeenCalled();
    }));

  it("changes seats on a seats-only subscription", () =>
    withTrial(async (fixture) => {
      const { sudo, team } = fixture;
      const { pro2026Ft } = await setup(fixture);
      const update = await subscribeTo(fixture, pro2026Ft, 2, [
        { id: "si_seat", price: { id: pro2026Ft.monthlySeatStripePriceId } },
      ]);
      await changeSubscription(
        request(fixture, pro2026Ft, 5),
        mock<Response>(),
      );
      expect(update).toHaveBeenCalledWith("sub_test", {
        cancel_at_period_end: false,
        proration_behavior: "always_invoice",
        items: [
          {
            id: "si_seat",
            price: pro2026Ft.monthlySeatStripePriceId,
            quantity: 5,
          },
        ],
      });
      expect(await sudo.getTeamById(team.id)).toMatchObject({
        featureTierId: pro2026Ft.id,
        seats: 5,
      });
    }));

  it("keeps the legacy prices when changing seats on a legacy plan", () =>
    withTrial(async (fixture) => {
      const { sudo, team } = fixture;
      const { legacyProFt } = await setup(fixture);
      const update = await subscribeTo(fixture, legacyProFt, 4, [
        { id: "si_base", price: { id: legacyProFt.monthlyBaseStripePriceId } },
      ]);
      await changeSubscription(
        request(fixture, legacyProFt, 6),
        mock<Response>(),
      );
      expect(update).toHaveBeenCalledWith(
        "sub_test",
        expect.objectContaining({
          items: [
            {
              id: undefined,
              price: legacyProFt.monthlySeatStripePriceId,
              quantity: 2,
            },
            {
              id: "si_base",
              price: legacyProFt.monthlyBaseStripePriceId,
              quantity: 1,
            },
          ],
        }),
      );
      expect(await sudo.getTeamById(team.id)).toMatchObject({
        featureTierId: legacyProFt.id,
        seats: 6,
      });
    }));

  it("switches from a legacy plan to a current plan in one prorated update", () =>
    withTrial(async (fixture) => {
      const { sudo, team } = fixture;
      const { legacyProFt, pro2026Ft } = await setup(fixture);
      const update = await subscribeTo(fixture, legacyProFt, 6, [
        { id: "si_seat", price: { id: legacyProFt.monthlySeatStripePriceId } },
        { id: "si_base", price: { id: legacyProFt.monthlyBaseStripePriceId } },
      ]);
      const del = vi.spyOn(stripe.subscriptionItems, "del");
      await changeSubscription(
        request(fixture, pro2026Ft, 6),
        mock<Response>(),
      );
      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledWith("sub_test", {
        cancel_at_period_end: false,
        proration_behavior: "always_invoice",
        items: [
          {
            id: undefined,
            price: pro2026Ft.monthlySeatStripePriceId,
            quantity: 6,
          },
          { id: "si_seat", deleted: true },
          { id: "si_base", deleted: true },
        ],
      });
      expect(del).not.toHaveBeenCalled();
      expect(await sudo.getTeamById(team.id)).toMatchObject({
        featureTierId: pro2026Ft.id,
        seats: 6,
      });
    }));

  it("rejects subscribing or switching to a legacy plan", () =>
    withTrial(async (fixture) => {
      const { legacyProFt, growthFt, pro2026Ft } = await setup(fixture);
      vi.spyOn(stripe.customers, "create").mockResolvedValue({
        id: "cus_test",
      } as any);
      const create = vi.spyOn(stripe.subscriptions, "create");
      await expect(
        createSubscription(request(fixture, legacyProFt, 4), mock<Response>()),
      ).rejects.toThrow("is not available");
      expect(create).not.toHaveBeenCalled();

      const update = await subscribeTo(fixture, pro2026Ft, 8, []);
      for (const legacyTier of [legacyProFt, growthFt]) {
        await expect(
          changeSubscription(request(fixture, legacyTier, 8), mock<Response>()),
        ).rejects.toThrow("is not available");
      }
      expect(update).not.toHaveBeenCalled();
    }));

  it("rejects restarting a lapsed subscription on its legacy plan", () =>
    withTrial(async (fixture) => {
      const { legacyProFt } = await setup(fixture);
      await subscribeTo(fixture, legacyProFt, 4, []);
      vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(
        stripeSub("canceled") as any,
      );
      const create = vi.spyOn(stripe.subscriptions, "create");
      await expect(
        createSubscription(request(fixture, legacyProFt, 4), mock<Response>()),
      ).rejects.toThrow("is not available");
      expect(create).not.toHaveBeenCalled();
    }));

  it("rejects changing between monthly and yearly billing", () =>
    withTrial(async (fixture) => {
      const { pro2026Ft } = await setup(fixture);
      const update = await subscribeTo(fixture, pro2026Ft, 2, []);
      const req = request(fixture, pro2026Ft, 2);
      req.body.billingFrequency = "year";
      await expect(changeSubscription(req, mock<Response>())).rejects.toThrow(
        BadRequestError,
      );
      expect(update).not.toHaveBeenCalled();
    }));

  it("rejects fewer seats than the team has members", () =>
    withTrial(async (fixture) => {
      const { sudo, team } = fixture;
      const { pro2026Ft } = await setup(fixture);
      for (const email of ["second@member.test", "third@member.test"]) {
        await sudo.grantTeamPermissionByEmail(team.id, email, "editor");
      }
      const create = vi.spyOn(stripe.subscriptions, "create");
      await expect(
        createSubscription(request(fixture, pro2026Ft, 2), mock<Response>()),
      ).rejects.toThrow("2 seats is not enough for the 3 members");
      expect(create).not.toHaveBeenCalled();

      const update = await subscribeTo(fixture, pro2026Ft, 3, [
        { id: "si_seat", price: { id: pro2026Ft.monthlySeatStripePriceId } },
      ]);
      await expect(
        changeSubscription(request(fixture, pro2026Ft, 2), mock<Response>()),
      ).rejects.toThrow("2 seats is not enough for the 3 members");
      expect(update).not.toHaveBeenCalled();
      await changeSubscription(
        request(fixture, pro2026Ft, 3),
        mock<Response>(),
      );
      expect(update).toHaveBeenCalledTimes(1);
    }));

  it("rejects a checkout before creating a Stripe customer", () =>
    withTrial(async (fixture) => {
      const { legacyProFt, pro2026Ft } = await setup(fixture);
      const createCustomer = vi.spyOn(stripe.customers, "create");
      await expect(
        createSubscription(request(fixture, legacyProFt, 4), mock<Response>()),
      ).rejects.toThrow("is not available");
      await expect(
        createSubscription(request(fixture, pro2026Ft, 31), mock<Response>()),
      ).rejects.toThrow("does not allow 31 seats");
      const req = request(fixture, pro2026Ft, 2);
      req.body.billingFrequency = "week";
      await expect(createSubscription(req, mock<Response>())).rejects.toThrow(
        BadRequestError,
      );
      delete req.body.seats;
      req.body.billingFrequency = "month";
      await expect(createSubscription(req, mock<Response>())).rejects.toThrow(
        BadRequestError,
      );
      expect(createCustomer).not.toHaveBeenCalled();
      expect(
        (await fixture.sudo.getTeamById(fixture.team.id)).stripeCustomerId,
      ).toBeNull();
    }));

  it("keeps the 2026 Pro plan off sale by default", () =>
    withTrial(async (fixture) => {
      const { pro2026Ft } = await setup(fixture);
      fixture.req.devflags.pricing2026 = DEVFLAGS.pricing2026;
      await subscribeTo(fixture, fixture.teamFt, 8, []);
      await expect(
        changeSubscription(request(fixture, pro2026Ft, 8), mock<Response>()),
      ).rejects.toThrow("is not available");
    }));

  it("cancels a seats-only subscription back to the free tier", () =>
    withTrial(async (fixture) => {
      const { sudo, team, req } = fixture;
      const { pro2026Ft } = await setup(fixture);
      await subscribeTo(fixture, pro2026Ft, 1, []);
      vi.spyOn(stripe.subscriptions, "list").mockResolvedValueOnce({
        data: [stripeSub("active")],
        has_more: false,
      } as any);
      const cancel = vi
        .spyOn(stripe.subscriptions, "cancel")
        .mockResolvedValue(stripeSub("canceled") as any);
      await cancelSubscription(req, mock<Response>());
      expect(cancel).toHaveBeenCalledWith("sub_test");
      expect(await sudo.getTeamById(team.id)).toMatchObject({
        featureTierId: null,
        seats: null,
        stripeSubscriptionId: null,
      });
    }));
});

describe("enterprise self-serve checkout", () => {
  /** Stops a route at its first Stripe call, after its own checks. */
  class ReachedStripe extends Error {}

  function request(
    fixture: Awaited<ReturnType<typeof setupTrial>>,
    tier: { id: Team["featureTierId"] },
    seats: number,
  ) {
    fixture.req.body = {
      teamId: fixture.team.id,
      featureTierId: tier.id,
      billingFrequency: "month",
      seats,
    };
    return fixture.req;
  }

  async function subscribeTo(
    fixture: Awaited<ReturnType<typeof setupTrial>>,
    tier: { id: Team["featureTierId"] },
  ) {
    await fixture.sudo.sudoUpdateTeam({
      id: fixture.team.id,
      featureTierId: tier.id,
      seats: 30,
      billingFrequency: "month",
      stripeSubscriptionId: "sub_test" as StripeSubscriptionId,
      stripeCustomerId: "cus_test" as StripeCustomerId,
      trialStartDate: null,
    });
  }

  function setAdmin(
    fixture: Awaited<ReturnType<typeof setupTrial>>,
    admin: boolean,
  ) {
    fixture.req.config = {
      host: "https://studio.example.com",
    } as Request["config"];
    fixture.req.devflags = {
      ...DEVFLAGS,
      adminTeamDomain: admin
        ? ensure(fixture.users[0].email.split("@")[1], "Email has a domain")
        : "not-an-admin.example.com",
    };
  }

  it("rejects checking out on an enterprise tier", () =>
    withTrial(async (fixture) => {
      const { enterpriseFt } = await findEnterpriseFt(fixture);
      setAdmin(fixture, false);
      const createCustomer = vi.spyOn(stripe.customers, "create");
      await expect(
        createSubscription(
          request(fixture, enterpriseFt, 31),
          mock<Response>(),
        ),
      ).rejects.toThrow("This feature tier cannot be used.");
      expect(createCustomer).not.toHaveBeenCalled();
    }));

  it("lets admins check out on an enterprise tier", () =>
    withTrial(async (fixture) => {
      const { enterpriseFt } = await findEnterpriseFt(fixture);
      setAdmin(fixture, true);
      vi.spyOn(stripe.customers, "create").mockRejectedValue(
        new ReachedStripe(),
      );
      await expect(
        createSubscription(
          request(fixture, enterpriseFt, 31),
          mock<Response>(),
        ),
      ).rejects.toThrow(ReachedStripe);
    }));

  it("rejects switching a subscription onto an enterprise tier", () =>
    withTrial(async (fixture) => {
      const { enterpriseFt } = await findEnterpriseFt(fixture);
      setAdmin(fixture, false);
      await subscribeTo(fixture, fixture.teamFt);
      const retrieve = vi.spyOn(stripe.subscriptions, "retrieve");
      await expect(
        changeSubscription(
          request(fixture, enterpriseFt, 31),
          mock<Response>(),
        ),
      ).rejects.toThrow("This feature tier cannot be used.");
      expect(retrieve).not.toHaveBeenCalled();
    }));

  it("rejects changing seats on an enterprise tier", () =>
    withTrial(async (fixture) => {
      const { enterpriseFt } = await findEnterpriseFt(fixture);
      setAdmin(fixture, false);
      await subscribeTo(fixture, enterpriseFt);
      const retrieve = vi.spyOn(stripe.subscriptions, "retrieve");
      await expect(
        changeSubscription(
          request(fixture, enterpriseFt, 40),
          mock<Response>(),
        ),
      ).rejects.toThrow("This feature tier cannot be used.");
      expect(retrieve).not.toHaveBeenCalled();
    }));

  it("lets admins change a subscription onto an enterprise tier", () =>
    withTrial(async (fixture) => {
      const { enterpriseFt } = await findEnterpriseFt(fixture);
      setAdmin(fixture, true);
      await subscribeTo(fixture, fixture.teamFt);
      vi.spyOn(stripe.subscriptions, "retrieve").mockRejectedValue(
        new ReachedStripe(),
      );
      await expect(
        changeSubscription(
          request(fixture, enterpriseFt, 31),
          mock<Response>(),
        ),
      ).rejects.toThrow(ReachedStripe);
    }));

  async function findEnterpriseFt(
    fixture: Awaited<ReturnType<typeof setupTrial>>,
  ) {
    const tiers = await fixture.sudo.listAllFeatureTiers();
    return {
      enterpriseFt: ensure(
        tiers.find((t) => t.name === "Enterprise"),
        "Enterprise tier is seeded",
      ),
    };
  }
});
