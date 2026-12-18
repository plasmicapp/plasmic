import { validateEncryptionKeys } from "@/wab/server/secrets";
import {
  randomizedTransformer,
  isV2,
  stableTransformer,
} from "@/wab/server/util/credential-encryption";
import { Client, type ClientConfig } from "pg";
import { parse } from "pg-connection-string";

const encryptedColumns = [
  { table: "data_source", column: "credentials", type: "jsonb" },
  { table: "oauth_token", column: "token", type: "jsonb" },
  { table: "team_api_token", column: "token", type: "text" },
  { table: "temporary_team_api_token", column: "token", type: "text" },
  { table: "workspace_api_token", column: "token", type: "text" },
  { table: "workspace_user", column: "token", type: "text" },
  { table: "end_user_directory", column: "token", type: "text" },
  { table: "app_auth_config", column: "token", type: "text", nullable: true },
];

const usage = `Set DATABASE_URI and choose one mode.
  --preflight  Check that both legacy and v2 values decrypt without writing.
  --apply      Re-encrypt legacy values with v2.
  --verify-v2  Fail on any legacy value or unreadable v2 value without writing.`;

type Mode = "--preflight" | "--apply" | "--verify-v2";

// Use a standalone connection in autocommit. Keep SQL, parameters and pg errors
// out of application logs, including when authentication or a constraint fails.
async function rotateEncryptedColumns(db: Client, mode: Mode, batchSize = 100) {
  validateEncryptionKeys();
  let ok = true;
  for (const { table, column, type, nullable } of encryptedColumns) {
    const json = type === "jsonb";
    const cipher = json ? randomizedTransformer : stableTransformer;
    const bind = (n: number) => (json ? `to_jsonb($${n}::text)` : `$${n}`);
    const counts = {
      v2: 0,
      legacy: 0,
      updated: 0,
      changed: 0,
      nulls: 0,
      errors: 0,
    };
    let cursor: string | undefined;
    while (true) {
      const result = await db.query<{ id: string; value: unknown }>(
        `SELECT id, ${column} AS value FROM ${table}
         ${cursor === undefined ? "" : "WHERE id > $2"}
         ORDER BY id LIMIT $1`,
        cursor === undefined ? [batchSize] : [batchSize, cursor],
      );
      for (const { id, value } of result.rows) {
        cursor = id;
        if (value === null && nullable) {
          counts.nulls++;
          continue;
        }
        try {
          // pg returns a JSONB string as the underlying JS string.
          if (typeof value !== "string") {
            throw new Error("Invalid column type");
          }
          const alreadyV2 = isV2(value);
          if (!alreadyV2 && mode === "--verify-v2") {
            counts.legacy++;
            continue;
          }
          const plaintext = cipher.from(value)!;
          if (json) {
            JSON.parse(plaintext);
          }
          if (alreadyV2) {
            counts.v2++;
            continue;
          }
          counts.legacy++;
          if (mode === "--apply") {
            const v2Ciphertext = cipher.to(plaintext)!;
            if (
              !isV2(v2Ciphertext) ||
              cipher.from(v2Ciphertext) !== plaintext
            ) {
              throw new Error("Failed round trip");
            }
            const update = await db.query(
              `UPDATE ${table} SET ${column} = ${bind(1)}
               WHERE id = $2 AND ${column} = ${bind(3)}`,
              [v2Ciphertext, id, value],
            );
            if (update.rowCount === 1) {
              counts.updated++;
            } else {
              counts.changed++;
            }
          }
        } catch {
          counts.errors++;
        }
      }
      console.log(JSON.stringify({ table, ...counts }));
      if (result.rows.length < batchSize) {
        break;
      }
    }
    if (
      counts.errors ||
      counts.changed ||
      (mode === "--verify-v2" && counts.legacy)
    ) {
      ok = false;
    }
  }
  return ok;
}

export const _testOnly = { encryptedColumns, rotateEncryptedColumns };

async function main() {
  const mode = process.argv[2];
  const connectionString = process.env.DATABASE_URI;
  if (
    !connectionString ||
    process.argv.length !== 3 ||
    (mode !== "--preflight" && mode !== "--apply" && mode !== "--verify-v2")
  ) {
    console.error(usage);
    process.exitCode = 1;
    return;
  }
  // pg would let a passwordless connectionString override WAB_DBPASSWORD.
  const config = parse(connectionString) as ClientConfig;
  const db = new Client({
    ...config,
    password: process.env.WAB_DBPASSWORD || config.password,
    application_name: "rotate-encrypted-columns",
    lock_timeout: 2000,
    statement_timeout: 30000,
  });
  try {
    await db.connect();
    if (!(await rotateEncryptedColumns(db, mode))) {
      process.exitCode = 1;
    }
  } finally {
    await db.end();
  }
}

if (require.main === module) {
  main().catch(() => {
    console.error(
      "Credential scan failed. Check the database connection, schema and keys.",
    );
    process.exitCode = 1;
  });
}
