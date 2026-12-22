import { doLogin } from "@/wab/server/auth/util";
import { DbMgr } from "@/wab/server/db/DbMgr";
import {
  PkgVersion,
  ProjectRevision,
  PromotionCode,
} from "@/wab/server/entities/Entities";
import "@/wab/server/extensions";
import { logger } from "@/wab/server/observability";
import { mkApiDataSource } from "@/wab/server/routes/data-source";
import {
  mkApiAppAuthConfig,
  mkApiAppEndUserAccess,
  mkApiAppRole,
} from "@/wab/server/routes/end-user";
import {
  doSafelyDeleteProject,
  mkApiProject,
  mkRevisionBroadcastData,
} from "@/wab/server/routes/projects";
import {
  commitTransaction,
  getUser,
  startTransaction,
  superDbMgr,
  userDbMgr,
} from "@/wab/server/routes/util";
import { getEntitledTeam, isPaidTeam } from "@/wab/server/subscription-status";
import {
  addCopilotExtraCredits,
  getCopilotExtraCredits,
  listCopilotExtraCreditTransactions,
} from "@/wab/server/usage/usage";
import { BadRequestError, NotFoundError } from "@/wab/shared/ApiErrors/errors";
import {
  ApiFeatureTier,
  ApiTeamCopilotCredits,
  ApiTeamDiscourseInfo,
  BranchId,
  FeatureTierId,
  ListFeatureTiersResponse,
  ListUsersResponse,
  LoginResponse,
  PkgVersionId,
  ProjectId,
  SendEmailsResponse,
  TeamId,
  UpdateSelfAdminModeRequest,
  UserId,
} from "@/wab/shared/ApiSchema";
import { adminContract } from "@/wab/shared/api/admin";
import { isValidMonthlyAllowance } from "@/wab/shared/billing/billing-util";
import { toCredits, toMicroCredits } from "@/wab/shared/billing/credits";
import { Bundle } from "@/wab/shared/bundler";
import {
  ensure,
  ensureType,
  isNonNil,
  uncheckedCast,
} from "@/wab/shared/common";
import { isSupportedDataSourceType } from "@/wab/shared/data-sources-meta/data-source-registry";
import { isGoogleAuthRequiredEmailDomain } from "@/wab/shared/devflag-utils";
import { isEnterprise } from "@/wab/shared/pricing/pricing-utils";
import { PG_INTEGER_MAX } from "@/wab/shared/utils/pg-utils";
import { initServer } from "@ts-rest/express";
import { Request, Response } from "express-serve-static-core";
import { omit, uniq } from "lodash";

import { getTeamDiscourseInfo as doGetTeamDiscourseInfo } from "@/wab/server/discourse/getTeamDiscourseInfo";
import { sendTeamSupportWelcomeEmail as doSendTeamSupportWelcomeEmail } from "@/wab/server/discourse/sendTeamSupportWelcomeEmail";
import { syncTeamDiscourseInfo as doSyncTeamDiscourseInfo } from "@/wab/server/discourse/syncTeamDiscourseInfo";
import { syncTeamSubscription } from "@/wab/server/routes/team-plans";
import { mkApiWorkspaces } from "@/wab/server/routes/workspaces";
import { broadcastProjectsMessage } from "@/wab/server/socket-util";

export async function createUser(req: Request, res: Response) {
  throw new Error("NOT IMPLEMENTED");
  // const mgr = superDbMgr(req);
  // const user = await mgr.createUser(req.body);
  // res.json({ user });
}

export async function listUsers(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const users = await mgr.listAllUsers();
  res.json(ensureType<ListUsersResponse>({ users }));
}

export async function listAllFeatureTiers(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const tiers = await mgr.listAllFeatureTiers();
  res.json(ensureType<ListFeatureTiersResponse>({ tiers }));
}

export async function addFeatureTier(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const data = uncheckedCast<ApiFeatureTier>(req.body.data);
  await mgr.addFeatureTier(data);
  res.json({});
}

export async function changeTeamOwner(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const teamId = req.body.teamId;
  const newOwner = req.body.newOwner;
  const allowUnpaidTransfer = req.body.allowUnpaidTransfer === true;

  await (teamId &&
    newOwner &&
    mgr.changeTeamOwner(teamId, newOwner, {
      allowUnpaidTransfer,
    }));
  res.json({});
}

export async function upgradePersonalTeam(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const teamId = req.body.teamId;

  await (teamId && mgr.upgradePersonalTeam(teamId));
  res.json({});
}

export async function listTeams(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const userId = req.body.userId as UserId;
  const featureTierIds = req.body.featureTierIds as FeatureTierId[];
  if (!userId && !featureTierIds) {
    throw new BadRequestError("must filter by userId or featureTierIds");
  } else if (userId && featureTierIds) {
    throw new BadRequestError(
      "cannot filter by both userId and featureTierIds",
    );
  }

  const teams = await (userId
    ? mgr.listTeamsForUser(userId)
    : mgr.listTeamsByFeatureTiers(featureTierIds));
  res.json({ teams });
}

export async function listProjects(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const ownerId = req.body.ownerId;
  const projects = await (ownerId
    ? mgr.listProjectsForUser(ownerId)
    : mgr.listAllProjects());
  res.json({ projects: projects.map(mkApiProject) });
}

export async function createWorkspace(req: Request, res: Response) {
  const mgr = superDbMgr(req);

  const { id, name, description, teamId } = req.body;
  const workspace = await mgr.createWorkspaceWithId({
    id,
    name,
    description,
    teamId,
  });

  const [apiWorkspace] = await mkApiWorkspaces(mgr, [workspace]);
  res.json({ workspace: apiWorkspace });
}

export async function deleteProjectAndRevisions(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const { projectId } = req.body;

  if (await mgr.tryGetProjectById(projectId, true)) {
    const pkg = await mgr.getPkgByProjectId(projectId);
    if (pkg) {
      await mgr.getEntMgr().getRepository(PkgVersion).delete({
        pkgId: pkg.id,
      });
    }
    await mgr.getEntMgr().getRepository(ProjectRevision).delete({
      projectId,
    });
  }
  res.json({});
}

export async function deleteProject(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  await doSafelyDeleteProject(mgr, req.body.id);
  res.json({});
}

export async function updateProjectOwner(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const project = await mgr.getProjectById(req.body.projectId);
  const user = await mgr.getUserByEmail(req.body.ownerEmail);

  await mgr.updateProjectOwner(project.id, user.id);
  res.json({});
}

export async function restoreProject(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  await mgr.restoreProject(req.body.id);
  res.json({});
}

async function getPasswordUser(req: Request, mgr: DbMgr) {
  const user = await mgr.tryGetUserByEmail(req.body.email);
  if (!user) {
    throw new NotFoundError("No user found.");
  }
  if (isGoogleAuthRequiredEmailDomain(user.email, req.devflags)) {
    throw new BadRequestError("This account requires Google sign-in");
  }
  return user;
}

export async function resetPassword(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const user = await getPasswordUser(req, mgr);
  const secret = await mgr.createResetPasswordForUser(user);
  res.json({ secret });
}

export async function setPassword(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const user = await getPasswordUser(req, mgr);
  await mgr.updateUserPassword(user, req.body.newPassword, true);
  res.json({});
}

export async function adminLoginAs(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const email = req.body.email;
  const user = ensure(
    await mgr.tryGetUserByEmail(email),
    () => `User not found`,
  );
  await new Promise<void>((resolve, reject) => {
    doLogin(req, user, (err) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
  logger.info(`admin logged in as ${getUser(req).email}`);
  res.cookie("plasmic-observer", "true");
  res.json(ensureType<LoginResponse>({ status: true, user }));
}

export async function getDevFlagOverrides(req: Request, res: Response) {
  const data = (await superDbMgr(req).tryGetDevFlagOverrides())?.data ?? "";
  res.json({ data });
}

export async function setDevFlagOverrides(req: Request, res: Response) {
  // Use userDbMgr so that data is stamped with the user's id
  await userDbMgr(req).setDevFlagOverrides(req.body.data);
  res.json({});
}

export async function getDevFlagVersions(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const versions = await mgr.getDevFlagVersions();
  res.json({ versions });
}

export async function cloneProject(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const projectId = req.body.projectId;
  const project = await mgr.cloneProject(projectId, req.bundler, {
    ownerId: ensure(req.user, () => "User not found").id,
    revisionNum: req.body.revisionNum,
  });

  // By default, turn off invite only for projects cloned this way
  await mgr.updateProject({ id: project.id, inviteOnly: true });
  res.json({ projectId: project.id });
}

export async function revertProjectRevision(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const projectId = req.body.projectId;
  const rev = req.body.revision;
  await mgr.revertProjectRev(projectId, rev);
  res.json({ projectId });
}

export async function getLatestProjectRevision(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const projectId = req.params.projectId as ProjectId;
  const branchId = req.query.branchId as BranchId;
  const rev = await mgr.getLatestProjectRev(projectId, { branchId });
  res.json({ rev });
}

export async function saveProjectRevisionData(req: Request, res: Response) {
  const projectId = req.params.projectId as ProjectId;
  const branchId = req.body.branchId as BranchId;

  const { commit } = await startTransaction(req, async () => {
    const mgr = superDbMgr(req);

    const rev = await mgr.getLatestProjectRev(projectId, { branchId });

    if (rev.revision !== req.body.revision) {
      throw new BadRequestError(
        `Revision has since been updated from ${req.body.revision} to ${rev.revision}`,
      );
    }

    // Make sure it's valid JSON
    JSON.parse(req.body.data);

    const newRev = await mgr.saveProjectRev({
      projectId: projectId,
      branchId,
      data: req.body.data,
      revisionNum: rev.revision + 1,
    });
    await mgr.clearPartialRevisionsCacheForProject(projectId, undefined);

    return commitTransaction({ newRev });
  });

  res.json({ rev: omit(commit.newRev, "data") });

  await broadcastProjectsMessage({
    room: `projects/${projectId}`,
    type: "update",
    message: {
      projectId,
      rev: mkRevisionBroadcastData(commit.newRev),
    },
  });
}

export async function getPkgVersion(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  let pkgVersion: PkgVersion;
  if (req.query.pkgVersionId) {
    pkgVersion = await mgr.getPkgVersionById(
      req.query.pkgVersionId as PkgVersionId,
    );
  } else if (req.query.pkgId) {
    pkgVersion = await mgr.getPkgVersion(
      req.query.pkgId as string,
      req.query.version as string | undefined,
    );
  } else {
    throw new BadRequestError("Must specify either PkgVersion ID or Pkg ID");
  }
  res.json({
    pkgVersion,
  });
}

export async function savePkgVersion(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const pkgVersionId = req.params.pkgVersionId;
  const data = req.body.data as string;
  const pkgVersion = await mgr.getPkgVersionById(pkgVersionId);
  await mgr.updatePkgVersion(pkgVersion.pkgId, pkgVersion.version, null, {
    model: data,
  });
  res.json({
    pkgVersion,
  });
}

export async function deactivateUser(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const user = await mgr.getUserById(req.body.userId);
  await mgr.deleteUser(user, !req.body.clearPassword);
  res.json({});
}

export async function reactivateUser(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  await mgr.restoreUser(req.body.userId);
  res.json({});
}

export async function upgradeTeam(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const {
    teamId,
    featureTierId,
    seats,
    billingFrequency,
    billingEmail,
    stripeCustomerId,
    stripeSubscriptionId,
    monthlyAiCredits,
    monthlyCdnGb,
  } = req.body;
  // Enterprise allowances are negotiated, so they must be given. Otherwise,
  // a missing allowance (undefined or null) is computed from the tier.
  const tier = featureTierId ? await mgr.getFeatureTier(featureTierId) : null;
  for (const [name, value] of Object.entries({
    monthlyAiCredits,
    monthlyCdnGb,
  })) {
    if (value == null) {
      if (isEnterprise(tier)) {
        throw new BadRequestError(`${name} is required for enterprise tiers`);
      }
    } else if (!isValidMonthlyAllowance(value)) {
      throw new BadRequestError(
        `${name} must be an integer between 0 and ${PG_INTEGER_MAX}`,
      );
    }
  }
  await mgr.sudoUpdateTeam({
    id: teamId,
    featureTierId,
    seats,
    billingFrequency,
    billingEmail,
    stripeCustomerId,
    stripeSubscriptionId,
    monthlyAiCredits: monthlyAiCredits ?? undefined,
    monthlyCdnGb: monthlyCdnGb ?? undefined,
  });
  await syncTeamSubscription(
    { superMgr: mgr, devflags: req.devflags },
    teamId,
    null,
  );
  res.json({});
}

export async function upsertSsoConfig(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const { teamId, domain, provider, config } = req.body;
  const sso = await mgr.upsertSsoConfig({
    teamId,
    domains: [domain],
    ssoType: "oidc",
    config,
    provider,
  });
  res.json(sso);
}

export async function getSsoByTeam(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const teamId = req.query.teamId as TeamId;
  const sso = await mgr.getSsoConfigByTeam(teamId);
  res.json(sso ?? null);
}

export async function getTeamByWhiteLabelName(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const team = await mgr.getTeamByWhiteLabelName(req.query.name as string);
  logger.info(`TEAM: ${req.query.name}`, team);
  res.json({ team: team });
}

export async function updateTeamWhiteLabelInfo(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const team = await mgr.getTeamById(req.body.id as TeamId);
  const team2 = await mgr.updateTeamWhiteLabelInfo(
    team.id,
    req.body.whiteLabelInfo,
  );
  res.json({ team: team2 });
}

export async function updateTeamWhiteLabelName(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const team = await mgr.updateTeamWhiteLabelName(
    req.body.id as TeamId,
    req.body.whiteLabelName,
  );
  res.json({ team: team });
}

export async function updateSelfAdminMode(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const disabled = uncheckedCast<UpdateSelfAdminModeRequest>(
    req.body,
  ).adminModeDisabled;
  await mgr.updateAdminMode({
    id: getUser(req).id,
    disabled,
  });
  res.json({});
}

export async function createPromotionCode(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const { id, message, expirationDate, trialDays } = req.body as PromotionCode;
  await mgr.createPromotionCode(id, message, trialDays, expirationDate);
  res.json({});
}

export async function getAppAuthMetrics(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const { recency, threshold } = req.query;
  const metrics = await mgr.getAppAuthMetrics(
    recency ? parseInt(recency as string) : undefined,
    threshold ? parseInt(threshold as string) : undefined,
  );
  res.json({ metrics });
}

// Describe app auth and used data sources in a project
export async function getProjectAppMeta(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const { projectId } = req.params;

  const rev = await mgr.getLatestProjectRev(projectId as string);
  const appAuthConfig = await mgr.getAppAuthConfig(projectId as string);
  const roles = await mgr.listAppRoles(projectId as string);
  const accesses = await mgr.listAppAccessRules(projectId as string);

  const bundle = JSON.parse(rev.data) as Bundle;

  const sourceIds: string[] = [];
  for (const inst of Object.values(bundle.map)) {
    if (inst.__type === "DataSourceOpExpr") {
      sourceIds.push(inst.sourceId);
    }
  }

  const dataSources = await Promise.all(
    uniq(sourceIds).map((id) => mgr.getDataSourceById(id)),
  );

  const meta = {
    projectId,
    appAuthConfig: appAuthConfig
      ? mkApiAppAuthConfig(appAuthConfig)
      : undefined,
    roles: roles.map(mkApiAppRole),
    accesses: accesses.map(mkApiAppEndUserAccess),
    dataSources: dataSources
      .filter((ds) => isSupportedDataSourceType(ds.source))
      .map((ds) => mkApiDataSource(ds)),
  };

  res.json(meta);
}

export async function getTeamDiscourseInfo(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const teamId = req.params.teamId as TeamId;
  const info: ApiTeamDiscourseInfo | undefined = await doGetTeamDiscourseInfo(
    mgr,
    teamId,
  );
  if (info) {
    res.json(info);
  } else {
    throw new NotFoundError();
  }
}

export async function syncTeamDiscourseInfo(req: Request, res: Response) {
  const mgr = superDbMgr(req);
  const teamId = req.params.teamId as TeamId;
  const slug = req.body.slug;
  const name = req.body.name;
  res.json(
    uncheckedCast<ApiTeamDiscourseInfo>(
      await doSyncTeamDiscourseInfo(mgr, teamId, slug, name),
    ),
  );
}

const s = initServer();
export const adminServer = s.router(adminContract, {
  getTeamCopilotCredits: {
    handler: async ({ req, params: { teamId } }) => {
      const mgr = superDbMgr(req);
      const team = await getCopilotCreditsTeam(mgr, teamId);
      return {
        status: 200,
        body: await getTeamCopilotCreditsResponse(mgr, team.id),
      };
    },
  },
  addTeamCopilotCredits: {
    handler: async ({
      req,
      params: { teamId },
      body: { id, credits, reason },
    }) => {
      const mgr = superDbMgr(req);
      const team = await getCopilotCreditsTeam(mgr, teamId);
      if (credits > 0 && !(await isPaidTeam(team, mgr))) {
        throw new BadRequestError(
          "Only paid organizations can get extra AI credits",
        );
      }
      await addCopilotExtraCredits(mgr, {
        id,
        teamId: team.id,
        microCredits: toMicroCredits(credits),
        reason,
        createdById: getUser(req).id,
      });
      return {
        status: 200,
        body: await getTeamCopilotCreditsResponse(mgr, team.id),
      };
    },
  },
});

async function getCopilotCreditsTeam(mgr: DbMgr, teamId: TeamId) {
  return getEntitledTeam(await mgr.getTeamById(teamId));
}

async function getTeamCopilotCreditsResponse(
  mgr: DbMgr,
  teamId: TeamId,
): Promise<ApiTeamCopilotCredits> {
  const extra = await getCopilotExtraCredits(mgr, teamId);
  return {
    remaining: extra ? toCredits(extra.microCredits) : 0,
    transactions: await listCopilotExtraCreditTransactions(mgr, teamId),
  };
}

export async function sendTeamSupportWelcomeEmail(req: Request, res: Response) {
  const teamId = req.params.teamId as TeamId;
  res.json(
    uncheckedCast<SendEmailsResponse>(
      await doSendTeamSupportWelcomeEmail(req, teamId),
    ),
  );
}

export async function getProjectBranchesMetadata(req: Request, res: Response) {
  const projectId = req.params.projectId as ProjectId;
  const mgr = superDbMgr(req);
  const branches = await mgr.listBranchesForProject(projectId, true);
  const pkg = ensure(
    await mgr.getPkgByProjectId(projectId),
    `No pkg for project ${projectId}`,
  );
  const pkgVersions = await mgr.listPkgVersions(pkg.id, {
    includeData: false,
    unfiltered: true,
  });
  const project = await mgr.getProjectById(projectId);
  const commitGraph = await mgr.getCommitGraphForProject(projectId);
  const usersIds = uniq(pkgVersions.map((v) => v.createdById)).filter(isNonNil);
  const users = await mgr.getUsersById(usersIds);

  res.json({
    branches,
    pkgVersions,
    project,
    commitGraph,
    users,
  });
}
