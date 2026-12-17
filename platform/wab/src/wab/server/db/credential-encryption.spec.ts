import { createDatabase } from "@/wab/server/__testonly__/backend-util";
import { ANON_USER, DbMgr, SUPER_USER } from "@/wab/server/db/DbMgr";
import { DataSource, OauthToken } from "@/wab/server/entities/Entities";
import { tokenVariants } from "@/wab/server/util/credential-encryption";

it("queries active tokens across versions and round trips JSONB strings", async () => {
  const db = await createDatabase("credential_encryption");
  try {
    await db.con.transaction(async (em) => {
      // Use the real column types without requiring unrelated foreign keys.
      for (const table of [
        "team_api_token",
        "temporary_team_api_token",
        "app_auth_config",
        "oauth_token",
        "data_source",
      ]) {
        await em.query(
          `CREATE TEMP TABLE ${table} AS TABLE public.${table} WITH NO DATA`,
        );
      }
      const mgr = new DbMgr(em, SUPER_USER);
      for (const index of [0, 1]) {
        const id = "id" + index;
        const token = "test" + index;
        const variants = tokenVariants(token);
        for (const table of ["team_api_token", "app_auth_config"]) {
          await em.query(
            `INSERT INTO ${table} (id, token, "deletedAt") VALUES ($1,$2,NULL),($3,$4,now())`,
            [id, variants[index], "deleted" + index, variants[1 - index]],
          );
        }
        expect((await mgr.getTeamApiToken(token))?.id).toBe(id);
        expect(
          await new DbMgr(em, ANON_USER).getTeamApiToken(token),
        ).toBeUndefined();
        expect((await mgr.getAppAuthConfigForToken(token))?.id).toBe(id);
        const temp = await new DbMgr(em, SUPER_USER, {
          teamApiToken: token,
        }).createTemporaryTeamApiToken();
        expect(temp.fromTeamTokenId).toBe(id);
        await em.query(
          "UPDATE temporary_team_api_token SET token=$1 WHERE id=$2",
          [tokenVariants(temp.token)[index], temp.id],
        );
        const revoke = () =>
          new DbMgr(em, SUPER_USER, {
            temporaryTeamApiToken: temp.token,
          }).revokeTemporaryTeamApiToken();
        await revoke();
        await expect(revoke()).rejects.toThrow();
        await mgr.revokeTeamApiToken(token);
        expect(await mgr.getTeamApiToken(token)).toBeUndefined();
      }
      for (const invalid of [123, ["test0"]]) {
        expect(await mgr.getAppAuthConfigForToken(invalid)).toBeUndefined();
      }
      const credentials = { accessToken: "a", refreshToken: "b" };
      await em.save(DataSource, { id: "source", credentials });
      await em.insert(OauthToken, { id: "oauth", token: credentials });
      expect((await em.find(DataSource))[0].credentials).toEqual(credentials);
      expect((await em.find(OauthToken))[0].token).toEqual(credentials);
      for (const [table, column] of [
        ["data_source", "credentials"],
        ["oauth_token", "token"],
      ]) {
        expect(
          await em.query(
            `SELECT jsonb_typeof(${column}) AS kind FROM ${table}`,
          ),
        ).toEqual([{ kind: "string" }]);
      }
    });
  } finally {
    await db.cleanup();
  }
});
