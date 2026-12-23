import { MigrationInterface, QueryRunner } from "typeorm";

export class AssetDeliveryState1796515200000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE team
      ADD COLUMN admin_note text,
      ADD COLUMN assets_blocked_at timestamptz`);
    await runner.query(`CREATE TABLE asset_membership (
      id text PRIMARY KEY,
      "createdAt" timestamptz NOT NULL,
      "updatedAt" timestamptz NOT NULL,
      "deletedAt" timestamptz,
      "createdById" text REFERENCES "user"(id),
      "updatedById" text REFERENCES "user"(id),
      "deletedById" text REFERENCES "user"(id),
      "projectId" text REFERENCES project(id) ON DELETE CASCADE,
      "cmsDatabaseId" text REFERENCES cms_database(id) ON DELETE CASCADE,
      CHECK (num_nonnulls("projectId", "cmsDatabaseId") = 1),
      "objectId" text NOT NULL CHECK ("objectId" <> '')
    )`);
    for (const [column, suffix] of [
      ["projectId", "project"],
      ["cmsDatabaseId", "cms"],
    ]) {
      await runner.query(`CREATE UNIQUE INDEX asset_membership_${suffix}
        ON asset_membership ("${column}", "objectId") WHERE "${column}" IS NOT NULL`);
    }
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE asset_membership`);
    await runner.query(
      `ALTER TABLE team DROP COLUMN assets_blocked_at, DROP COLUMN admin_note`,
    );
  }
}
