import {
  getTeamAndWorkspace,
  withDb,
} from "@/wab/server/__testonly__/backend-util";
import { SkipSafeDelete } from "@/wab/server/db/DbMgr";
import { AssetOwner, getAssetGrantState } from "@/wab/server/db/asset-grants";
import {
  AssetMembership,
  Project,
  Workspace,
  Team,
} from "@/wab/server/entities/Entities";
import { mkUuid } from "@/wab/shared/common";

function grant(owner: AssetOwner) {
  return {
    ...owner,
    id: mkUuid(),
    createdAt: new Date(),
    updatedAt: new Date(),
    objectId: "file",
  };
}

it("applies the current workspace's organization block to project and CMS grants", () =>
  withDb(async (sudo, _users, [db, otherDb], project, em) => {
    const { team, workspace } = await getTeamAndWorkspace(db());
    const other = await getTeamAndWorkspace(otherDb());
    const cms = await db().createCmsDatabase({
      name: "Assets",
      workspaceId: workspace.id,
    });
    const projectOwner = { projectId: project.id };
    const cmsOwner = { cmsDatabaseId: cms.id };
    const state = (owner: AssetOwner) => getAssetGrantState(em, owner, "file");
    await em.insert(AssetMembership, grant(projectOwner));
    expect(await state(cmsOwner)).toBe("missing");
    await em.insert(AssetMembership, grant(cmsOwner));
    await sudo.sudoUpdateTeam({
      id: team.id,
      adminNote: "Investigating usage",
    });
    expect(await state(projectOwner)).toBe("granted");
    expect(await state(cmsOwner)).toBe("granted");
    expect(await db().getTeamById(team.id)).not.toHaveProperty("adminNote");

    await sudo.sudoUpdateTeam({ id: team.id, assetsBlockedAt: new Date() });
    await db().updateTeam({
      id: team.id,
      assetsBlockedAt: null,
      adminNote: "changed",
    });
    const adminFields = await em.findOne(Team, team.id, {
      select: ["adminNote"],
    });
    expect(adminFields?.adminNote).toBe("Investigating usage");
    expect(await state(projectOwner)).toBe("blocked");
    expect(await state(cmsOwner)).toBe("blocked");
    expect(await getAssetGrantState(em, cmsOwner, "ungranted")).toBe("missing");
    await em.update(Project, project.id, { workspaceId: other.workspace.id });
    expect(await state(projectOwner)).toBe("granted");
    await sudo.sudoUpdateTeam({ id: team.id, assetsBlockedAt: null });
    expect(await state(cmsOwner)).toBe("granted");
    await em.update(Workspace, workspace.id, { deletedAt: new Date() });
    expect(await state(cmsOwner)).toBe("blocked");
    await em.update(Team, other.team.id, { deletedAt: new Date() });
    expect(await state(projectOwner)).toBe("blocked");
    await em.update(Project, project.id, { workspaceId: null });
    expect(await state(projectOwner)).toBe("granted");
    await em.update(Workspace, workspace.id, { deletedAt: null });
    await em.update(AssetMembership, cmsOwner, { deletedAt: new Date() });
    expect(await state(cmsOwner)).toBe("missing");
  }));

it("denies deleted owners, restores project access and cleans up purged grants", () =>
  withDb(async (sudo, _users, [db], project, em) => {
    const { workspace } = await getTeamAndWorkspace(db());
    const cms = await db().createCmsDatabase({
      name: "Assets",
      workspaceId: workspace.id,
    });
    const projectOwner = { projectId: project.id };
    const cmsOwner = { cmsDatabaseId: cms.id };
    await em.insert(AssetMembership, [grant(projectOwner), grant(cmsOwner)]);
    await db().deleteProject(project.id, SkipSafeDelete);
    expect(await getAssetGrantState(em, projectOwner, "file")).toBe("blocked");
    await db().restoreProject(project.id);
    expect(await getAssetGrantState(em, projectOwner, "file")).toBe("granted");
    await sudo.permanentlyDeleteProject(project.id, { force: true });
    expect(await em.count(AssetMembership, projectOwner)).toBe(0);
    expect(await getAssetGrantState(em, projectOwner, "file")).toBe("missing");
    await em.insert(AssetMembership, grant(projectOwner));
    expect(await getAssetGrantState(em, projectOwner, "file")).toBe("blocked");

    expect(await getAssetGrantState(em, cmsOwner, "file")).toBe("granted");
    await db().deleteCmsDatabase(cms.id);
    expect(await getAssetGrantState(em, cmsOwner, "file")).toBe("blocked");
    await sudo.permanentlyDeleteCms(cms.id);
    expect(await em.count(AssetMembership, cmsOwner)).toBe(0);
    expect(await getAssetGrantState(em, cmsOwner, "file")).toBe("missing");
  }));
