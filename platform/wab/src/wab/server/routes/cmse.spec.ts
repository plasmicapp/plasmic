/** @vitest-environment node */

import { SharedApiTester } from "@/wab/server/__testonly__/api-tester";
import {
  createBackend,
  createDatabase,
} from "@/wab/server/__testonly__/backend-util";
import { seedTestUserAndProjects } from "@/wab/server/db/DbInit";
import { DbMgr, normalActor } from "@/wab/server/db/DbMgr";
import { CmsRow, CmsTable, User } from "@/wab/server/entities/Entities";
import { UniqueViolationError } from "@/wab/shared/ApiErrors/cms-errors";
import { BadRequestError } from "@/wab/shared/ApiErrors/errors";
import { CmsMetaType, CmsRowId, CmsTableSchema } from "@/wab/shared/ApiSchema";

const ROWS = 10;

describe("CMS tests", () => {
  let api: SharedApiTester;
  let baseURL: string;
  let cleanup: () => Promise<void>;

  let user: User;
  let table: CmsTable;
  let legacyTable: CmsTable;
  let published: CmsRow[];
  let published0Duplicate: CmsRow;
  let draft: CmsRow;
  let check: CmsRow;

  /** Test checkUniqueFields and updateCmsRow (publish) have the same behavior. */
  async function testCheckAndPublish(
    rowId: CmsRowId,
    data: { numField: number | null; textField: string | null },
  ) {
    const uniqueFieldChecks = await api.checkUniqueFields(table.id, {
      rowId,
      uniqueFieldsData: data,
    });

    try {
      const publishResult = await api.updateCmsRow(rowId, {
        data: { "": data },
      });
      expect(publishResult).toMatchObject({
        id: rowId,
        data: { "": data },
      });
      // Since updateCmsRow succeeded, there should be no conflicts
      expect(uniqueFieldChecks.every((c) => !c.conflictRowId)).toBe(true);
    } catch (err: unknown) {
      if (err instanceof UniqueViolationError) {
        expect(err.violations).toEqual(uniqueFieldChecks);
      } else {
        throw err;
      }
    }

    return uniqueFieldChecks;
  }

  beforeAll(async () => {
    const {
      dburi,
      con,
      cleanup: cleanupDatabase,
    } = await createDatabase("unique_test");
    await con.transaction(async (em) => {
      const userAndProjects = await seedTestUserAndProjects(
        em,
        {
          email: "user@example.com",
        },
        0,
      );
      user = userAndProjects.user;

      const db = new DbMgr(em, normalActor(user.id));

      const team = await db.createTeam("team");
      const workspace = await db.createWorkspace({
        name: "workspace",
        description: "description",
        teamId: team.id,
      });
      const database = await db.createCmsDatabase({
        name: "database",
        workspaceId: workspace.id,
      });
      table = await db.createCmsTable({
        identifier: "tableIdentifier",
        name: "tableName",
        databaseId: database.id,
        schema: {
          fields: [
            {
              identifier: "numField",
              name: "",
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: true,
              type: CmsMetaType.NUMBER,
              defaultValueByLocale: {},
            },
            {
              identifier: "textField",
              name: "",
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: true,
              type: CmsMetaType.TEXT,
              defaultValueByLocale: {},
            },
          ],
        },
      });
      legacyTable = await db.createCmsTable({
        databaseId: database.id,
        name: "Legacy",
        identifier: "legacy",
        schema: {
          fields: [
            { identifier: "title", type: CmsMetaType.TEXT },
            { ...table.schema.fields[0], defaultValueByLocale: { "": 42 } },
            { identifier: "author", type: CmsMetaType.REF },
            { identifier: "category", type: CmsMetaType.ENUM },
          ],
        } as CmsTableSchema,
      });
      published = await db.createCmsRows(
        table.id,
        new Array(ROWS).fill(0).map((_, i) => ({
          data: { "": { numField: i, textField: `${i}` } },
        })),
      );
      published0Duplicate = await db.createCmsRow(table.id, {
        data: { "": { numField: 0, textField: "0" } },
      });
      draft = await db.createCmsRow(table.id, {
        draftData: { "": { numField: -1, textField: "draft" } },
      });
      check = await db.createCmsRow(table.id, {
        draftData: { "": {} },
      });
    });

    const { host, cleanup: cleanupBackend } = await createBackend(dburi);
    baseURL = `${host}/api/v1`;
    cleanup = async () => {
      await cleanupBackend();
      await cleanupDatabase();
    };
  });

  beforeEach(async () => {
    api = new SharedApiTester(baseURL);
    await api.refreshCsrfToken();
    await api.login({
      email: "user@example.com",
      password: "!53kr3tz!",
    });
  });

  afterEach(async () => {
    await api.dispose();
  });

  afterAll(async () => {
    await cleanup();
  });

  it("creates a draft and resaves a stored model with incomplete field metadata", async () => {
    const row = await api.createCmsRow(legacyTable.id, {
      data: null,
      draftData: null,
    });
    expect(row.draftData).toEqual({ "": { numField: 42 } });

    const database = await api.getCmsDatabase(legacyTable.databaseId);
    const { schema } = database.tables.find((t) => t.id === legacyTable.id)!;
    expect(schema.fields[0].defaultValueByLocale).toEqual({});
    expect(schema.fields[1].defaultValueByLocale).toEqual({ "": 42 });
    expect(
      (await api.updateCmsTable(legacyTable.id, { schema })).schema,
    ).toEqual(schema);
  });

  it("responds with 400 if a table schema field lacks defaultValueByLocale", async () => {
    const schema = {
      fields: [{ identifier: "title", type: CmsMetaType.TEXT }],
    } as CmsTableSchema;
    await expect(
      api.createCmsTable(table.databaseId, {
        name: "invalid",
        identifier: "invalid",
        schema,
      }),
    ).rejects.toThrow(BadRequestError);
    await expect(api.updateCmsTable(table.id, { schema })).rejects.toThrow(
      BadRequestError,
    );
  });

  it("deletes a table", async () => {
    const created = await api.createCmsTable(table.databaseId, {
      name: "to delete",
      identifier: "toDelete",
    });
    expect(await api.deleteCmsTable(created.id)).toEqual({});
    const db = await api.getCmsDatabase(table.databaseId);
    expect(db.tables.map((t) => t.id)).not.toContain(created.id);
  });

  it("responds with 400 if missing unique fields", async () => {
    await expect(
      api.checkUniqueFields(table.id, {
        rowId: check.id,
        uniqueFieldsData: {},
      }),
    ).rejects.toThrow(BadRequestError);
  });

  it("responds with 400 if unique fields data not set", async () => {
    await expect(
      api.checkUniqueFields(table.id, {
        rowId: check.id,
        uniqueFieldsData: {
          numField: null,
          textField: undefined,
        },
      }),
    ).rejects.toThrow(BadRequestError);
  });

  it("allows unique data", async () => {
    expect(
      await api.checkUniqueFields(table.id, {
        rowId: check.id,
        uniqueFieldsData: { numField: ROWS * 2 },
      }),
    ).toEqual([
      {
        fieldIdentifier: "numField",
        value: ROWS * 2,
        conflictRowId: null,
      },
    ]);
    expect(
      await api.checkUniqueFields(table.id, {
        rowId: check.id,
        uniqueFieldsData: { textField: "unique" },
      }),
    ).toEqual([
      {
        fieldIdentifier: "textField",
        value: "unique",
        conflictRowId: null,
      },
    ]);
    expect(
      await testCheckAndPublish(check.id, {
        numField: ROWS * 2,
        textField: "unique",
      }),
    ).toEqual([
      {
        fieldIdentifier: "numField",
        value: ROWS * 2,
        conflictRowId: null,
      },
      {
        fieldIdentifier: "textField",
        value: "unique",
        conflictRowId: null,
      },
    ]);
  });

  it("allows multiple null values", async () => {
    expect(
      await testCheckAndPublish(check.id, {
        numField: null,
        textField: "unique1",
      }),
    ).toEqual([
      {
        fieldIdentifier: "numField",
        value: null,
        conflictRowId: null,
      },
      {
        fieldIdentifier: "textField",
        value: "unique1",
        conflictRowId: null,
      },
    ]);
    expect(
      await testCheckAndPublish(draft.id, {
        numField: null,
        textField: "unique2",
      }),
    ).toEqual([
      {
        fieldIdentifier: "numField",
        value: null,
        conflictRowId: null,
      },
      {
        fieldIdentifier: "textField",
        value: "unique2",
        conflictRowId: null,
      },
    ]);
  });

  it("only allows conflicts with draft data", async () => {
    const result = await testCheckAndPublish(check.id, {
      numField: 1,
      textField: "draft",
    });
    expect(result).toEqual([
      {
        fieldIdentifier: "numField",
        value: 1,
        conflictRowId: published[1].id,
      },
      {
        fieldIdentifier: "textField",
        value: "draft",
        conflictRowId: null,
      },
    ]);
  });

  it("only allows conflicts with same row id", async () => {
    const result = await testCheckAndPublish(published[1].id, {
      numField: 1,
      textField: "2",
    });
    expect(result).toEqual([
      { fieldIdentifier: "numField", value: 1, conflictRowId: null },
      {
        fieldIdentifier: "textField",
        value: "2",
        conflictRowId: published[2].id,
      },
    ]);
  });

  it("rejects and returns one conflicting row, even if there are multiple", async () => {
    const result = await api.checkUniqueFields(table.id, {
      rowId: check.id,
      uniqueFieldsData: { numField: 0 },
    });
    expect(result).toEqual([
      {
        fieldIdentifier: "numField",
        value: 0,
        conflictRowId: expect.toBeOneOf([
          published[0].id,
          published0Duplicate.id,
        ]),
      },
    ]);
  });

  it("works for all ROWS", async () => {
    const start = Date.now();
    let requestCount = 0;
    for (let i = 0; i <= ROWS; i++) {
      const numResult = await api.checkUniqueFields(table.id, {
        rowId: check.id,
        uniqueFieldsData: { numField: i },
      });
      ++requestCount;
      expect(numResult).toEqual([
        {
          fieldIdentifier: "numField",
          value: i,
          conflictRowId: i === ROWS ? null : published[i].id,
        },
      ]);

      const textResult = await api.checkUniqueFields(table.id, {
        rowId: check.id,
        uniqueFieldsData: { textField: `${i}` },
      });
      ++requestCount;
      expect(textResult).toEqual([
        {
          fieldIdentifier: "textField",
          value: `${i}`,
          conflictRowId: i === ROWS ? null : published[i].id,
        },
      ]);
    }
    const end = Date.now();
    console.log(
      `Average response time with ${ROWS} rows: ${
        (end - start) / requestCount
      }ms`,
    );
  });
});
