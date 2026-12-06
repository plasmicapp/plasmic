/** @vitest-environment node */

import {
  PublicApiTester,
  SharedApiTester,
  expectStatus,
} from "@/wab/server/__testonly__/api-tester";
import {
  createBackend,
  createDatabase,
} from "@/wab/server/__testonly__/backend-util";
import { getDefaultConnection } from "@/wab/server/db/DbCon";
import { seedTestUserAndProjects } from "@/wab/server/db/DbInit";
import { DbMgr, normalActor } from "@/wab/server/db/DbMgr";
import {
  CmsDatabase,
  CmsRow,
  CmsTable,
  User,
} from "@/wab/server/entities/Entities";
import { CmsDatabaseId, CmsMetaType } from "@/wab/shared/ApiSchema";

describe("CMS public routes", () => {
  let api: SharedApiTester;
  let publicApi: PublicApiTester;
  let baseURL: string;
  let cleanup: () => Promise<void>;

  let user: User;
  let database: CmsDatabase;

  // FizzBuzz data
  let table: CmsTable;
  let dbRows: CmsRow[];

  // Animal data
  let animalTable: CmsTable;
  let cat: CmsRow;
  let dog: CmsRow;

  // Human data
  let humanTable: CmsTable;
  let catLover: CmsRow;
  let animalHater: CmsRow;
  let dogLover1: CmsRow;
  let dogLover2: CmsRow;

  let otherDatabase: CmsDatabase;

  beforeAll(async () => {
    const {
      dburi,
      con,
      cleanup: cleanupDatabase,
    } = await createDatabase("cms_public_routes");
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
      database = await db.createCmsDatabase({
        name: "database",
        workspaceId: workspace.id,
      });
      table = await db.createCmsTable({
        identifier: "fizzbuzz",
        name: "Fizz Buzz",
        databaseId: database.id,
        schema: {
          fields: [
            {
              identifier: "num",
              name: "",
              helperText: "",
              required: true,
              hidden: false,
              localized: false,
              unique: false,
              type: CmsMetaType.NUMBER,
              defaultValueByLocale: {},
            },
            {
              identifier: "draft",
              name: "",
              helperText: "",
              required: true,
              hidden: false,
              localized: false,
              unique: false,
              type: CmsMetaType.BOOLEAN,
              defaultValueByLocale: {},
            },
            {
              identifier: "fizzbuzz",
              name: "",
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              type: CmsMetaType.TEXT,
              defaultValueByLocale: {},
            },
            {
              identifier: "secretNum",
              name: "",
              helperText: "",
              required: false,
              hidden: true,
              localized: false,
              unique: false,
              type: CmsMetaType.NUMBER,
              defaultValueByLocale: {},
            },
          ],
        },
      });
      dbRows = await db.createCmsRows(
        table.id,
        new Array(150).fill(0).map((_, num) => {
          // 0-120 have published data and draft data
          // 121-150 have draft data only
          return {
            data:
              num < 120
                ? {
                    "": {
                      num: num,
                      fizzbuzz:
                        num % 15 === 0
                          ? "fizzbuzz"
                          : num % 3 === 0
                            ? "fizz"
                            : num % 5 === 0
                              ? "buzz"
                              : null,
                      draft: false,
                      secretNum: 120 - num,
                    },
                    caps: {
                      fizzbuzz:
                        num % 15 === 0
                          ? "FIZZBUZZ"
                          : num % 3 === 0
                            ? "FIZZ"
                            : num % 5 === 0
                              ? "BUZZ"
                              : null,
                    },
                  }
                : undefined,
            draftData: {
              "": {
                num: num,
                fizzbuzz:
                  num % 15 === 0
                    ? "fizzbuzz"
                    : num % 3 === 0
                      ? "fizz"
                      : num % 5 === 0
                        ? "buzz"
                        : null,
                draft: true,
              },
            },
          };
        }),
      );

      // Create animal table
      animalTable = await db.createCmsTable({
        identifier: "animal",
        name: "Animal",
        databaseId: database.id,
        schema: {
          fields: [
            {
              identifier: "name",
              name: "Name",
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              type: CmsMetaType.TEXT,
              defaultValueByLocale: {},
            },
          ],
        },
      });

      // Create human table without fields since we have self-referential fields
      humanTable = await db.createCmsTable({
        identifier: "human",
        name: "Human",
        databaseId: database.id,
        schema: {
          fields: [],
        },
      });

      // Set schema with self-referential fields
      humanTable = await db.updateCmsTable(humanTable.id, {
        schema: {
          fields: [
            {
              identifier: "name",
              name: "Name",
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              type: CmsMetaType.TEXT,
              defaultValueByLocale: {},
            },
            {
              identifier: "age",
              name: "Age",
              helperText: "",
              required: false,
              hidden: true,
              localized: false,
              unique: false,
              type: CmsMetaType.NUMBER,
              defaultValueByLocale: {},
            },
            {
              identifier: "favoriteAnimal",
              name: "Favorite Animal",
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              type: CmsMetaType.REF,
              tableId: animalTable.id,
              defaultValueByLocale: {},
            },
            {
              identifier: "bestFriend",
              name: "Best Friend",
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              type: CmsMetaType.REF,
              tableId: humanTable.id,
              defaultValueByLocale: {},
            },
            {
              identifier: "friends",
              name: "Friends",
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              type: CmsMetaType.LIST,
              fields: [
                // @ts-expect-error Older API-created fields could omit defaults.
                {
                  identifier: "ref",
                  name: "Ref",
                  helperText: "",
                  required: false,
                  hidden: false,
                  localized: false,
                  unique: false,
                  type: CmsMetaType.REF,
                  tableId: humanTable.id,
                },
              ],
              defaultValueByLocale: {},
            },
          ],
        },
      });

      // Create animals
      cat = await db.createCmsRow(animalTable.id, {
        identifier: "cat",
        data: {
          "": {
            name: "Cat",
          },
        },
      });

      dog = await db.createCmsRow(animalTable.id, {
        identifier: "dog",
        data: {
          "": {
            name: "Dog",
          },
        },
      });

      // Create humans without self-referential data initially
      catLover = await db.createCmsRow(humanTable.id, {
        identifier: "h1",
        data: {
          "": {
            name: "Cat Lover",
            age: 50,
            favoriteAnimal: cat.id,
          },
        },
      });

      animalHater = await db.createCmsRow(humanTable.id, {
        identifier: "h2",
        data: {
          "": {
            name: "Animal Hater",
            age: 70,
            // No favoriteAnimal
          },
        },
      });

      dogLover1 = await db.createCmsRow(humanTable.id, {
        identifier: "h3",
        data: {
          "": {
            name: "Dog Lover 1",
            age: 11,
            favoriteAnimal: dog.id,
          },
        },
      });

      dogLover2 = await db.createCmsRow(humanTable.id, {
        identifier: "h4",
        data: {
          "": {
            name: "Dog Lover 2",
            age: 12,
            favoriteAnimal: dog.id,
          },
        },
      });

      // Update humans to set self-referential data
      await db.updateCmsRow(catLover.id, {
        data: {
          "": {
            bestFriend: animalHater.id,
            friends: [{ ref: animalHater.id }, { ref: catLover.id }],
          },
        },
      });

      await db.updateCmsRow(animalHater.id, {
        data: {
          "": {
            bestFriend: dogLover1.id,
            friends: [
              { ref: catLover.id },
              { ref: dogLover1.id },
              { ref: dogLover2.id },
              { ref: "non-existent-id" },
            ],
          },
        },
      });

      await db.updateCmsRow(dogLover1.id, {
        data: {
          "": {
            bestFriend: dogLover2.id,
            friends: [{ ref: dogLover2.id }],
          },
        },
      });

      // Create cycle: dogLover2 -> dogLover1
      await db.updateCmsRow(dogLover2.id, {
        data: {
          "": {
            bestFriend: dogLover1.id,
            friends: [{ ref: dogLover1.id }],
          },
        },
      });

      const archived = await db.createCmsTable({
        databaseId: database.id,
        identifier: "archived",
        name: "Archived",
      });
      await db.updateCmsTable(archived.id, { isArchived: true });
      const deleted = await db.createCmsTable({
        databaseId: database.id,
        identifier: "deleted",
        name: "Deleted",
      });
      await db.deleteCmsTable(deleted.id);

      otherDatabase = await db.createCmsDatabase({
        name: "Other database",
        workspaceId: workspace.id,
      });
      await db.createCmsTable({
        databaseId: otherDatabase.id,
        identifier: "other",
        name: "Other",
      });
    });

    const { host, cleanup: cleanupBackend } = await createBackend(dburi);
    baseURL = host;
    cleanup = async () => {
      await cleanupBackend();
      await cleanupDatabase();
    };
  });

  beforeEach(async () => {
    api = new SharedApiTester(`${baseURL}/api/v1`);
    await api.refreshCsrfToken();
    await api.login({
      email: "user@example.com",
      password: "!53kr3tz!",
    });

    publicApi = new PublicApiTester(baseURL, {
      "x-plasmic-api-cms-tokens": `${database.id}:${database.publicToken}`,
    });
  });

  afterEach(async () => {
    await api.dispose();
    await publicApi.dispose();
  });

  afterAll(async () => {
    await cleanup();
  });

  describe("queryTable", () => {
    it("responds 401 if x-plasmic-api-cms-tokens is missing", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          extraHeaders: {
            "x-plasmic-api-cms-tokens": undefined, // delete header
          },
        });
      const {
        body: { error },
      } = expectStatus(res, 401);
      expect(error).toMatchObject({
        statusCode: 401,
      });
    });

    it("responds 401 if x-plasmic-api-cms-tokens is invalid", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          extraHeaders: {
            "x-plasmic-api-cms-tokens": "bad:token",
          },
        });
      const {
        body: { error },
      } = expectStatus(res, 401);
      expect(error).toMatchObject({
        statusCode: 401,
      });
    });

    it("responds 400 if limit is negative", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({ limit: -10 }),
          },
        });
      const {
        body: { error },
      } = expectStatus(res, 400);
      expect(error).toMatchObject({
        statusCode: 400,
        issues: {
          query: [expect.stringContaining("q.limit:")],
        },
      });
    });

    it("responds 400 if offset is negative", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({ offset: -1 }),
          },
        });
      const {
        body: { error },
      } = expectStatus(res, 400);
      expect(error).toMatchObject({
        statusCode: 400,
        issues: {
          query: [expect.stringContaining("q.offset:")],
        },
      });
    });

    it("defaults to return 100 rows, published data, non-hidden fields", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
        });
      const {
        body: { rows },
      } = expectStatus(res, 200);
      expect(rows).toHaveLength(100); // check 100 rows
      for (const row of rows) {
        // check fields:
        // - secretNum not returned because it's hidden
        // - fizzbuzz not returned if null
        expect(Object.keys(row.data)).toIncludeAllMembers(["num", "draft"]);

        expect(row.data.draft).toBeFalse(); // check published data only
      }
    });

    it("defaults to return rows ordered by createdAt desc", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({
              where: {
                num: { $in: [0, 105] }, // separation to ensure createdAt is different
                fizzbuzz: "fizzbuzz",
              },
            }),
          },
        });
      const {
        body: { rows },
      } = expectStatus(res, 200);
      expect(rows.map((r) => r.data.num)).toEqual([105, 0]);
    });

    it("can return draft data only if using secret token", async () => {
      const draftRequest = {
        params: {
          dbId: database.id,
          tableIdentifier: table.identifier,
        },
        query: {
          q: JSON.stringify({
            where: {
              num: { $ge: 100 },
            },
            order: ["num"],
          }),
          draft: "1",
        },
      } as const;

      const publicTokenRes =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable(
          draftRequest,
        );
      const {
        body: { error },
      } = expectStatus(publicTokenRes, 403);
      expect(error).toMatchObject({
        statusCode: 403,
        message: "Cannot access database as a content creator",
      });

      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          ...draftRequest,
          extraHeaders: {
            "x-plasmic-api-cms-tokens": `${database.id}:${database.secretToken}`,
          },
        });
      const {
        body: { rows },
      } = expectStatus(res, 200);
      expect(rows).toHaveLength(50);
      for (const row of rows) {
        expect(row.data.draft).toBeTrue();
      }
    });

    it("can return different locale", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            locale: "caps",
            q: JSON.stringify({
              where: {
                num: { $lt: 4 },
              },
              order: ["num"],
            }),
          },
        });
      const {
        body: { rows },
      } = expectStatus(res, 200);
      expect(rows.map((r) => r.data)).toEqual([
        { num: 0, draft: false, fizzbuzz: "FIZZBUZZ" },
        { num: 1, draft: false },
        { num: 2, draft: false },
        { num: 3, draft: false, fizzbuzz: "FIZZ" },
      ]);
    });

    it("can return hidden fields", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({
              fields: ["num", "secretNum"],
              where: {
                num: { $lt: 4 },
              },
              order: ["num"],
            }),
          },
        });
      const {
        body: { rows },
      } = expectStatus(res, 200);
      expect(rows.map((r) => r.data)).toEqual([
        { num: 0, secretNum: 120 },
        { num: 1, secretNum: 119 },
        { num: 2, secretNum: 118 },
        { num: 3, secretNum: 117 },
      ]);
    });

    it("ignores _id field", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({
              fields: ["_id", "num"],
              where: { num: 0 },
            }),
          },
        });
      const {
        body: { rows },
      } = expectStatus(res, 200);
      expect(rows.map((r) => r.data)).toEqual([{ num: 0 }]);
    });

    it("can return nested fields", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: humanTable.identifier,
          },
          query: {
            q: JSON.stringify({
              where: {
                _id: { $in: [catLover.id, dogLover2.id] },
              },
              order: ["name"],
              fields: [
                "name",
                "favoriteAnimal.name",
                "bestFriend.name",
                "bestFriend.age",
                "friends.ref.name",

                "friends.ref.favoriteAnimal.name",
                "friends.ref.bestFriend.name",
                "friends.ref.friends.ref.name",

                "bestFriend.favoriteAnimal.name",
                "bestFriend.bestFriend.name",
                "bestFriend.friends.ref.name",

                "bestFriend.bestFriend.favoriteAnimal.name",
                "bestFriend.bestFriend.bestFriend.name",
                "bestFriend.bestFriend.bestFriend.age",
                "bestFriend.bestFriend.bestFriend.favoriteAnimal",
                "bestFriend.bestFriend.bestFriend.bestFriend",
                "bestFriend.bestFriend.bestFriend.friends",
              ],
            }),
          },
        });
      const {
        body: { rows },
      } = expectStatus(res, 200);
      expect(rows.map((r) => r.data)).toEqual([
        {
          name: "Cat Lover",
          favoriteAnimal: {
            name: "Cat",
          },
          bestFriend: {
            name: "Animal Hater",
            age: 70,
            bestFriend: {
              name: "Dog Lover 1",
              favoriteAnimal: {
                name: "Dog",
              },
              bestFriend: {
                name: "Dog Lover 2",
                age: 12,
                favoriteAnimal: dog.id,
                bestFriend: dogLover1.id,
                friends: [{ ref: dogLover1.id }],
              },
            },
            friends: [
              { ref: { name: "Cat Lover" } },
              { ref: { name: "Dog Lover 1" } },
              { ref: { name: "Dog Lover 2" } },
              { ref: "non-existent-id" },
            ],
          },
          friends: [
            {
              ref: {
                name: "Animal Hater",
                bestFriend: {
                  name: "Dog Lover 1",
                },
                friends: [
                  { ref: { name: "Cat Lover" } },
                  { ref: { name: "Dog Lover 1" } },
                  { ref: { name: "Dog Lover 2" } },
                  { ref: "non-existent-id" },
                ],
              },
            },
            {
              ref: {
                name: "Cat Lover",
                favoriteAnimal: { name: "Cat" },
                bestFriend: {
                  name: "Animal Hater",
                },
                friends: [
                  { ref: { name: "Animal Hater" } },
                  { ref: { name: "Cat Lover" } },
                ],
              },
            },
          ],
        },
        {
          name: "Dog Lover 2",
          favoriteAnimal: {
            name: "Dog",
          },
          bestFriend: {
            name: "Dog Lover 1",
            age: 11,
            favoriteAnimal: {
              name: "Dog",
            },
            bestFriend: {
              name: "Dog Lover 2",
              favoriteAnimal: {
                name: "Dog",
              },
              bestFriend: {
                name: "Dog Lover 1",
                age: 11,
                favoriteAnimal: dog.id,
                bestFriend: dogLover2.id,
                friends: [{ ref: dogLover2.id }],
              },
            },
            friends: [{ ref: { name: "Dog Lover 2" } }],
          },
          friends: [
            {
              ref: {
                name: "Dog Lover 1",
                favoriteAnimal: { name: "Dog" },
                bestFriend: { name: "Dog Lover 2" },
                friends: [{ ref: { name: "Dog Lover 2" } }],
              },
            },
          ],
        },
      ]);
    });

    it("sorts ascending (with shorthand)", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({
              order: ["num"],
              limit: 3,
            }),
          },
        });
      const {
        body: { rows },
      } = expectStatus(res, 200);
      expect(rows.map((r) => r.data.num)).toEqual([0, 1, 2]);
    });

    it("can sort descending", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({
              order: [{ field: "num", dir: "desc" }],
              limit: 3,
            }),
          },
        });
      const {
        body: { rows },
      } = expectStatus(res, 200);
      expect(rows.map((r) => r.data.num)).toEqual([119, 118, 117]);
    });

    it("can sort multiple fields (nulls are considered greatest value)", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({
              where: {
                num: { $lt: 20 },
              },
              order: [
                { field: "fizzbuzz", dir: "desc" },
                { field: "num", dir: "asc" },
              ],
            }),
          },
        });
      const {
        body: { rows },
      } = expectStatus(res, 200);
      expect(rows.map((r) => r.data.num)).toEqual([
        // fizzbuzz: null
        1, 2, 4, 7, 8, 11, 13, 14, 16, 17, 19,
        // fizzbuzz: "fizzbuzz"
        0, 15,
        // fizzbuzz: "fizz"
        3, 6, 9, 12, 18,
        // fizzbuzz: "buzz"
        5, 10,
      ]);
    });

    it("queries with complex where clause", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({
              where: {
                fizzbuzz: "fizzbuzz",
                $not: {
                  _id: dbRows[0].id, // not 0
                },
                $or: [
                  {
                    num: 15, // 15
                  },
                  {
                    $and: [
                      { num: { $ge: 30 } }, // 30,
                      { num: { $lt: 46 } }, // 45
                    ],
                  },
                  {
                    num: { $in: [45, 50, 55, 60] }, // 45, 60
                  },
                  {
                    num: { $gt: 90 }, // 105, not 90
                  },
                ],
              },
              order: ["num"],
            }),
          },
        });
      const {
        body: { rows },
      } = expectStatus(res, 200);
      expect(rows.map((r) => r.data.num)).toEqual([15, 30, 45, 60, 105]);
    });
    it("responds with 400 for invalid arguments", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({
              where: {
                num: { $unknown: "invalid operator" },
                textField: { $in: "value" },
                $and: "should be FilterClause array",
                $or: "should be FilterClause array",
                $not: "should be FilterCond object",
              },
            }),
          },
        });
      const {
        body: { error },
      } = expectStatus(res, 400);
      expect(error).toMatchObject({
        statusCode: 400,
        message: "Request validation failed. See issues.",
        issues: {
          query: [
            expect.stringContaining("q.where.$and:"),
            expect.stringContaining("q.where.$or:"),
            expect.stringContaining("q.where.$not:"),
            expect.stringContaining("q.where.num:"),
            expect.stringContaining("q.where.textField:"),
          ],
        },
      });
    });
    it("responds with 400 for non-existent field", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({
              where: {
                unknownField: "non-existent",
              },
            }),
          },
        });
      const {
        body: { error },
      } = expectStatus(res, 400);
      expect(error).toMatchObject({
        statusCode: 400,
        message: 'Unknown field or logical operator "unknownField"',
      });
    });
  });

  describe("countTable", () => {
    it("counts rows", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.countTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({
              limit: 1, // ignored
            }),
          },
        });
      const {
        body: { count },
      } = expectStatus(res, 200);
      expect(count).toEqual(120);
    });
    it("counts with where clause", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.countTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({
              where: {
                $and: [
                  {
                    num: { $ge: 1 },
                  },
                  {
                    num: { $le: 50 },
                  },
                ],
              },
              limit: 20, // ignored
            }),
          },
        });
      const {
        body: { count },
      } = expectStatus(res, 200);
      expect(count).toEqual(50);
    });
    it("can return count drafts only if using secret token", async () => {
      const draftRequest = {
        params: {
          dbId: database.id,
          tableIdentifier: table.identifier,
        },
        query: {
          draft: "1",
        },
      } as const;

      const publicTokenRes =
        await publicApi.tsRestClient.publicCmsReadsContract.countTable(
          draftRequest,
        );
      const {
        body: { error },
      } = expectStatus(publicTokenRes, 403);
      expect(error).toMatchObject({
        statusCode: 403,
        message: "Cannot access database as a content creator",
      });

      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.countTable({
          ...draftRequest,
          extraHeaders: {
            "x-plasmic-api-cms-tokens": `${database.id}:${database.secretToken}`,
          },
        });
      const {
        body: { count },
      } = expectStatus(res, 200);
      expect(count).toEqual(150);
    });
    it("responds with 400 for invalid arguments", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.countTable({
          params: {
            dbId: database.id,
            tableIdentifier: table.identifier,
          },
          query: {
            q: JSON.stringify({
              where: {
                num: { $unknown: "invalid operator" },
                textField: { $in: "value" },
                $and: "should be FilterClause array",
                $or: "should be FilterClause array",
                $not: "should be FilterCond object",
              },
            }),
          },
        });
      const {
        body: { error },
      } = expectStatus(res, 400);
      expect(error).toMatchObject({
        statusCode: 400,
        message: "Request validation failed. See issues.",
        issues: {
          query: [
            expect.stringContaining("q.where.$and:"),
            expect.stringContaining("q.where.$or:"),
            expect.stringContaining("q.where.$not:"),
            expect.stringContaining("q.where.num:"),
            expect.stringContaining("q.where.textField:"),
          ],
        },
      });
    });
    it("responds with 400 if fields nesting is too deep", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.queryTable({
          params: {
            dbId: database.id,
            tableIdentifier: humanTable.identifier,
          },
          query: {
            q: JSON.stringify({
              where: {
                _id: catLover.id,
              },
              fields: [
                "bestFriend.bestFriend.bestFriend.bestFriend.bestFriend",
              ],
            }),
          },
        });
      const {
        body: { error },
      } = expectStatus(res, 400);
      expect(error).toMatchObject({
        statusCode: 400,
        message:
          'Validation error for "bestFriend.bestFriend.bestFriend.bestFriend.bestFriend": cannot select more than 3 levels deep',
      });
    });
  });

  describe.each(["queryTable", "countTable"] as const)(
    "%s table and database access",
    (route) => {
      const request = (
        dbId: CmsDatabaseId,
        tableIdentifier: string,
        opts: { token?: string; draft?: boolean } = {},
      ) =>
        publicApi.tsRestClient.publicCmsReadsContract[route]({
          params: { dbId, tableIdentifier },
          query: opts.draft ? { draft: "1" } : {},
          ...(opts.token
            ? { extraHeaders: { "x-plasmic-api-cms-tokens": opts.token } }
            : {}),
        });

      it("uses at most four CMS reads for a token-authenticated request", async () => {
        const { logger } = await getDefaultConnection();
        const queries = vi.spyOn(logger, "logQuery");
        expectStatus(
          await request(otherDatabase.id, "other", {
            token: `${otherDatabase.id}:${otherDatabase.publicToken}`,
          }),
          200,
        );
        // Shared request middleware also reads dev_flag_overrides.
        const reads = queries.mock.calls.filter(
          ([sql]) =>
            /^SELECT/i.test(sql) && !sql.includes('FROM "dev_flag_overrides"'),
        );
        expect(reads.length).toBeGreaterThan(0);
        expect(reads.length).toBeLessThanOrEqual(4);
      });

      it("rejects a token for a different database", async () => {
        expectStatus(await request(otherDatabase.id, "other"), 401);
      });

      it("scopes table identifiers to the requested database", async () => {
        expectStatus(await request(database.id, "other"), 404);
      });

      it.each(["archived", "deleted", "nonexistent"])(
        "returns 404 for the %s table with published or draft access",
        async (identifier) => {
          expectStatus(await request(database.id, identifier), 404);
          expectStatus(
            await request(database.id, identifier, {
              token: `${database.id}:${database.secretToken}`,
              draft: true,
            }),
            404,
          );
        },
      );

      it("checks draft access before looking up a missing table", async () => {
        expectStatus(
          await request(database.id, "nonexistent", { draft: true }),
          403,
        );
      });
    },
  );

  describe("getDatabase", () => {
    it("returns public database info", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsReadsContract.getDatabase({
          params: {
            dbId: database.id,
          },
        });
      const { body } = expectStatus(res, 200);
      expect(body).toMatchObject({
        name: "database",
        tables: [
          expect.objectContaining({
            name: "Fizz Buzz",
            identifier: "fizzbuzz",
            schema: {
              fields: expect.toBeArrayOfSize(4),
            },
          }),
          expect.objectContaining({
            name: "Animal",
            identifier: "animal",
            schema: {
              fields: expect.toBeArrayOfSize(1),
            },
          }),
          expect.objectContaining({
            name: "Human",
            identifier: "human",
            schema: {
              fields: expect.toBeArrayOfSize(5),
            },
          }),
        ],
      });
      expect(body).toHaveProperty("publicToken");
      expect(body).not.toHaveProperty("secretToken");

      const { identifier, schema } = body.tables.find(
        (t) => t.id === humanTable.id,
      )!;
      await api.put(`/cms/databases/${database.id}/tables`, {
        tables: [{ identifier, schema }],
      });
    });
  });

  // Runs last since it adds a table to the database.
  describe("publicCmsWritesContract", () => {
    function secretHeaders() {
      return {
        "x-plasmic-api-cms-tokens": `${database.id}:${database.secretToken}`,
      };
    }

    it("responds 400 if a table schema field lacks defaultValueByLocale", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsWritesContract.upsertDatabaseTables(
          {
            params: { dbId: database.id },
            body: {
              tables: [
                {
                  identifier: "invalid",
                  name: "Invalid",
                  schema: {
                    fields: [{ identifier: "title", type: CmsMetaType.TEXT }],
                  },
                },
              ],
            },
            extraHeaders: secretHeaders(),
          },
        );
      expect(expectStatus(res, 400).body.error.issues).toMatchObject({
        body: [
          expect.stringContaining(
            "tables.0.schema.fields.0.defaultValueByLocale",
          ),
        ],
      });
    });

    it("rolls back table deletions when a new table lacks a name", async () => {
      await expect(
        api.put(`/cms/databases/${database.id}/tables`, {
          deleteUnspecified: true,
          tables: [{ identifier: "unnamed" }],
        }),
      ).rejects.toThrow('Table "unnamed" must have a name');
      const current = await api.getCmsDatabase(database.id);
      expect(current.tables.map((t) => t.id)).toContain(table.id);
    });

    it("creates, updates, publishes, and deletes rows", async () => {
      const client = publicApi.tsRestClient.publicCmsWritesContract;
      await api.put(`/cms/databases/${database.id}/tables`, {
        tables: [
          {
            name: "Notes",
            identifier: "notes",
            schema: {
              fields: [
                {
                  identifier: "title",
                  type: CmsMetaType.TEXT,
                  defaultValueByLocale: { "": "Draft" },
                },
              ],
            },
          },
        ],
      });

      const createRes = await client.createRows({
        params: { dbId: database.id, tableIdentifier: "notes" },
        query: {},
        body: { rows: [{ identifier: "first", data: null }] },
        extraHeaders: secretHeaders(),
      });
      const {
        body: {
          rows: [created],
        },
      } = expectStatus(createRes, 200);
      expect(created).toMatchObject({
        identifier: "first",
        data: null,
        draftData: { title: "Draft" },
      });

      const updateRes = await client.updateRow({
        params: { rowId: created.id },
        query: { publish: "1" },
        body: { data: { title: "Published" } },
        extraHeaders: secretHeaders(),
      });
      const { body: updated } = expectStatus(updateRes, 200);
      expect(updated).toMatchObject({
        id: created.id,
        data: { title: "Published" },
      });

      const publishRes = await client.publishRow({
        params: { rowId: created.id },
        extraHeaders: secretHeaders(),
      });
      expectStatus(publishRes, 200);

      const deleteRes = await client.deleteRow({
        params: { rowId: created.id },
        extraHeaders: secretHeaders(),
      });
      const { body: deleted } = expectStatus(deleteRes, 200);
      expect(deleted).toEqual({});
    });

    it("responds 400 if rows is missing", async () => {
      const res =
        await publicApi.tsRestClient.publicCmsWritesContract.createRows({
          params: { dbId: database.id, tableIdentifier: "notes" },
          query: {},
          body: {} as { rows: [] },
          extraHeaders: secretHeaders(),
        });
      expectStatus(res, 400);
    });
  });
});
