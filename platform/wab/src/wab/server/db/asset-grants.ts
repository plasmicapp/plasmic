import { EntityManager } from "typeorm";

export type AssetOwner = { projectId: string } | { cmsDatabaseId: string };
export type GrantState = "blocked" | "granted" | "missing";

export async function getAssetGrantState(
  em: Pick<EntityManager, "query">,
  owner: AssetOwner,
  objectId: string,
): Promise<GrantState> {
  const project = "projectId" in owner;
  // Projects can be outside a workspace. Resolve blocks against the current
  // workspace so moving an owner never requires rewriting its grants.
  const [row] = await em.query(
    `SELECT CASE
       WHEN o."deletedAt" IS NOT NULL
         ${project ? 'OR o."permanentlyDeletedAt" IS NOT NULL' : ""}
         OR w."deletedAt" IS NOT NULL OR t."deletedAt" IS NOT NULL
         OR t.assets_blocked_at IS NOT NULL THEN 'blocked'
       ELSE 'granted' END AS state
     FROM asset_membership m
     JOIN ${project ? "project" : "cms_database"} o
       ON o.id = m."${project ? "projectId" : "cmsDatabaseId"}"
     LEFT JOIN workspace w ON w.id = o."workspaceId"
     LEFT JOIN team t ON t.id = w."teamId"
     WHERE o.id = $1 AND m."objectId" = $2 AND m."deletedAt" IS NULL`,
    [project ? owner.projectId : owner.cmsDatabaseId, objectId],
  );
  return row?.state ?? "missing";
}
