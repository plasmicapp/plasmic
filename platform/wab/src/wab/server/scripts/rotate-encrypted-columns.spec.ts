import { createDatabase } from "@/wab/server/__testonly__/backend-util";
import { _testOnly } from "@/wab/server/scripts/rotate-encrypted-columns";
import { getEncryptionKeys } from "@/wab/server/secrets";
import {
  randomizedTransformer,
  stableTransformer,
  tokenVariants,
} from "@/wab/server/util/credential-encryption";
import { delay } from "@/wab/shared/common";
import Cryptr from "cryptr";
import { Client } from "pg";
import type { Connection } from "typeorm";

const { encryptedColumns, rotateEncryptedColumns } = _testOnly;

function expectAllEncryptedColumns(con: Connection) {
  const entityColumns = con.entityMetadatas.flatMap((entity) =>
    entity.columns
      .filter((column) => {
        const transformers = [column.transformer].flat();
        return (
          transformers.includes(randomizedTransformer) ||
          transformers.includes(stableTransformer)
        );
      })
      .map((column) => ({
        table: entity.tableName,
        column: column.databaseName,
        type: column.type,
        nullable: column.isNullable,
      })),
  );
  const configured = encryptedColumns.map((column) => ({
    nullable: false,
    ...column,
  }));
  expect(new Set(configured)).toEqual(new Set(entityColumns));
}

it("rotates all columns in place and safely retries a partial batch", async () => {
  const db = await createDatabase("rotate_credentials");
  const client = new Client({
    connectionString: db.dburi,
    application_name: "rotation-test",
  });
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    expectAllEncryptedColumns(db.con);
    await client.connect();
    await client.query("CREATE SCHEMA fixtures; SET search_path TO fixtures");
    const value = JSON.stringify({ secret: "test" });
    const old = new Cryptr(getEncryptionKeys().legacy).encrypt(value);
    for (const { table, column, type } of encryptedColumns) {
      await client.query(
        `CREATE TABLE ${table} AS TABLE public.${table} WITH NO DATA`,
      );
      if (type === "jsonb") {
        await client.query(
          `INSERT INTO ${table} (id, ${column}) VALUES ('a', to_jsonb($1::text))`,
          [old],
        );
      } else {
        await client.query(
          `INSERT INTO ${table} (id, token, "deletedAt") VALUES ('a',$1,now()),('b',$2,NULL)`,
          tokenVariants("test"),
        );
      }
    }
    await client.query("INSERT INTO app_auth_config (id) VALUES ('c')");
    expect(await rotateEncryptedColumns(client, "--preflight")).toBe(true);
    expect(await rotateEncryptedColumns(client, "--verify-v2")).toBe(false);
    await client.query(
      "INSERT INTO data_source (id, credentials) VALUES ('b',to_jsonb($1::text))",
      [old],
    );
    await client.query(
      "INSERT INTO workspace_user (id, token) VALUES ('bad','v2:00')",
    );
    const replacement = randomizedTransformer.to("{}");
    let scan: Promise<boolean> | undefined;
    await db.con.transaction(async (em) => {
      await em.query(
        "UPDATE fixtures.data_source SET credentials=to_jsonb($1::text) WHERE id='a'",
        [replacement],
      );
      await em.query("DELETE FROM fixtures.data_source WHERE id='b'");
      scan = rotateEncryptedColumns(client, "--apply", 2);
      // Let the scan read the pre-commit snapshot and block on its first UPDATE.
      for (let i = 0; i < 100; i++) {
        await em.query("SELECT pg_stat_clear_snapshot()");
        const waiting =
          await em.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
          AND application_name='rotation-test' AND wait_event_type='Lock'`);
        if (waiting.length) {
          return;
        }
        await delay(10);
      }
      throw new Error("Expected a concurrent update");
    });
    expect(await scan).toBe(false);
    const summaries = log.mock.calls.map(([line]) => JSON.parse(line));
    expect(summaries).toContainEqual(
      expect.objectContaining({ table: "data_source", changed: 2 }),
    );
    expect(summaries).toContainEqual(
      expect.objectContaining({ table: "workspace_user", errors: 1 }),
    );
    expect(
      (await client.query("SELECT credentials FROM data_source")).rows,
    ).toEqual([{ credentials: replacement }]);
    expect(await rotateEncryptedColumns(client, "--verify-v2")).toBe(false);
    await client.query("UPDATE workspace_user SET token=$1 WHERE id='bad'", [
      tokenVariants("fixed")[0],
    ]);
    const before = (await client.query("SELECT token FROM oauth_token")).rows[0]
      .token;
    expect(randomizedTransformer.from(before)).toBe(value);
    expect(await rotateEncryptedColumns(client, "--apply", 1)).toBe(true);
    expect(await rotateEncryptedColumns(client, "--verify-v2")).toBe(true);
    expect(
      (await client.query("SELECT token FROM oauth_token")).rows[0].token,
    ).toBe(before);
    const tokens = encryptedColumns.filter(({ type }) => type === "text");
    for (const { table, column } of tokens) {
      const { rows } = await client.query(
        `SELECT ${column} AS token,"deletedAt" FROM ${table} ORDER BY id`,
      );
      expect(rows[0].deletedAt).not.toBeNull();
      expect(rows[0].token).toBe(stableTransformer.to("test"));
      expect(rows[1].token).toBe(stableTransformer.to("test"));
      if (table === "app_auth_config") {
        expect(rows[2].token).toBeNull();
      }
    }
  } finally {
    log.mockRestore();
    await client.end();
    await db.cleanup();
  }
});
