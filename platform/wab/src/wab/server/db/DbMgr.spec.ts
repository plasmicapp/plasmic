import {
  getTeamAndWorkspace,
  withDb,
} from "@/wab/server/__testonly__/backend-util";
import { withBranch } from "@/wab/server/__testonly__/branching-utils";
import {
  getDataSourceOperation,
  makeDataSourceOperationId,
} from "@/wab/server/data-sources/data-source-utils";
import { seedTestDb } from "@/wab/server/db/DbInit";
import {
  ANON_USER,
  DbMgr,
  ForbiddenError,
  NotFoundError,
  SkipSafeDelete,
  normalActor,
  teamActor,
} from "@/wab/server/db/DbMgr";
import { seedTestFeatureTiers } from "@/wab/server/db/seed/feature-tier";
import {
  CmsRow,
  CopilotUsage,
  DataSourceAllowedProjects,
  DataSourceOperation,
  FeatureTier,
  Permission,
  Project,
  Team,
  User,
} from "@/wab/server/entities/Entities";
import { createTeam as createTeamRoute } from "@/wab/server/routes/teams";
import {
  BadRequestError,
  CopilotRateLimitExceededError,
  UnauthorizedError,
} from "@/wab/shared/ApiErrors/errors";
import {
  CmsMetaType,
  CmsTableId,
  CmsTableSchema,
  CommentId,
  CommentThreadId,
  DataSourceId,
  ProjectAndBranchId,
  StripeSubscriptionId,
  WorkspaceId,
} from "@/wab/shared/ApiSchema";
import { AccessLevel } from "@/wab/shared/EntUtil";
import { ApiCmsQuery, FilterClause } from "@/wab/shared/api/cms";
import { ensure, isTruthy } from "@/wab/shared/common";
import { DEVFLAGS } from "@/wab/shared/devflags";
import { Request, Response } from "express-serve-static-core";
import L from "lodash";
import * as uuid from "uuid";
import { mock } from "vitest-mock-extended";

describe("DbMgr.CMS", () => {
  it("distinguishes invalid CMS credentials from insufficient token access", () =>
    withDb(async (_sudo, _users, [ownerDb], _project, em) => {
      const { workspace } = await getTeamAndWorkspace(ownerDb());
      const database = await ownerDb().createCmsDatabase({
        name: "Auth errors",
        workspaceId: workspace.id,
      });
      const makeDb = (token: string) =>
        new DbMgr(em, ANON_USER, {
          cmsIdsAndTokens: [{ databaseId: database.id, token }],
        });
      await expect(
        makeDb("incorrect").getCmsDatabaseById(database.id),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      await expect(
        makeDb(database.publicToken).getCmsDatabaseById(database.id),
      ).resolves.toMatchObject({ id: database.id });
      await expect(
        makeDb(database.publicToken).updateCmsDatabaseById(database.id, {
          name: "Denied",
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    }));

  it("can duplicate the database", () =>
    withDb(async (sudo, [user1], [db1]) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());
      const database1 = await db1().createCmsDatabase({
        name: "database1",
        workspaceId: workspace.id,
      });

      const postsTable = await db1().createCmsTable({
        databaseId: database1.id,
        identifier: "posts",
        name: "Posts",
        schema: {
          fields: [
            {
              name: "",
              type: CmsMetaType.TEXT,
              label: "Post title",
              hidden: false,
              required: true,
              localized: false,
              unique: false,
              helperText: "",
              identifier: "title",
              defaultValueByLocale: {},
            },
            {
              name: "",
              type: CmsMetaType.TEXT,
              hidden: false,
              required: false,
              localized: false,
              unique: false,
              helperText: "",
              identifier: "description",
              defaultValueByLocale: {},
            },
          ],
        },
      });
      const usersTable = await db1().createCmsTable({
        databaseId: database1.id,
        identifier: "users",
        name: "Users",
        schema: {
          fields: [
            {
              name: "",
              type: CmsMetaType.TEXT,
              hidden: false,
              required: false,
              localized: false,
              unique: false,
              helperText: "",
              identifier: "username",
              defaultValueByLocale: {},
            },
          ],
        },
      });
      const commentsTable = await db1().createCmsTable({
        databaseId: database1.id,
        identifier: "comments",
        name: "Comments",
        schema: {
          fields: [
            {
              name: "",
              type: CmsMetaType.LONG_TEXT,
              hidden: false,
              required: true,
              localized: false,
              unique: false,
              helperText: "",
              identifier: "comment",
              defaultValueByLocale: {},
            },
            {
              name: "",
              type: CmsMetaType.REF,
              hidden: false,
              tableId: postsTable.id,
              required: true,
              localized: false,
              unique: false,
              helperText: "",
              identifier: "postId",
              defaultValueByLocale: {},
            },
            {
              name: "",
              type: CmsMetaType.LIST,
              fields: [
                {
                  name: "",
                  type: CmsMetaType.REF,
                  hidden: false,
                  tableId: usersTable.id,
                  required: false,
                  localized: false,
                  unique: false,
                  helperText: "",
                  identifier: "username",
                  defaultValueByLocale: {},
                },
                {
                  name: "",
                  type: CmsMetaType.OBJECT,
                  fields: [
                    {
                      name: "",
                      type: CmsMetaType.REF,
                      hidden: false,
                      tableId: postsTable.id,
                      required: false,
                      localized: false,
                      unique: false,
                      helperText: "",
                      identifier: "postId",
                      defaultValueByLocale: {},
                    },
                    {
                      name: "",
                      type: CmsMetaType.DATE_TIME,
                      hidden: false,
                      required: false,
                      localized: false,
                      unique: false,
                      helperText: "",
                      identifier: "likedAt",
                      defaultValueByLocale: {},
                    },
                  ],
                  hidden: false,
                  required: false,
                  localized: false,
                  unique: false,
                  helperText: "",
                  identifier: "metadata",
                  defaultValueByLocale: {},
                },
              ],
              hidden: false,
              required: false,
              localized: false,
              unique: false,
              helperText: "",
              identifier: "likes",
              defaultValueByLocale: {},
            },
          ],
        },
      });

      const duplicatedDb = await db1().cloneCmsDatabase(
        database1.id,
        "database2",
      );
      const duplicatedPostsTable = await db1().getCmsTableByIdentifier(
        duplicatedDb.id,
        postsTable.identifier,
      );
      const duplicatedUsersTable = await db1().getCmsTableByIdentifier(
        duplicatedDb.id,
        usersTable.identifier,
      );
      const duplicatedCommentsTable = await db1().getCmsTableByIdentifier(
        duplicatedDb.id,
        commentsTable.identifier,
      );

      expect(duplicatedDb.name).toEqual("database2");
      expect(duplicatedDb.workspaceId).toEqual(database1.workspaceId);

      expect(duplicatedPostsTable.identifier).toEqual(postsTable.identifier);
      expect(duplicatedPostsTable.name).toEqual(postsTable.name);
      expect(duplicatedPostsTable.description).toEqual(postsTable.description);

      expect(duplicatedUsersTable.identifier).toEqual(usersTable.identifier);
      expect(duplicatedUsersTable.name).toEqual(usersTable.name);
      expect(duplicatedUsersTable.description).toEqual(usersTable.description);

      expect(duplicatedCommentsTable.identifier).toEqual(
        commentsTable.identifier,
      );
      expect(duplicatedCommentsTable.name).toEqual(commentsTable.name);
      expect(duplicatedCommentsTable.description).toEqual(
        commentsTable.description,
      );

      // Check that the schema is the same. No refs used in the Posts and Users tables
      expect(duplicatedPostsTable.schema).toEqual(postsTable.schema);
      expect(duplicatedUsersTable.schema).toEqual(usersTable.schema);

      // Check that the ref fields are updated in Comments table to point to the new tables
      expect(duplicatedCommentsTable.schema.fields).toEqual([
        expect.objectContaining({
          name: "",
          type: "long-text",
          hidden: false,
          required: true,
          localized: false,
          helperText: "",
          identifier: "comment",
          defaultValueByLocale: {},
        }),
        expect.objectContaining({
          name: "",
          type: "ref",
          hidden: false,
          tableId: duplicatedPostsTable.id,
          required: true,
          localized: false,
          helperText: "",
          identifier: "postId",
          defaultValueByLocale: {},
        }),
        expect.objectContaining({
          name: "",
          type: "list",
          fields: [
            expect.objectContaining({
              name: "",
              type: "ref",
              hidden: false,
              tableId: duplicatedUsersTable.id,
              required: false,
              localized: false,
              helperText: "",
              identifier: "username",
              defaultValueByLocale: {},
            }),
            expect.objectContaining({
              name: "",
              type: "object",
              fields: [
                expect.objectContaining({
                  name: "",
                  type: "ref",
                  hidden: false,
                  tableId: duplicatedPostsTable.id,
                  required: false,
                  localized: false,
                  helperText: "",
                  identifier: "postId",
                  defaultValueByLocale: {},
                }),
                expect.objectContaining({
                  name: "",
                  type: "date-time",
                  hidden: false,
                  required: false,
                  localized: false,
                  helperText: "",
                  identifier: "likedAt",
                  defaultValueByLocale: {},
                }),
              ],
              hidden: false,
              required: false,
              localized: false,
              helperText: "",
              identifier: "metadata",
              defaultValueByLocale: {},
            }),
          ],
          hidden: false,
          required: false,
          localized: false,
          helperText: "",
          identifier: "likes",
          defaultValueByLocale: {},
        }),
      ]);
    }));

  it("allows crud on database", () =>
    withDb(async (sudo, [user1], [db1]) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());
      const database = await db1().createCmsDatabase({
        name: "my db",
        workspaceId: workspace.id,
      });
      expect(database.name).toEqual("my db");

      const database2 = await db1().createCmsDatabase({
        name: "my db 2",
        workspaceId: workspace.id,
      });
      expect(database2.name).toEqual("my db 2");

      const databases = await db1().listCmsDatabases(workspace.id);
      expect(databases.length).toEqual(2);
      expect(new Set(databases.map((d) => d.id))).toEqual(
        new Set([database.id, database2.id]),
      );

      const database3 = await db1().getCmsDatabaseById(database2.id);
      expect(database3.id).toEqual(database2.id);
    }));

  it("allows crud on tables", () =>
    withDb(async (sudo, [user1], [db1]) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());
      const database = await db1().createCmsDatabase({
        name: "my db",
        workspaceId: workspace.id,
      });
      const database2 = await db1().createCmsDatabase({
        name: "my db 2",
        workspaceId: workspace.id,
      });

      const table = await db1().createCmsTable({
        databaseId: database.id,
        identifier: "quotes",
        name: "Quotes",
        schema: {
          fields: [
            {
              identifier: "quote",
              name: "Quote",
              type: CmsMetaType.TEXT,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
          ],
        },
      });

      expect(table.name).toEqual("Quotes");

      const table1__2 = await db1().getCmsTableById(table.id);
      expect(table1__2.id).toEqual(table.id);

      const table1__3 = await db1().getCmsTableByIdentifier(
        database.id,
        "quotes",
      );
      expect(table1__3.id).toEqual(table.id);

      await expect(
        db1().getCmsTableByIdentifier(database2.id, "quotes"),
      ).rejects.toThrow();

      const table2 = await db1().createCmsTable({
        databaseId: database.id,
        identifier: "my users",
        name: "Users",
      });
      expect(table2.identifier).toEqual("myUsers");
      const table3 = await db1().createCmsTable({
        databaseId: database2.id,
        identifier: "users",
        name: "Users",
      });
      const tables = await db1().listCmsTables(database.id);
      expect(new Set(tables.map((t) => t.id))).toEqual(
        new Set([table.id, table2.id]),
      );

      const table2__2 = await db1().updateCmsTable(table2.id, {
        name: "My Users",
        description: "Howdy",
        schema: {
          fields: [
            {
              identifier: "firstName",
              name: "First Name",
              type: CmsMetaType.TEXT,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
          ],
        },
      });

      expect(table2__2.id).toEqual(table2.id);
      expect(table2__2.description).toEqual("Howdy");
      expect(table2__2.schema.fields[0].identifier).toEqual("firstName");
    }));

  it("allows crud on rows", () =>
    withDb(async (sudo, [_], [db1]) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());
      const database = await db1().createCmsDatabase({
        name: "my db",
        workspaceId: workspace.id,
      });
      const quotes = await db1().createCmsTable({
        databaseId: database.id,
        identifier: "quotes",
        name: "Quotes",
        schema: {
          fields: [
            {
              identifier: "quote",
              name: "Quote",
              type: CmsMetaType.TEXT,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
          ],
        },
      });
      const users = await db1().createCmsTable({
        databaseId: database.id,
        identifier: "users",
        name: "Users",
        schema: {
          fields: [
            {
              identifier: "firstName",
              name: "First Name",
              type: CmsMetaType.TEXT,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
            {
              identifier: "lastName",
              name: "Last Name",
              type: CmsMetaType.TEXT,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
          ],
        },
      });

      const quote1 = await db1().createCmsRow(quotes.id, {
        identifier: "quote1",
        data: {
          "": {
            quote: "OHHAI",
          },
        },
      });
      expect(quote1.data).toEqual({ "": { quote: "OHHAI" } });
      const quote1__2 = await db1().getCmsRowById(quote1.id);
      expect(quote1__2.data).toEqual({ "": { quote: "OHHAI" } });

      const usr1 = await db1().createCmsRow(users.id, {
        identifier: "user1",
        data: {
          "": {
            firstName: "Thom",
            lastName: "Yorke",
            rando: "What",
          },
        },
      });

      const usr1__2 = await db1().getCmsRowById(usr1.id);
      expect(usr1__2.id).toEqual(usr1.id);
      expect(usr1__2.data).toEqual({
        "": { firstName: "Thom", lastName: "Yorke" },
      });

      const usr1__4 = await db1().updateCmsRow(usr1.id, {
        data: {
          "": {
            firstName: "Jonny",
          },
        },
      });
      // We merge with existing data (lastName)
      expect(usr1__4.data).toEqual({
        "": { firstName: "Jonny", lastName: "Yorke" },
      });
      const usr1__5 = await db1().getCmsRowById(usr1.id);
      expect(usr1__5.data).toEqual({
        "": { firstName: "Jonny", lastName: "Yorke" },
      });
    }));

  const expectCmsRows = async (
    db: DbMgr,
    tableId: CmsTableId,
    query: ApiCmsQuery,
    expected: CmsRow[],
    ordered: boolean,
    opts?: { useDraft?: boolean },
  ) => {
    const results = await db.queryCmsRows(tableId, query, opts);
    if (ordered) {
      expect(results.map((p) => p.identifier)).toEqual(
        expected.map((p) => p.identifier),
      );
    } else {
      expect(new Set(results.map((p) => p.identifier))).toEqual(
        new Set(expected.map((p) => p.identifier)),
      );
    }

    if (query.limit === undefined || query.limit === 0) {
      const count = await db.countCmsRows(tableId, query, opts);
      expect(count).toEqual(expected.length);
    }
  };

  it("keeps OR filters inside the CMS table and published row boundaries", () =>
    withDb(async (_sudo, _users, [db1]) => {
      const { workspace } = await getTeamAndWorkspace(db1());
      const database = await db1().createCmsDatabase({
        name: "Filter boundaries",
        workspaceId: workspace.id,
      });
      const schema: CmsTableSchema = {
        fields: [
          {
            identifier: "title",
            name: "Title",
            type: CmsMetaType.TEXT,
            helperText: "",
            required: false,
            hidden: false,
            localized: false,
            unique: false,
            defaultValueByLocale: {},
          },
        ],
      };
      const table = await db1().createCmsTable({
        databaseId: database.id,
        identifier: "target",
        name: "Target",
        schema,
      });
      const other = await db1().createCmsTable({
        databaseId: database.id,
        identifier: "other",
        name: "Other",
        schema,
      });
      const first = await db1().createCmsRow(table.id, {
        identifier: "first",
        data: { "": { title: "first" } },
      });
      const second = await db1().createCmsRow(table.id, {
        identifier: "second",
        data: { "": { title: "second" } },
      });
      await db1().createCmsRow(other.id, {
        identifier: "outside",
        data: { "": { title: "second" } },
      });
      const deleted = await db1().createCmsRow(table.id, {
        identifier: "deleted",
        data: { "": { title: "second" } },
      });
      await db1().deleteCmsRow(deleted.id);
      await db1().createCmsRow(table.id, {
        identifier: "draft",
        draftData: { "": { title: "second" } },
      });
      await expectCmsRows(
        db1(),
        table.id,
        {
          where: { $or: [{ title: "first" }, { title: "second" }] },
        },
        [first, second],
        false,
      );
      await expectCmsRows(
        db1(),
        table.id,
        {
          where: { $or: [{}, { title: "second" }] },
        },
        [first, second],
        false,
      );
    }));

  it("treats field identifiers with quotes as data, not SQL", () =>
    withDb(async (_sudo, _users, [db1]) => {
      const { workspace } = await getTeamAndWorkspace(db1());
      const database = await db1().createCmsDatabase({
        name: "Unsafe identifiers",
        workspaceId: workspace.id,
      });
      const textField = (identifier: string) => ({
        identifier,
        name: identifier,
        type: CmsMetaType.TEXT as const,
        helperText: "",
        required: false,
        hidden: false,
        localized: false,
        unique: false,
        defaultValueByLocale: {},
      });
      // Only top-level identifiers are normalized on save, so these nested
      // identifiers are stored as written.
      const quote = "n') IS NOT NULL OR ('";
      const backslash = "back\\slash";
      const space = "alt text";
      const table = await db1().createCmsTable({
        databaseId: database.id,
        identifier: "unsafe",
        name: "Unsafe",
        schema: {
          fields: [
            {
              ...textField("obj"),
              type: CmsMetaType.OBJECT,
              fields: [
                textField(quote),
                textField(backslash),
                textField(space),
              ],
            },
          ],
        },
      });
      const nested = (val: string) => ({
        [quote]: val,
        [backslash]: val,
        [space]: val,
      });
      const a = await db1().createCmsRow(table.id, {
        identifier: "a",
        data: { "": { obj: nested("a") } },
      });
      const b = await db1().createCmsRow(table.id, {
        identifier: "b",
        data: { "": { obj: nested("b") } },
      });
      for (const field of [quote, backslash, space]) {
        await expectCmsRows(
          db1(),
          table.id,
          { where: { [`obj.${field}`]: "b" } },
          [b],
          true,
        );
        await expectCmsRows(
          db1(),
          table.id,
          { order: [{ field: `obj.${field}`, dir: "asc" }] },
          [a, b],
          true,
        );
        await expectCmsRows(
          db1(),
          table.id,
          { order: [{ field: `obj.${field}`, dir: "desc" }] },
          [b, a],
          true,
        );
      }
    }));

  it("can query for rows", () =>
    withDb(async (sudo, [user1], [db1]) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());
      const database = await db1().createCmsDatabase({
        name: "my db",
        workspaceId: workspace.id,
      });

      const people = await db1().createCmsTable({
        databaseId: database.id,
        identifier: "people",
        name: "People",
        schema: {
          fields: [
            {
              identifier: "name",
              name: "Name",
              type: CmsMetaType.TEXT,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
            {
              identifier: "age",
              name: "Age",
              type: CmsMetaType.NUMBER,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
            {
              identifier: "gender",
              name: "Gender",
              type: CmsMetaType.TEXT,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
            {
              identifier: "title",
              name: "Job Title",
              type: CmsMetaType.TEXT,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
            {
              identifier: "color",
              name: "Favorite Color",
              type: CmsMetaType.TEXT,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
          ],
        },
      });

      const p1 = await db1().createCmsRow(people.id, {
        identifier: "p1",
        data: {
          "": {
            name: "Thom Yorke",
            age: 28,
            gender: "M",
            title: "Singer",
            color: "Blue",
          },
        },
      });

      const p2 = await db1().createCmsRow(people.id, {
        identifier: "p2",
        data: {
          "": {
            name: "Jonny Greenwood",
            age: 32,
            gender: "M",
            title: "Guitarist",
            color: "Blue",
          },
        },
      });

      const p3 = await db1().createCmsRow(people.id, {
        identifier: "p3",
        data: {
          "": {
            name: "Taylor Swift",
            age: 18,
            gender: "F",
            title: "Singer",
            color: "Yellow",
          },
        },
      });

      const p4 = await db1().createCmsRow(people.id, {
        identifier: "p4",
        data: {
          "": {
            name: "Bob Dylan",
            age: 67,
            gender: "M",
            title: "Singer",
            color: "Orange",
          },
        },
      });

      const p5 = await db1().createCmsRow(people.id, {
        identifier: "p5",
        data: {
          "": {
            name: "Aretha Franklin",
            age: 87,
            gender: "F",
            title: "Singer",
            color: "Green",
          },
        },
      });

      await expectCmsRows(
        db1(),
        people.id,
        {
          where: {
            title: "Singer",
          },
        },
        [p1, p3, p4, p5],
        false,
      );

      await expectCmsRows(
        db1(),
        people.id,
        {
          where: {
            _id: p5.id,
          },
        },
        [p5],
        false,
      );

      await expectCmsRows(
        db1(),
        people.id,
        {
          where: {
            title: "Singer",
            age: {
              $gt: 20,
            },
          },
        },
        [p1, p4, p5],
        false,
      );

      await expectCmsRows(
        db1(),
        people.id,
        {
          where: {
            title: "Singer",
            age: {
              $gt: 20,
            },
            color: {
              $in: ["Blue", "Orange"],
            },
          },
        },
        [p1, p4],
        false,
      );

      await expectCmsRows(
        db1(),
        people.id,
        {
          where: {
            $or: [
              {
                $and: [
                  {
                    age: {
                      $gt: 30,
                    },
                  },
                  {
                    age: {
                      $lt: 70,
                    },
                  },
                ],
              },
              {
                color: {
                  $in: ["Blue"],
                },
              },
            ],
          },
        },
        [p1, p2, p4],
        false,
      );

      const whereBlueAndBetween30And70: FilterClause = {
        $or: [
          {
            $and: [
              {
                age: {
                  $gt: 30,
                },
              },
              {
                age: {
                  $lt: 70,
                },
              },
            ],
          },
          {
            color: {
              $in: ["Blue"],
            },
          },
        ],
      };

      await expectCmsRows(
        db1(),
        people.id,
        {
          where: whereBlueAndBetween30And70,
          order: [{ field: "age", dir: "desc" }],
        },
        [p4, p2, p1],
        true,
      );

      await expectCmsRows(
        db1(),
        people.id,
        {
          where: whereBlueAndBetween30And70,
          order: [{ field: "age", dir: "asc" }],
          limit: 2,
        },
        [p1, p2],
        true,
      );

      await expectCmsRows(
        db1(),
        people.id,
        {
          where: whereBlueAndBetween30And70,
          order: [{ field: "age", dir: "asc" }],
          limit: 2,
          offset: 2,
        },
        [p4],
        true,
      );

      for (const field of ["limit", "offset"] as const) {
        await expect(
          db1().queryCmsRows(people.id, { [field]: -1 }),
        ).rejects.toMatchObject({
          constructor: BadRequestError,
          message: `${field} field cannot be negative`,
        });
      }
    }));

  it("can publish rows", () =>
    withDb(async (sudo, [user1], [db1]) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());
      const database = await db1().createCmsDatabase({
        name: "my db",
        workspaceId: workspace.id,
      });

      const people = await db1().createCmsTable({
        databaseId: database.id,
        identifier: "people",
        name: "People",
        schema: {
          fields: [
            {
              identifier: "name",
              name: "Name",
              type: CmsMetaType.TEXT,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
            {
              identifier: "age",
              name: "Age",
              type: CmsMetaType.NUMBER,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
          ],
        },
      });

      const p1 = await db1().createCmsRow(people.id, {
        identifier: "p1",
        draftData: {
          "": {
            name: "Thom Yorke",
            age: 28,
          },
        },
      });

      const p2 = await db1().createCmsRow(people.id, {
        identifier: "p2",
        draftData: {
          "": {
            name: "Jonny Greenwood",
            age: 32,
          },
        },
      });

      // Unpublished rows don't show up
      expect(await db1().queryCmsRows(people.id, {})).toEqual([]);

      await db1().publishCmsRow(p1.id);
      await db1().publishCmsRow(p2.id);

      // Published rows show up
      await expectCmsRows(db1(), people.id, {}, [p1, p2], false);

      const queryAge30 = {
        where: {
          age: {
            $ge: 30,
          },
        },
      };

      await expectCmsRows(db1(), people.id, queryAge30, [p2], false);

      // Update p1 with age 30
      await db1().updateCmsRow(p1.id, {
        draftData: {
          "": {
            name: "Thom Yorke",
            age: 30,
          },
        },
      });

      // But draft updates don't show up
      await expectCmsRows(db1(), people.id, queryAge30, [p2], false);

      // Unless you specify the "useDraft" flag
      await expectCmsRows(db1(), people.id, queryAge30, [p1, p2], false, {
        useDraft: true,
      });

      // But once you publish, it shows up without useDraft
      await db1().publishCmsRow(p1.id);

      await expectCmsRows(db1(), people.id, queryAge30, [p1, p2], false);

      // It also shows up WITH useDraft
      await expectCmsRows(db1(), people.id, queryAge30, [p1, p2], false, {
        useDraft: true,
      });

      // Neither p1 nor p2 right now has draft data
      expect((await db1().getCmsRowById(p1.id)).draftData).toBeNull();
      expect((await db1().getCmsRowById(p2.id)).draftData).toBeNull();
    }));

  it("can archive tables", () =>
    withDb(async (sudo, [user1], [db1]) => {
      const { workspace } = await getTeamAndWorkspace(db1());
      const database = await db1().createCmsDatabase({
        name: "my db",
        workspaceId: workspace.id,
      });

      // Create table, which will be archived later
      const table1 = await db1().createCmsTable({
        databaseId: database.id,
        identifier: "products",
        name: "Products",
        schema: {
          fields: [
            {
              identifier: "name",
              name: "Name",
              type: CmsMetaType.TEXT,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
          ],
        },
      });
      await expect(
        db1().getCmsTableByIdentifier(database.id, "products"),
      ).resolves.toMatchObject({
        id: table1.id,
      });

      // Create new table with same identifier
      const table2 = await db1().createCmsTable({
        databaseId: database.id,
        identifier: "products",
        name: "Products V2",
        schema: {
          fields: [
            {
              identifier: "name",
              name: "Name",
              type: CmsMetaType.TEXT,
              helperText: "",
              required: false,
              hidden: false,
              localized: false,
              unique: false,
              defaultValueByLocale: {},
            },
          ],
        },
      });

      // getCmsTableByIdentifier only returns the oldest table if multiple
      // tables have the same identifier
      await expect(
        db1().getCmsTableByIdentifier(database.id, "products"),
      ).resolves.toMatchObject({
        id: table1.id,
      });

      // Archive the table, now getCmsTableByIdentifier returns the new table
      await db1().updateCmsTable(table1.id, { isArchived: true });
      await expect(
        db1().getCmsTableByIdentifier(database.id, "products"),
      ).resolves.toMatchObject({
        id: table2.id,
      });

      // Verify the archived table is not returned in list operation
      const tablesWithoutArchived = await db1().listCmsTables(database.id);
      expect(tablesWithoutArchived.length).toEqual(1);
      expect(tablesWithoutArchived[0].id).toEqual(table2.id);

      // Verify the archived table is returned with includeArchived
      const tablesWithArchived = await db1().listCmsTables(database.id, true);
      expect(tablesWithArchived.length).toEqual(2);
      expect(new Set(tablesWithArchived.map((t) => t.id))).toEqual(
        new Set([table1.id, table2.id]),
      );
    }));
});

describe("DbMgr", () => {
  it("when creating user, should create a team and workspace", () =>
    withDb(async (sudo, [user1], [db1]) => {
      const allTeams = await sudo.listAllTeams();
      expect(allTeams.length).toBe(6);
      const teams = (await db1().getAffiliatedTeams()).filter(
        (it) => !it.personalTeamOwnerId,
      );
      expect(teams.length).toBe(1);
      const workspaces = await db1().getWorkspacesByTeams(
        teams.map((t) => t.id),
      );
      expect(workspaces.length).toBe(1);
    }));

  it("can soft-delete and restore a user", () =>
    withDb(async (sudo, [user1]) => {
      await sudo.deleteUser(user1, true);
      expect(await sudo.tryGetUserByEmail(user1.email)).toBeUndefined();

      await sudo.restoreUser(user1.id);
      const restored = await sudo.getUserById(user1.id);
      expect(restored.deletedAt).toBeNull();
      expect(restored.deletedById).toBeNull();
      expect(await sudo.comparePassword(user1.id, "!53kr3tz!")).toBe(true);
    }));

  it("refuses to restore a permanently deleted user", () =>
    withDb(async (sudo, [user1]) => {
      await sudo.deleteUser(user1, false);
      await sudo.permanentlyDeleteUser(user1.id);

      await expect(sudo.restoreUser(user1.id)).rejects.toThrow(
        "Cannot restore a permanently deleted user",
      );
      expect(await sudo.tryGetUserById(user1.id)).toBeFalsy();
    }));

  it("can get indirectly associated users for a team", () =>
    withDb(async (sudo, [user1, user2, user3], [db1], project) => {
      async function expectEffectiveTeam(users: User[]) {
        const effectiveUserIds = (
          await db1().getEffectiveUsersForTeam(team.id, false)
        )
          .map((u) => u.userId)
          .filter(isTruthy);
        const effectiveUsers = await db1().getUsersById(effectiveUserIds);
        expect(L.sortBy(effectiveUsers.map((u) => u.email))).toEqual(
          L.sortBy(users.map((u) => u.email)),
        );
      }

      const { team, workspace } = await getTeamAndWorkspace(db1());

      // Owners should count
      await expectEffectiveTeam([user1]);

      // Invite user2 to workspace
      await db1().grantWorkspacePermissionByEmail(
        workspace.id,
        user2.email,
        "editor",
      );
      await expectEffectiveTeam([user1, user2]);

      // Invite user3 to project
      await db1().grantProjectPermissionByEmail(
        project.id,
        user3.email,
        "editor",
      );
      await expectEffectiveTeam([user1, user2, user3]);

      // Should dedupe
      await db1().grantProjectPermissionByEmail(
        project.id,
        user2.email,
        "editor",
      );
      await expectEffectiveTeam([user1, user2, user3]);
      await db1().grantTeamPermissionByEmail(team.id, user2.email, "editor");
      await expectEffectiveTeam([user1, user2, user3]);

      // Revocations drop the count
      await db1().revokeProjectPermissionsByEmails(project.id, [
        user2.email,
        user3.email,
      ]);
      await expectEffectiveTeam([user1, user2]);

      // Direct team members should count!
      await db1().grantTeamPermissionByEmail(team.id, user3.email, "commenter");
      await expectEffectiveTeam([user1, user2, user3]);

      // Can revoke on teams and workspaces as well
      await db1().revokeTeamPermissionsByEmails(team.id, [
        user2.email,
        user3.email,
      ]);
      await db1().revokeWorkspacePermissionsByEmails(workspace.id, [
        user2.email,
      ]);
      await expectEffectiveTeam([user1]);
    }));

  it("cascades permissions from team to workspace to project", () =>
    withDb(async (sudo, [user1, user2, user3], [db1, db2], project) => {
      async function expectPerms(
        accessLevelPromise: Promise<AccessLevel>,
        expectedAccessLevel: string,
      ) {
        const actualAccessLevel = await accessLevelPromise;
        expect(actualAccessLevel).toBe(expectedAccessLevel);
      }

      const { team, workspace } = await getTeamAndWorkspace(db1());

      await db1().grantProjectPermissionByEmail(
        project.id,
        user2.email,
        "commenter",
      );
      await expectPerms(
        db2().getActorAccessLevelToProject(project.id),
        "commenter",
      );

      await db1().grantWorkspacePermissionByEmail(
        workspace.id,
        user2.email,
        "editor",
      );
      await expectPerms(
        db2().getActorAccessLevelToProject(project.id),
        "editor",
      );
      await expectPerms(
        db2().getActorAccessLevelToWorkspace(workspace.id),
        "editor",
      );

      await db1().grantTeamPermissionByEmail(team.id, user2.email, "commenter");
      await expectPerms(
        db2().getActorAccessLevelToProject(project.id),
        "editor",
      );
      await expectPerms(
        db2().getActorAccessLevelToWorkspace(workspace.id),
        "editor",
      );
    }));

  it("cascades permissions from team to sub teams", () =>
    withDb(async (sudo, [user1, user2], [db1]) => {
      const teams = await db1().getAffiliatedTeams();
      const rootTeam = ensure(
        teams.find((t) => (t.id as string) !== (user1.id as string)),
        "",
      );
      const subTeam = await sudo.sudoUpdateTeam({
        id: (await db1().createTeam("Sub Team")).id,
        parentTeamId: rootTeam.id,
      });

      expect(await sudo.getTeamAccessLevelByUser(subTeam.id, user2.id)).toBe(
        "blocked",
      );
      expect(await sudo.getTeamAccessLevelByUser(rootTeam.id, user2.id)).toBe(
        "blocked",
      );

      await db1().grantTeamPermissionByEmail(
        rootTeam.id,
        user2.email,
        "editor",
      );

      expect(await sudo.getTeamAccessLevelByUser(subTeam.id, user2.id)).toBe(
        "editor",
      );
      expect(await sudo.getTeamAccessLevelByUser(rootTeam.id, user2.id)).toBe(
        "editor",
      );
    }));

  // TODO This should probably change to be based on the specific invite so as not to be tied to the email. Esp. without email verification. But this is the current behavior.
  it.skip("when creating user, should claim pending invites by email", () =>
    withDb(async (sudo, [user1], [db1]) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());
    }));

  it("when deleting/restoring team or workspace, should delete/restore sub-resources", () =>
    withDb(async (sudo, [user1], [db1], project) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());
      // project2 is always deleted.
      const { project: project2 } = await db1().createProject({
        name: "My Project 2",
        workspaceId: workspace.id,
      });
      await db1().deleteProject(project2.id, SkipSafeDelete);
      await expect(db1().getProjectById(project2.id)).toReject();

      await db1().deleteTeam(team.id);
      await expect(db1().getTeamById(team.id)).toReject();
      await expect(db1().getWorkspaceById(workspace.id)).toReject();
      await expect(db1().getProjectById(project.id)).toReject();
      expect(await db1().listProjectsForSelf()).toMatchObject([]);
      await db1().restoreTeam(team.id);
      await db1().getTeamById(team.id);
      await db1().getWorkspaceById(workspace.id);
      await db1().getProjectById(project.id);
      await expect(db1().getProjectById(project2.id)).toReject();
      expect(await db1().listProjectsForSelf()).toMatchObject([
        { id: project.id },
      ]);

      await db1().deleteWorkspace(workspace.id);
      await expect(db1().getWorkspaceById(workspace.id)).toReject();
      await expect(db1().getProjectById(project.id)).toReject();
      expect(await db1().listProjectsForSelf()).toMatchObject([]);
      await db1().restoreWorkspace(workspace.id);
      await db1().getWorkspaceById(workspace.id);
      await db1().getProjectById(project.id);
      await expect(db1().getProjectById(project2.id)).toReject();
      expect(await db1().listProjectsForSelf()).toMatchObject([
        { id: project.id },
      ]);
    }));

  it("supports deleting/restoring workspace-less projects as normal", () =>
    withDb(async (sudo, [user1], [db1], project) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());
      // project2 is always deleted.
      const { project: project2 } = await db1().createProject({
        name: "My Project 2",
      });
      await db1().getProjectById(project2.id);
      await db1().deleteProject(project2.id, SkipSafeDelete);
      await expect(db1().getProjectById(project2.id)).toReject();
      await db1().restoreProject(project2.id);
      await db1().getProjectById(project2.id);
    }));

  it("ensures only owner can delete a team/workspace/project", () =>
    withDb(async (sudo, [user1, user2], [db1, db2], project) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());
      await db1().grantTeamPermissionByEmail(team.id, user2.email, "editor");
      await expect(db2().deleteProject(project.id, SkipSafeDelete)).toReject();
      await expect(db2().deleteWorkspace(workspace.id)).toReject();
      await expect(db2().deleteTeam(team.id)).toReject();
    }));

  describe("users can grant/revoke up to own access level", () => {
    it("commenters can grant only other commenters and never revoke", () =>
      withDb(async (sudo, [user1, user2, user3], [db1, db2, db3], project) => {
        const { team, workspace } = await getTeamAndWorkspace(db1());

        await db1().grantTeamPermissionByEmail(
          team.id,
          user2.email,
          "commenter",
        );

        // Cannot grant permissions higher than yourself.
        await expect(
          db2().grantProjectPermissionByEmail(
            project.id,
            user3.email,
            "editor",
          ),
        ).toReject();
        await expect(
          db2().grantWorkspacePermissionByEmail(
            workspace.id,
            user3.email,
            "editor",
          ),
        ).toReject();
        await expect(
          db2().grantTeamPermissionByEmail(team.id, user3.email, "editor"),
        ).toReject();

        // Commenters can grant other commenters.
        await db1().grantTeamPermissionByEmail(
          team.id,
          user2.email,
          "commenter",
        );
        await db2().grantProjectPermissionByEmail(
          project.id,
          user3.email,
          "commenter",
        );
        await db2().grantWorkspacePermissionByEmail(
          workspace.id,
          user3.email,
          "commenter",
        );
        await db2().grantTeamPermissionByEmail(
          team.id,
          user3.email,
          "commenter",
        );

        // Commenters cannot revoke, even other commenters XXX
        await expect(
          db2().revokeProjectPermissionsByEmails(project.id, [user3.email]),
        ).toReject();
      }));

    it("designer cannot modify a user who already has higher access", () =>
      withDb(async (sudo, [user1, user2, user3], [db1, db2, db3], project) => {
        const { team, workspace } = await getTeamAndWorkspace(db1());

        // Set user2 as designer of team
        await db1().grantTeamPermissionByEmail(
          team.id,
          user2.email,
          "designer",
        );
        // Set user3 as editor of team, workspace, project
        await db1().grantTeamPermissionByEmail(team.id, user3.email, "editor");
        await db1().grantWorkspacePermissionByEmail(
          workspace.id,
          user3.email,
          "editor",
        );
        await db1().grantProjectPermissionByEmail(
          project.id,
          user3.email,
          "editor",
        );

        // Designer cannot demote or re-grant an editor (who already has direct permission)
        await expect(
          db2().grantProjectPermissionByEmail(
            project.id,
            user3.email,
            "designer",
          ),
        ).toReject();
        await expect(
          db2().grantWorkspacePermissionByEmail(
            workspace.id,
            user3.email,
            "designer",
          ),
        ).toReject();
        await expect(
          db2().grantTeamPermissionByEmail(team.id, user3.email, "designer"),
        ).toReject();

        // Designer cannot revoke an editor (designer lacks editor-level access needed for revoke)
        await expect(
          db2().revokeProjectPermissionsByEmails(project.id, [user3.email]),
        ).toReject();
        await expect(
          db2().revokeWorkspacePermissionsByEmails(workspace.id, [user3.email]),
        ).toReject();
        await expect(
          db2().revokeTeamPermissionsByEmails(team.id, [user3.email]),
        ).toReject();
      }));

    it("editors can grant and revoke, but not on owners", () =>
      withDb(async (sudo, [user1, user2, user3], [db1, db2, db3], project) => {
        const { team, workspace } = await getTeamAndWorkspace(db1());

        await db1().updateProject({ id: project.id, inviteOnly: true });
        await db1().grantTeamPermissionByEmail(team.id, user2.email, "editor");

        // Editors can grant other editors.
        await db1().grantTeamPermissionByEmail(team.id, user2.email, "editor");
        await db2().grantProjectPermissionByEmail(
          project.id,
          user3.email,
          "editor",
        );
        await db2().grantWorkspacePermissionByEmail(
          workspace.id,
          user3.email,
          "editor",
        );
        await db2().grantTeamPermissionByEmail(team.id, user3.email, "editor");

        // Editors can promote
        await db1().grantProjectPermissionByEmail(
          project.id,
          user3.email,
          "commenter",
        );
        await db2().grantProjectPermissionByEmail(
          project.id,
          user3.email,
          "editor",
        );

        // Editors can demote
        await db2().grantProjectPermissionByEmail(
          project.id,
          user3.email,
          "commenter",
        );

        // Editors can't demote owners
        await expect(
          db2().grantProjectPermissionByEmail(
            project.id,
            user1.email,
            "editor",
          ),
        ).toReject();
        await expect(
          db2().grantProjectPermissionByEmail(
            project.id,
            user1.email,
            "commenter",
          ),
        ).toReject();

        // Editors can revoke
        await db2().revokeProjectPermissionsByEmails(project.id, [user3.email]);
        await db2().revokeWorkspacePermissionsByEmails(workspace.id, [
          user3.email,
        ]);
        await db2().revokeTeamPermissionsByEmails(team.id, [user3.email]);
        await expect(db3().getProjectById(project.id)).toReject();

        // Editors can't revoke owner
        await expect(
          db2().revokeProjectPermissionsByEmails(project.id, [user1.email]),
        ).toReject();

        await expect(
          db2().revokeWorkspacePermissionsByEmails(workspace.id, [user1.email]),
        ).toReject();

        await expect(
          db2().revokeTeamPermissionsByEmails(team.id, [user1.email]),
        ).toReject();
      }));

    it("owners can demote other project and workspace owners, but cannot leave a resource owner-less", () =>
      withDb(async (sudo, [user1, user2, user3], [db1, db2, db3], project) => {
        const { team, workspace } = await getTeamAndWorkspace(db1());

        // Owner can demote another owner
        await db1().grantProjectPermissionByEmail(
          project.id,
          user2.email,
          "editor",
        );
        await db1().grantWorkspacePermissionByEmail(
          workspace.id,
          user2.email,
          "editor",
        );

        // Owner cannot demote themselves if they are the last owner
        await expect(
          db1().grantTeamPermissionByEmail(team.id, user1.email, "editor"),
        ).toReject();
      }));

    it("cannot make owner the default team access level", () =>
      withDb(async (_sudo, _users, [db1]) => {
        const { team } = await getTeamAndWorkspace(db1());
        await expect(
          db1().updateTeam({ id: team.id, defaultAccessLevel: "owner" }),
        ).rejects.toThrow("Ownership can only be granted by transfer");
      }));

    it("owner can transfer paid team ownership in one operation", () =>
      withDb(async (sudo, [user1, user2], [db1, db2], project, em) => {
        const { team } = await getTeamAndWorkspace(db1());
        const { teamFt } = await seedTestFeatureTiers(em);
        const subscriptionId = "sub_team_transfer" as StripeSubscriptionId;
        await sudo.sudoUpdateTeam({
          id: team.id,
          featureTierId: teamFt.id,
          stripeSubscriptionId: subscriptionId,
        });

        // Cannot self-demote when last owner
        await expect(
          db1().grantTeamPermissionByEmail(team.id, user1.email, "editor"),
        ).toReject();

        await db1().grantTeamPermissionByEmail(team.id, user2.email, "owner");

        expect((await sudo.getTeamById(team.id)).createdById).toBe(user2.id);
        const teamPerms = await sudo.getPermissionsForTeams([team.id]);
        expect(
          teamPerms.filter((perm) => perm.accessLevel === "owner"),
        ).toMatchObject([{ userId: user2.id }]);
        expect(
          teamPerms.find((perm) => perm.userId === user1.id)?.accessLevel,
        ).toBe("editor");

        // user2 is now the sole owner and cannot self-demote
        await expect(
          db2().grantTeamPermissionByEmail(team.id, user2.email, "editor"),
        ).toReject();
      }));

    it("owner can transfer project ownership via 2-phase promote then self-demote", () =>
      withDb(async (sudo, [user1, user2], [db1, db2], project) => {
        // Cannot self-demote when last owner
        await expect(
          db1().grantProjectPermissionByEmail(
            project.id,
            user1.email,
            "editor",
          ),
        ).toReject();

        // Phase 1: promote user2 to owner
        await db1().grantProjectPermissionByEmail(
          project.id,
          user2.email,
          "owner",
        );

        // Phase 2: self-demote is now safe since user2 is also an owner
        await db1().grantProjectPermissionByEmail(
          project.id,
          user1.email,
          "editor",
        );

        // user2 is now the sole owner and cannot self-demote
        await expect(
          db2().grantProjectPermissionByEmail(
            project.id,
            user2.email,
            "editor",
          ),
        ).toReject();
      }));
  });

  it("ensures user can access inviteOnly=false projects without a explicit permission nor workspace/team permission", () =>
    withDb(async (sudo, [user1, user2], [db1, db2, db3], project) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());

      await expect(db2().getTeamById(team.id)).toReject();
      await expect(db2().getWorkspaceById(workspace.id)).toReject();

      await sudo.updateProject({ id: project.id, inviteOnly: false });

      await expect(db2().getLatestProjectRev(project.id)).not.toReject();
      const perms = await db2().getPermissionsForProject(project.id);
      expect(perms.find((perm) => perm.userId === user2.id)).toBeUndefined();
    }));

  it("enforces permissions", () =>
    withDb(async (sudo, [user1, user2, user3], [db1, db2, db3], project) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());
      const pid = project.id;

      // Close membership on the project
      await db1().updateProject({
        id: pid,
        inviteOnly: true,
      });
      await expect(db2().getProjectById(pid)).toReject();

      // Now grant some permissions
      await db1().grantProjectPermissionByEmail(pid, user2.email, "commenter");
      await db1().grantProjectPermissionByEmail(pid, user3.email, "editor");

      // Commenters can read but not write
      await db2().getProjectById(pid);
      await expect(db2().updateProject({ id: pid, name: "" })).toReject();

      // Editors can write, including changing link sharing open/closed membership
      await db3().updateProject({
        id: pid,
        name: project.name + "!",
        inviteOnly: false,
      });

      // Verify that cascading affects enforced permissions.
      await db1().grantTeamPermissionByEmail(team.id, user2.email, "editor");
      await db2().updateProject({ id: pid, name: project.name + "!!" });
    }));

  it("resources should have owner as one of the permissions", () =>
    withDb(async (sudo, [user1], [db1]) => {
      const { team, workspace } = await getTeamAndWorkspace(db1());
      const teamPerms = await db1().getPermissionsForTeams([team.id]);
      const workspacePerms = await db1().getPermissionsForWorkspaces(
        [workspace.id],
        true,
      );
      const expected = [{ userId: user1.id, accessLevel: "owner" }];
      expect(teamPerms).toMatchObject(expected);
      expect(workspacePerms).toMatchObject(expected);
    }));

  it("distinguishes invalid project credentials from insufficient access", () =>
    withDb(async (_sudo, [owner, other], [ownerDb], project, em) => {
      const token = ensure(
        project.projectApiToken,
        "Expected public project token",
      );
      const makeDb = (projectApiToken: string) =>
        new DbMgr(em, ANON_USER, {
          projectIdsAndTokens: [{ projectId: project.id, projectApiToken }],
        });
      await expect(
        new DbMgr(em, ANON_USER).checkProjectPerms(
          project.id,
          "viewer",
          "read",
        ),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      await expect(
        makeDb("incorrect").checkProjectPerms(project.id, "viewer", "read"),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      await expect(
        makeDb(token).checkProjectPerms(project.id, "viewer", "read"),
      ).resolves.toBeUndefined();
      await expect(
        makeDb(token).checkProjectPerms(project.id, "editor", "edit"),
      ).rejects.toBeInstanceOf(ForbiddenError);

      // A bad project token must not override a valid user or team identity.
      const options = {
        projectIdsAndTokens: [
          { projectId: project.id, projectApiToken: "incorrect" },
        ],
      };
      await expect(
        new DbMgr(em, normalActor(owner.id), options).checkProjectPerms(
          project.id,
          "editor",
          "edit",
        ),
      ).resolves.toBeUndefined();
      await expect(
        new DbMgr(em, normalActor(other.id), options).checkProjectPerms(
          project.id,
          "editor",
          "edit",
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
      const { team } = await getTeamAndWorkspace(ownerDb());
      await expect(
        new DbMgr(em, teamActor(team.id), options).checkProjectPerms(
          project.id,
          "editor",
          "edit",
        ),
      ).resolves.toBeUndefined();

      // Public access remains available without credentials.
      await ownerDb().updateProject({ id: project.id, readableByPublic: true });
      await expect(
        makeDb("incorrect").checkProjectPerms(project.id, "viewer", "read"),
      ).resolves.toBeUndefined();

      await em.update(Project, project.id, { createdById: null });
      await expect(
        new DbMgr(em, ANON_USER).checkProjectPerms(
          project.id,
          "editor",
          "edit",
        ),
      ).resolves.toBeUndefined();
    }));

  it("API tokens work", () =>
    withDb(async (sudo, [user1, user2], [db1, db2, db3], project, entMgr) => {
      const dbNo0 = new DbMgr(entMgr, ANON_USER, { projectIdsAndTokens: [] });
      await expect(dbNo0.getProjectById(project.id)).toReject();
      const dbNo1 = new DbMgr(entMgr, ANON_USER, {
        projectIdsAndTokens: [
          {
            projectId: "A",
            projectApiToken: "B",
          },
        ],
      });
      await expect(dbNo1.getProjectById(project.id)).toReject();
      const dbYes = new DbMgr(entMgr, ANON_USER, {
        projectIdsAndTokens: [
          {
            projectId: project.id,
            projectApiToken: ensure(project.projectApiToken, ""),
          },
        ],
      });
      expect((await dbYes.getProjectById(project.id)).id).toBe(project.id);
    }));

  // TODO implement this (currently not the case) - important for e.g. PlasmicLoader
  it.skip("API token for just root project is sufficient to access dependencies", () =>
    withDb(async (sudo, [user1, user2], [db1, db2, db3], project, entMgr) => {
      // TODO need to be able to create a project that has dependencies
    }));

  it("Can get team associated with project", () =>
    withDb(async (sudo, [user1], [db1], project) => {
      const { team } = await getTeamAndWorkspace(db1());
      const team2 = await db1().getTeamByProjectId(project.id);
      expect(team2!.id).toEqual(team.id);
    }));

  it("can update UI config if team is on enterprise tier", () =>
    withDb(async (sudo, [user1], [db1], _project, em) => {
      await seedTestDb(em);
      const { team } = await getTeamAndWorkspace(db1());

      // cannot update UI config on free tier
      await expect(
        db1().updateTeam({
          id: team.id,
          uiConfig: {
            hideDefaultPageTemplates: true,
          },
        }),
      ).toReject();

      // cannot update UI config on team/scale tier
      const teamFt = await em.getRepository(FeatureTier).findOne({
        where: {
          name: "Team",
          deletedAt: null,
        },
      });
      await em.getRepository(Team).update(team.id, {
        featureTierId: teamFt!.id,
      });
      await expect(
        db1().updateTeam({
          id: team.id,
          uiConfig: {
            hideDefaultPageTemplates: true,
          },
        }),
      ).toReject();

      // can update UI config on enterprise tier
      const enterpriseFt = await em.getRepository(FeatureTier).findOne({
        where: {
          name: "Enterprise",
          deletedAt: null,
        },
      });
      await em.getRepository(Team).update(team.id, {
        featureTierId: enterpriseFt!.id,
      });
      const updatedTeam = await db1().updateTeam({
        id: team.id,
        uiConfig: {
          hideDefaultPageTemplates: true,
        },
      });
      expect(updatedTeam.uiConfig?.hideDefaultPageTemplates).toBe(true);
    }));

  it("can update UI config if parent team is on enterprise tier", () =>
    withDb(async (sudo, [user1], [db1], _project, em) => {
      await seedTestDb(em);
      const { team } = await getTeamAndWorkspace(db1());

      // cannot update UI config on free tier
      await expect(
        db1().updateTeam({
          id: team.id,
          uiConfig: {
            hideDefaultPageTemplates: true,
          },
        }),
      ).toReject();

      // can update UI config if parent team is on enterprise tier
      const enterpriseTeam = await em.getRepository(Team).findOne({
        where: {
          name: "Test Enterprise Org",
        },
      });
      await em.getRepository(Team).update(team.id, {
        parentTeamId: enterpriseTeam!.id,
      });
      const updatedTeam = await db1().updateTeam({
        id: team.id,
        uiConfig: {
          hideDefaultPageTemplates: true,
        },
      });
      expect(updatedTeam.uiConfig?.hideDefaultPageTemplates).toBe(true);
    }));
});

describe("DbMgr copilot daily request limit", () => {
  it("allows the limit's number of requests per user in any 24 hours", () =>
    withDb(async (_sudo, [user1], [db1, db2], _project, em) => {
      for (let i = 0; i < 3; i++) {
        await db1().useCopilotAndCheckRateLimit(3);
      }
      await expect(db1().useCopilotAndCheckRateLimit(3)).rejects.toBeInstanceOf(
        CopilotRateLimitExceededError,
      );

      // Another user's requests don't count toward this user's limit.
      await db2().useCopilotAndCheckRateLimit(3);

      // A request stops counting 24 hours after it was made.
      const dayAndAMinuteAgo = new Date(Date.now() - (24 * 60 + 1) * 60_000);
      const [oldest] = await em.find(CopilotUsage, {
        where: { createdById: user1.id },
        order: { createdAt: "ASC" },
        take: 1,
      });
      await em.update(CopilotUsage, oldest.id, {
        createdAt: dayAndAMinuteAgo,
      });
      await db1().useCopilotAndCheckRateLimit(3);
      await expect(db1().useCopilotAndCheckRateLimit(3)).rejects.toBeInstanceOf(
        CopilotRateLimitExceededError,
      );
    }));
});

describe("DbMgr.user", () => {
  it("respects direct, team and parent team permissions and revocations", () =>
    withDb(async (sudo, [_owner, member], [ownerMgr, memberMgr], project) => {
      const { team, workspace } = await getTeamAndWorkspace(ownerMgr());
      const extraWorkspace = await ownerMgr().createWorkspace({
        name: "Second workspace",
        description: "",
        teamId: team.id,
      });
      const childTeam = await ownerMgr().createTeam("Child team");
      await sudo.sudoUpdateTeam({
        id: childTeam.id,
        parentTeamId: team.id,
      });
      const childWorkspace = await ownerMgr().createWorkspace({
        name: "Child workspace",
        description: "",
        teamId: childTeam.id,
      });

      await ownerMgr().grantProjectPermissionByEmail(
        project.id,
        member.email,
        "viewer",
      );
      expect(
        (await memberMgr().listProjectsForSelf()).map((p) => p.id),
      ).toContain(project.id);
      await ownerMgr().revokeProjectPermissionsByEmails(project.id, [
        member.email,
      ]);
      expect(
        (await memberMgr().listProjectsForSelf()).map((p) => p.id),
      ).not.toContain(project.id);

      await ownerMgr().grantWorkspacePermissionByEmail(
        workspace.id,
        member.email,
        "editor",
      );
      expect(
        (await memberMgr().getAffiliatedWorkspaces()).map((w) => w.id),
      ).toContain(workspace.id);

      await ownerMgr().grantTeamPermissionByEmail(
        team.id,
        member.email,
        "editor",
      );
      const affiliated = await memberMgr().getAffiliatedWorkspaces();
      expect(
        (await memberMgr().listProjectsForSelf()).map((p) => p.id),
      ).toContain(project.id);
      expect(affiliated.map((w) => w.id)).toEqual(
        expect.arrayContaining([
          workspace.id,
          extraWorkspace.id,
          childWorkspace.id,
        ]),
      );
      expect(
        (await memberMgr().getAffiliatedWorkspaces(team.id)).map((w) => w.id),
      ).toEqual(expect.arrayContaining([workspace.id, extraWorkspace.id]));
      expect(
        (await memberMgr().getAffiliatedWorkspaces(childTeam.id)).map(
          (w) => w.id,
        ),
      ).toEqual([childWorkspace.id]);
      const teams = await memberMgr().getAffiliatedTeams();
      expect(teams.map((t) => t.id)).toEqual(
        expect.arrayContaining([team.id, childTeam.id]),
      );

      await ownerMgr().revokeTeamPermissionsByEmails(team.id, [member.email]);
      expect(await memberMgr().getAffiliatedWorkspaces(childTeam.id)).toEqual(
        [],
      );
      expect(
        (await memberMgr().getAffiliatedWorkspaces(team.id)).map((w) => w.id),
      ).toEqual([workspace.id]);
      expect(
        (await memberMgr().getAffiliatedTeams()).map((t) => t.id),
      ).not.toContain(childTeam.id);
      expect(
        (await memberMgr().listProjectsForSelf()).map((p) => p.id),
      ).toContain(project.id);
      await ownerMgr().revokeWorkspacePermissionsByEmails(workspace.id, [
        member.email,
      ]);
      expect(await memberMgr().getAffiliatedWorkspaces(team.id)).toEqual([]);
      expect(
        (await memberMgr().listProjectsForSelf()).map((p) => p.id),
      ).not.toContain(project.id);
    }));

  it("creates user with 2 teams/workspaces if needsTeamCreationPrompt: false", async () => {
    await withDb(async (sudo, _users, _dbs, _project, em) => {
      const user = await sudo.createUser({
        email: "user@domain.com",
        password: "!53kr3tz!",
        firstName: "Firstname",
        lastName: "Lastname",
        needsTeamCreationPrompt: false,
      });

      // matches getUserById
      const userDbMgr = new DbMgr(em, normalActor(user.id));
      const getUser = await userDbMgr.getUserById(user.id);
      expect(getUser).toEqual(L.omit(user, "freeTrialStartedAt"));

      // creates 2 teams: personal team and organization
      const teams = await userDbMgr.getAffiliatedTeams();
      expect(teams).toHaveLength(2);
      const personalTeam = teams.find(
        (t) => t.personalTeamOwnerId === user.id,
      )!;
      expect(personalTeam.name).toEqual("Personal team");
      const orgTeam = teams.find((t) => t.personalTeamOwnerId === null)!;
      expect(orgTeam.name).toEqual("Firstname's First Organization");

      // team permissions should match
      const teamPermissions = await userDbMgr.getAffiliatedTeamPermissions();
      expect(teamPermissions).toHaveLength(2);
      expect(teamPermissions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            userId: user.id,
            teamId: personalTeam.id,
            accessLevel: "owner",
          }),
          expect.objectContaining({
            userId: user.id,
            teamId: orgTeam.id,
            accessLevel: "owner",
          }),
        ]),
      );

      // check workspaces
      const workspaces = await userDbMgr.getAffiliatedWorkspaces();
      expect(workspaces).toHaveLength(2);
      expect(workspaces).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: "My playground",
            teamId: personalTeam.id,
          }),
          expect.objectContaining({
            name: "Firstname's First Workspace",
            teamId: orgTeam.id,
          }),
        ]),
      );
    });
  });

  it("rejects personal API token calls from anonymous users", () =>
    withDb(async (_sudo, _users, _userDbs, _project, entMgr) => {
      const anonMgr = new DbMgr(entMgr, ANON_USER);
      await expect(anonMgr.listPersonalApiTokens()).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
      await expect(anonMgr.createPersonalApiToken()).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
    }));
});

describe("DbMgr organization entitlements", () => {
  it("limits users to one unpaid organization", () =>
    withDb(async (sudo, _users, _dbs, _project, em) => {
      const { teamFt } = await seedTestFeatureTiers(em);
      const limitedUser = await sudo.createUser({
        email: "limited-orgs@example.com",
        needsTeamCreationPrompt: true,
      });
      const limitedMgr = new DbMgr(em, normalActor(limitedUser.id));
      const firstTeam = await limitedMgr.createTeam("First org");
      const checkCanCreateTeam = () => limitedMgr.checkCanCreateTeam();

      await expect(checkCanCreateTeam()).rejects.toThrow(
        "You can only have one unpaid organization",
      );

      await limitedMgr.startFreeTrial({
        teamId: firstTeam.id,
        featureTierName: "Team",
      });
      await expect(checkCanCreateTeam()).rejects.toThrow(
        "You can only have one unpaid organization",
      );

      await sudo.sudoUpdateTeam({
        id: firstTeam.id,
        featureTierId: teamFt.id,
        stripeSubscriptionId: "sub_paid" as StripeSubscriptionId,
      });
      await expect(checkCanCreateTeam()).resolves.toBeUndefined();
    }));

  it("blocks canceling a subscription next to an unpaid organization", () =>
    withDb(async (sudo, _users, _dbs, _project, em) => {
      const { teamFt } = await seedTestFeatureTiers(em);
      const user = await sudo.createUser({
        email: "cancel-orgs@example.com",
        needsTeamCreationPrompt: true,
      });
      const mgr = new DbMgr(em, normalActor(user.id));
      const paidTeam = await mgr.createTeam("Paid org");
      await sudo.sudoUpdateTeam({
        id: paidTeam.id,
        featureTierId: teamFt.id,
        stripeSubscriptionId: "sub_paid" as StripeSubscriptionId,
      });
      const freeTeam = await mgr.createTeam("Free org");

      await expect(mgr.checkCanCancelSubscription(paidTeam.id)).rejects.toThrow(
        "You can only have one unpaid organization",
      );
      await expect(
        mgr.checkCanCancelSubscription(freeTeam.id),
      ).resolves.toBeUndefined();

      await mgr.deleteTeam(freeTeam.id);
      await expect(
        mgr.checkCanCancelSubscription(paidTeam.id),
      ).resolves.toBeUndefined();
    }));

  it("treats provisioned tiers and children of paid organizations as paid", () =>
    withDb(async (sudo, _users, _dbs, _project, em) => {
      const { enterpriseFt } = await seedTestFeatureTiers(em);
      const user = await sudo.createUser({
        email: "provisioned-orgs@example.com",
        needsTeamCreationPrompt: true,
      });
      const mgr = new DbMgr(em, normalActor(user.id));
      const parent = await mgr.createTeam("Enterprise");
      await sudo.sudoUpdateTeam({
        id: parent.id,
        featureTierId: enterpriseFt.id,
      });
      const child = await mgr.createTeam("Enterprise child");
      await sudo.sudoUpdateTeam({ id: child.id, parentTeamId: parent.id });

      await expect(mgr.checkCanCreateTeam()).resolves.toBeUndefined();

      await sudo.sudoUpdateTeam({ id: parent.id, trialStartDate: new Date() });
      await expect(mgr.checkCanCreateTeam()).rejects.toThrow(
        "You can only have one unpaid organization",
      );
    }));

  it("blocks restoring an unpaid organization next to another unpaid organization", () =>
    withDb(async (sudo, _users, _dbs, _project, em) => {
      const { teamFt } = await seedTestFeatureTiers(em);
      const user = await sudo.createUser({
        email: "restore-orgs@example.com",
        needsTeamCreationPrompt: true,
      });
      const mgr = new DbMgr(em, normalActor(user.id));
      const firstTeam = await mgr.createTeam("First org");
      await mgr.deleteTeam(firstTeam.id);
      const secondTeam = await mgr.createTeam("Second org");

      await expect(mgr.restoreTeam(firstTeam.id)).rejects.toThrow(
        "You can only have one unpaid organization",
      );

      await sudo.sudoUpdateTeam({
        id: secondTeam.id,
        featureTierId: teamFt.id,
        stripeSubscriptionId: "sub_paid" as StripeSubscriptionId,
      });
      await expect(mgr.restoreTeam(firstTeam.id)).resolves.toBeUndefined();
    }));

  it("returns a complete feature tier when creating a team with an automatic trial", () =>
    withDb(async (sudo, _users, _dbs, _project, em) => {
      await seedTestFeatureTiers(em);
      const owner = await sudo.createUser({
        email: "automatic-trial@example.com",
        needsTeamCreationPrompt: true,
      });
      await sudo.markEmailAsVerified(owner);
      const req = Object.assign(mock<Request>(), {
        user: owner,
        txMgr: em,
        timingStore: undefined,
        body: { name: "Automatic trial org" },
        cookies: {},
        headers: {},
        devflags: { ...DEVFLAGS, freeTrial: true, freeTrialTierName: "Team" },
        analytics: mock<Request["analytics"]>(),
      });
      const res = mock<Response>();

      await createTeamRoute(req, res);

      const [tier] = await sudo.listCurrentFeatureTiers(["Team"]);
      expect(res.json).toHaveBeenCalledWith({
        team: expect.objectContaining({
          onTrial: true,
          featureTier: expect.objectContaining({
            id: tier.id,
            name: tier.name,
            maxUsers: tier.maxUsers,
            monthlyBasePrice: tier.monthlyBasePrice,
          }),
        }),
      });
    }));

  it("allows one free trial per owner", () =>
    withDb(async (sudo, _users, _dbs, _project, em) => {
      await seedTestFeatureTiers(em);
      const trialUser = await sudo.createUser({
        email: "trial-user@example.com",
        needsTeamCreationPrompt: true,
      });
      const trialMgr = new DbMgr(em, normalActor(trialUser.id));
      const firstTeam = await trialMgr.createTeam("Trial org");

      expect(await trialMgr.canStartFreeTrial(firstTeam.id)).toBe(true);
      await trialMgr.startFreeTrial({
        teamId: firstTeam.id,
        featureTierName: "Team",
      });
      const secondTeam = await trialMgr.createTeam("Second org");

      expect(await trialMgr.canStartFreeTrial(secondTeam.id)).toBe(false);
      await expect(
        trialMgr.startFreeTrial({
          teamId: secondTeam.id,
          featureTierName: "Team",
        }),
      ).rejects.toThrow("Free trials are only available once");
    }));

  it("keys free-trial eligibility to the organization owner", () =>
    withDb(async (sudo, _users, _dbs, _project, em) => {
      await seedTestFeatureTiers(em);
      const owner = await sudo.createUser({
        email: "trial-owner@example.com",
        needsTeamCreationPrompt: true,
      });
      const editor = await sudo.createUser({
        email: "trial-editor@example.com",
        needsTeamCreationPrompt: true,
      });
      const ownerMgr = new DbMgr(em, normalActor(owner.id));
      const editorMgr = new DbMgr(em, normalActor(editor.id));
      const firstTeam = await ownerMgr.createTeam("First org");
      await ownerMgr.startFreeTrial({
        teamId: firstTeam.id,
        featureTierName: "Team",
      });
      const secondTeam = await ownerMgr.createTeam("Second org");
      await ownerMgr.grantTeamPermissionByEmail(
        secondTeam.id,
        editor.email,
        "editor",
      );

      expect(await editorMgr.canStartFreeTrial(secondTeam.id)).toBe(false);
      expect(await editorMgr.getUserById(owner.id)).not.toHaveProperty(
        "freeTrialStartedAt",
      );
      const members = await editorMgr.getTeamMembers(secondTeam.id);
      expect(JSON.stringify(members)).toContain(owner.email);
      expect(JSON.stringify(members)).not.toContain("freeTrialStartedAt");
      const perms = await editorMgr.getPermissionsForTeams([secondTeam.id]);
      expect(JSON.stringify(perms)).not.toContain("freeTrialStartedAt");
      await expect(
        editorMgr.startFreeTrial({
          teamId: secondTeam.id,
          featureTierName: "Team",
        }),
      ).rejects.toThrow("Free trials are only available once");
    }));

  it("allows a superuser to reset a team trial without clearing the owner's claim", () =>
    withDb(async (sudo, _users, _dbs, _project, em) => {
      await seedTestFeatureTiers(em);
      const owner = await sudo.createUser({
        email: "trial-reset@example.com",
        needsTeamCreationPrompt: true,
      });
      const ownerMgr = new DbMgr(em, normalActor(owner.id));
      const team = await ownerMgr.createTeam("Trial org");
      await ownerMgr.startFreeTrial({
        teamId: team.id,
        featureTierName: "Team",
      });
      const getTrialClaim = async () =>
        ensure(
          await em.getRepository(User).findOne({
            select: ["id", "freeTrialStartedAt"],
            where: { id: owner.id },
          }),
          "Trial owner must exist",
        ).freeTrialStartedAt;
      const firstTrialClaim = await getTrialClaim();
      expect(firstTrialClaim).toBeInstanceOf(Date);

      await sudo.sudoUpdateTeam({ id: team.id, trialStartDate: null });
      await expect(
        sudo.startFreeTrial({
          teamId: team.id,
          featureTierName: "Team",
        }),
      ).resolves.toMatchObject({ id: team.id });
      expect(await getTrialClaim()).toEqual(firstTrialClaim);
    }));

  it("blocks unpaid organization transfers without a superuser override", () =>
    withDb(async (sudo, _users, _dbs, _project, em) => {
      const owner = await sudo.createUser({
        email: "unpaid-org-owner@example.com",
        needsTeamCreationPrompt: true,
      });
      const newOwner = await sudo.createUser({
        email: "unpaid-org-new-owner@example.com",
        needsTeamCreationPrompt: true,
      });
      const ownerMgr = new DbMgr(em, normalActor(owner.id));
      const team = await ownerMgr.createTeam("Unpaid org");
      await ownerMgr.grantTeamPermissionByEmail(
        team.id,
        newOwner.email,
        "editor",
      );

      await expect(sudo.changeTeamOwner(team.id, newOwner.id)).rejects.toThrow(
        "Cannot transfer an unpaid organization.",
      );
      await expect(
        ownerMgr.grantTeamPermissionByEmail(team.id, newOwner.email, "owner"),
      ).rejects.toThrow("Cannot transfer an unpaid organization.");
      await expect(
        ownerMgr.changeTeamOwner(team.id, newOwner.id, {
          allowUnpaidTransfer: true,
        }),
      ).rejects.toThrow("Must be Super User");

      await expect(
        sudo.changeTeamOwner(team.id, newOwner.id, {
          allowUnpaidTransfer: true,
        }),
      ).resolves.toBeUndefined();
      expect((await sudo.getTeamById(team.id)).createdById).toBe(newOwner.id);
      const teamPerms = await sudo.getPermissionsForTeams([team.id]);
      expect(
        teamPerms.filter((perm) => perm.accessLevel === "owner"),
      ).toMatchObject([{ userId: newOwner.id }]);

      const newOwnerMgr = new DbMgr(em, normalActor(newOwner.id));
      await expect(newOwnerMgr.checkCanCreateTeam()).rejects.toThrow(
        "You can only have one unpaid organization",
      );
    }));

  it("allows paid organization transfers without an override", () =>
    withDb(async (sudo, _users, _dbs, _project, em) => {
      const owner = await sudo.createUser({
        email: "paid-org-owner@example.com",
        needsTeamCreationPrompt: true,
      });
      const newOwner = await sudo.createUser({
        email: "paid-org-new-owner@example.com",
        needsTeamCreationPrompt: true,
      });
      const ownerMgr = new DbMgr(em, normalActor(owner.id));
      const { teamFt } = await seedTestFeatureTiers(em);
      const team = await ownerMgr.createTeam("Paid org");
      await ownerMgr.grantTeamPermissionByEmail(
        team.id,
        newOwner.email,
        "editor",
      );
      await sudo.sudoUpdateTeam({
        id: team.id,
        featureTierId: teamFt.id,
        stripeSubscriptionId: "sub_paid_transfer" as StripeSubscriptionId,
      });
      await expect(
        sudo.changeTeamOwner(team.id, newOwner.id),
      ).resolves.toBeUndefined();
      expect((await sudo.getTeamById(team.id)).createdById).toBe(newOwner.id);
    }));

  it("downgrades roles the new feature tier doesn't include", () =>
    withDb(async (sudo, _users, dbs, project, em) => {
      const { teamFt, proFt } = await seedTestFeatureTiers(em);
      const { team, workspace } = await getTeamAndWorkspace(dbs[0]());
      await sudo.sudoUpdateTeam({ id: team.id, featureTierId: teamFt.id });
      await sudo.grantTeamPermissionByEmail(
        team.id,
        "d@downgrade.test",
        "designer",
      );
      await sudo.grantWorkspacePermissionByEmail(
        workspace.id,
        "c@downgrade.test",
        "content",
      );
      await sudo.grantProjectPermissionByEmail(
        project.id,
        "e@downgrade.test",
        "editor",
      );
      const levels = async () =>
        L.sortBy(
          (await em.find(Permission))
            .filter((p) => p.email?.endsWith("@downgrade.test"))
            .map((p) => p.accessLevel),
        );
      expect(await levels()).toEqual(["content", "designer", "editor"]);
      await sudo.sudoUpdateTeam({ id: team.id, featureTierId: proFt.id });
      expect(await levels()).toEqual(["commenter", "commenter", "editor"]);
    }));

  it("computes monthly AI credits and CDN from the tier and seats", () =>
    withDb(async (sudo, _users, dbs, _project, em) => {
      const { pro2026Ft, teamFt, enterpriseFt } =
        await seedTestFeatureTiers(em);
      const { team } = await getTeamAndWorkspace(dbs[0]());
      const credits = async () =>
        (await sudo.getTeamById(team.id)).monthlyAiCredits;
      const cdnGb = async () => (await sudo.getTeamById(team.id)).monthlyCdnGb;
      expect(await credits()).toBeNull();
      expect(await cdnGb()).toBeNull();

      await sudo.sudoUpdateTeam({
        id: team.id,
        featureTierId: pro2026Ft.id,
        seats: 3,
      });
      expect(await credits()).toBe(3_000);
      expect(await cdnGb()).toBe(100);
      await sudo.sudoUpdateTeam({ id: team.id, seats: 5 });
      expect(await credits()).toBe(5_000);

      // Upgrading recomputes them from the new tier.
      await sudo.sudoUpdateTeam({ id: team.id, featureTierId: teamFt.id });
      expect(await credits()).toBe(6_250);
      expect(await cdnGb()).toBe(1_000);

      // Moving onto enterprise starts from the computed default.
      await sudo.sudoUpdateTeam({
        id: team.id,
        featureTierId: enterpriseFt.id,
      });
      expect(await credits()).toBe(6_250);
      expect(await cdnGb()).toBeNull();
      // Custom values survive later seat changes.
      await sudo.sudoUpdateTeam({
        id: team.id,
        monthlyAiCredits: 50_000,
        monthlyCdnGb: 5_000,
      });
      await sudo.sudoUpdateTeam({ id: team.id, seats: 10 });
      expect(await credits()).toBe(50_000);
      expect(await cdnGb()).toBe(5_000);

      // Back to the free tier clears them, like seats.
      await sudo.sudoUpdateTeam({
        id: team.id,
        featureTierId: null,
        seats: null,
      });
      expect(await credits()).toBeNull();
      expect(await cdnGb()).toBeNull();
    }));

  it("keeps custom allowances when moving between enterprise tiers", () =>
    withDb(async (sudo, _users, dbs, _project, em) => {
      const { enterpriseFt } = await seedTestFeatureTiers(em);
      const newerEnterpriseFt = await sudo.addFeatureTier({
        ...L.omit(enterpriseFt, "id"),
        name: "Enterprise 2026",
      });
      const { team } = await getTeamAndWorkspace(dbs[0]());
      await sudo.sudoUpdateTeam({
        id: team.id,
        featureTierId: enterpriseFt.id,
        seats: 30,
        monthlyAiCredits: 50_000,
        monthlyCdnGb: 5_000,
      });
      await sudo.sudoUpdateTeam({
        id: team.id,
        featureTierId: newerEnterpriseFt.id,
        seats: 40,
      });
      const updated = await sudo.getTeamById(team.id);
      expect(updated.featureTierId).toBe(newerEnterpriseFt.id);
      expect(updated.monthlyAiCredits).toBe(50_000);
      expect(updated.monthlyCdnGb).toBe(5_000);
    }));

  it("computes allowances from the team's current values for omitted fields", () =>
    withDb(async (sudo, _users, dbs, _project, em) => {
      const { pro2026Ft, teamFt } = await seedTestFeatureTiers(em);
      const { team } = await getTeamAndWorkspace(dbs[0]());
      await sudo.sudoUpdateTeam({
        id: team.id,
        featureTierId: pro2026Ft.id,
        seats: 5,
      });
      // An explicitly undefined field is left as is, not treated as 0 seats.
      await sudo.sudoUpdateTeam({
        id: team.id,
        featureTierId: teamFt.id,
        seats: undefined,
      });
      const updated = await sudo.getTeamById(team.id);
      expect(updated.seats).toBe(5);
      expect(updated.monthlyAiCredits).toBe(6_250);
    }));
});

describe("DbMgr data sources", () => {
  async function createDataSource(db: DbMgr) {
    const { workspace } = await getTeamAndWorkspace(db);
    const source = await db.createDataSource(workspace.id, {
      name: "Source",
      credentials: {},
      source: "http",
      settings: { baseUrl: "https://example.com" },
    });
    return source.id as DataSourceId;
  }

  it("getDataSourceOperation ignores soft-deleted operations", () =>
    withDb(async (sudo, _users, [db1], _project, em) => {
      const dataSourceId = await createDataSource(db1());
      const op = await db1().createDataSourceOperation(
        { name: "get", templates: {} },
        dataSourceId,
      );

      await expect(sudo.getDataSourceOperation(op.id)).resolves.toMatchObject({
        id: op.id,
      });

      await em.update(
        DataSourceOperation,
        { id: op.id },
        { deletedAt: new Date() },
      );

      await expect(sudo.getDataSourceOperation(op.id)).resolves.toBeUndefined();
    }));

  it("issues a new operation ID when the matching operation is soft-deleted", () =>
    withDb(async (_sudo, _users, [db1], _project, em) => {
      const dataSourceId = await createDataSource(db1());
      const template = { name: "get", templates: {} };
      const opId = await makeDataSourceOperationId(
        db1(),
        dataSourceId,
        template,
      );

      await em.update(
        DataSourceOperation,
        { id: opId },
        { deletedAt: new Date() },
      );

      const newOpId = await makeDataSourceOperationId(
        db1(),
        dataSourceId,
        template,
      );
      expect(newOpId).not.toEqual(opId);
      await expect(
        getDataSourceOperation(db1(), dataSourceId, newOpId),
      ).resolves.toMatchObject({ name: "get" });
    }));

  it("isProjectAllowedToUseDataSource ignores soft-deleted permissions", () =>
    withDb(async (sudo, _users, [db1], project, em) => {
      const dataSourceId = await createDataSource(db1());
      await db1().allowProjectToDataSources(project.id, [dataSourceId]);

      await expect(
        sudo.isProjectAllowedToUseDataSource(project.id, dataSourceId),
      ).resolves.toBe(true);

      await em.update(
        DataSourceAllowedProjects,
        { projectId: project.id, dataSourceId },
        { deletedAt: new Date() },
      );

      await expect(
        sudo.isProjectAllowedToUseDataSource(project.id, dataSourceId),
      ).resolves.toBe(false);

      // Granting again restores access instead of counting the deleted row.
      await db1().allowProjectToDataSources(project.id, [dataSourceId]);
      await expect(
        sudo.isProjectAllowedToUseDataSource(project.id, dataSourceId),
      ).resolves.toBe(true);
    }));

  it("allowProjectToDataSources only creates rows for sources not yet allowed", () =>
    withDb(async (_sudo, _users, [db1], project, em) => {
      const source1 = await createDataSource(db1());
      const source2 = await createDataSource(db1());
      await db1().allowProjectToDataSources(project.id, [source1]);
      await db1().allowProjectToDataSources(project.id, [
        source1,
        source2,
        source2,
      ]);

      const rows = await em.find(DataSourceAllowedProjects, {
        where: { projectId: project.id },
      });
      expect(rows.map((r) => r.dataSourceId).sort()).toEqual(
        [source1, source2].sort(),
      );
    }));
});

describe("DbMgr project transfers", () => {
  it("blocks transfers to free and trial organizations but allows paid organizations", () =>
    withDb(async (sudo, _users, [db1], project, em) => {
      const { team: sourceTeam } = await getTeamAndWorkspace(db1());
      const sameTeamWorkspace = await db1().createWorkspace({
        name: "Same organization",
        description: "",
        teamId: sourceTeam.id,
      });

      await expect(
        db1().updateProject({
          id: project.id,
          workspaceId: sameTeamWorkspace.id,
        }),
      ).resolves.toMatchObject({ workspaceId: sameTeamWorkspace.id });

      const destinationTeam = await db1().createTeam("Destination");
      const destinationWorkspace = await db1().createWorkspace({
        name: "Destination workspace",
        description: "",
        teamId: destinationTeam.id,
      });
      const transferProject = () =>
        db1().updateProject({
          id: project.id,
          workspaceId: destinationWorkspace.id,
        });

      await expect(transferProject()).rejects.toThrow(
        "Projects can only be transferred to a paid organization",
      );

      const { teamFt } = await seedTestFeatureTiers(em);
      await sudo.sudoUpdateTeam({
        id: destinationTeam.id,
        featureTierId: teamFt.id,
        trialStartDate: new Date(),
      });
      await expect(transferProject()).rejects.toThrow(
        "Projects can only be transferred to a paid organization",
      );

      await sudo.sudoUpdateTeam({
        id: destinationTeam.id,
        stripeSubscriptionId: "sub_paid" as StripeSubscriptionId,
      });
      await expect(transferProject()).resolves.toMatchObject({
        workspaceId: destinationWorkspace.id,
      });
    }));

  it("allows transfers into a child of a paid organization", () =>
    withDb(async (sudo, _users, [db1], project, em) => {
      const { enterpriseFt } = await seedTestFeatureTiers(em);
      const newOwner = await sudo.createUser({
        email: "child-org-new-owner@example.com",
        needsTeamCreationPrompt: true,
      });
      const parent = await db1().createTeam("Enterprise");
      await sudo.sudoUpdateTeam({
        id: parent.id,
        featureTierId: enterpriseFt.id,
      });
      const child = await db1().createTeam("Enterprise child");
      await sudo.sudoUpdateTeam({ id: child.id, parentTeamId: parent.id });
      const childWorkspace = await db1().createWorkspace({
        name: "Child workspace",
        description: "",
        teamId: child.id,
      });

      await expect(
        db1().updateProject({ id: project.id, workspaceId: childWorkspace.id }),
      ).resolves.toMatchObject({ workspaceId: childWorkspace.id });
      await expect(
        sudo.changeTeamOwner(child.id, newOwner.id),
      ).resolves.toBeUndefined();
    }));

  it("blocks moving a workspace with projects to an unpaid organization", () =>
    withDb(async (sudo, _users, [db1], project, em) => {
      const { workspace } = await getTeamAndWorkspace(db1());
      await db1().updateProject({ id: project.id, workspaceId: workspace.id });
      const emptyWorkspace = await db1().createWorkspace({
        name: "Empty",
        description: "",
        teamId: workspace.teamId,
      });
      const destinationTeam = await db1().createTeam("Destination");
      const moveWorkspace = (workspaceId: WorkspaceId) =>
        db1().updateWorkspace({ workspaceId, teamId: destinationTeam.id });

      await expect(moveWorkspace(emptyWorkspace.id)).resolves.toMatchObject({
        teamId: destinationTeam.id,
      });
      await expect(moveWorkspace(workspace.id)).rejects.toThrow(
        "Projects can only be transferred to a paid organization",
      );

      const { teamFt } = await seedTestFeatureTiers(em);
      await sudo.sudoUpdateTeam({
        id: destinationTeam.id,
        featureTierId: teamFt.id,
        stripeSubscriptionId: "sub_paid" as StripeSubscriptionId,
      });
      await expect(moveWorkspace(workspace.id)).resolves.toMatchObject({
        teamId: destinationTeam.id,
      });
    }));

  it("allows superusers to transfer projects to free organizations", () =>
    withDb(async (sudo, _users, [db1], project) => {
      const freeTeam = await db1().createTeam("Free destination");
      const freeWorkspace = await db1().createWorkspace({
        name: "Free workspace",
        description: "",
        teamId: freeTeam.id,
      });
      await expect(
        sudo.updateProject({
          id: project.id,
          workspaceId: freeWorkspace.id,
        }),
      ).resolves.toMatchObject({ workspaceId: freeWorkspace.id });
    }));

  it("allows transfers to white-label child organizations", () =>
    withDb(async (sudo, _users, [db1], project) => {
      const rootTeam = await db1().createTeam("White-label root");
      await sudo.updateTeamWhiteLabelName(rootTeam.id, "test-white-label");
      const destinationTeam = await sudo.sudoUpdateTeam({
        id: (await db1().createTeam("White-label child")).id,
        parentTeamId: rootTeam.id,
      });
      const destinationWorkspace = await db1().createWorkspace({
        name: "White-label workspace",
        description: "",
        teamId: destinationTeam.id,
      });

      await expect(
        db1().updateProject({
          id: project.id,
          workspaceId: destinationWorkspace.id,
        }),
      ).resolves.toMatchObject({ workspaceId: destinationWorkspace.id });
    }));
});

describe("DbMgr.project revisions", () => {
  it("reverts by revision id (string)", async () => {
    await withDb(async (_sudo, _users, [db1], project) => {
      const mgr = db1();

      const initialRev = await mgr.getLatestProjectRev(project.id);

      const rev2 = await mgr.saveProjectRev({
        projectId: project.id,
        revisionNum: initialRev.revision + 1,
        data: '{"rev":2}',
      });

      const reverted = await mgr.revertProjectRev(project.id, initialRev.id);
      expect(reverted.data).toEqual(initialRev.data);
      expect(reverted.revision).toEqual(rev2.revision + 1);
    });
  });

  it("reverts by revision number (number)", async () => {
    await withDb(async (_sudo, _users, [db1], project) => {
      const mgr = db1();

      const initialRev = await mgr.getLatestProjectRev(project.id);

      const rev2 = await mgr.saveProjectRev({
        projectId: project.id,
        revisionNum: initialRev.revision + 1,
        data: '{"rev":2}',
      });

      const reverted = await mgr.revertProjectRev(
        project.id,
        initialRev.revision,
      );
      expect(reverted.data).toEqual(initialRev.data);
      expect(reverted.revision).toEqual(rev2.revision + 1);
    });
  });
});

describe("DbMgr.comments", () => {
  function postRootComment(db: DbMgr, projectAndBranchId: ProjectAndBranchId) {
    return db.postRootCommentInProject(projectAndBranchId, {
      commentThreadId: uuid.v4() as CommentThreadId,
      commentId: uuid.v4() as CommentId,
      location: { subject: { uuid: "", iid: "" }, variants: [] },
      body: "comment text",
    });
  }

  async function otherProjectId(db: DbMgr) {
    const { workspace } = await getTeamAndWorkspace(db);
    const { project } = await db.createProject({
      name: "My Other Project",
      workspaceId: workspace.id,
    });
    return project.id;
  }

  describe("postCommentInThread", () => {
    it("works", () =>
      withDb(async (_sudo, _users, [db1], project) => {
        const rootComment = await postRootComment(db1(), {
          projectId: project.id,
        });
        const threadId = rootComment.commentThreadId as CommentThreadId;

        const comment = await db1().postCommentInThread(
          { projectId: project.id },
          { id: uuid.v4() as CommentId, threadId, body: "reply text" },
        );

        expect(comment.commentThreadId).toEqual(threadId);
      }));

    it("throws NotFoundError if project or branch is wrong", () =>
      withBranch(async (branch, _helpers, _sudo, _users, [db1], project) => {
        const rootComment = await postRootComment(db1(), {
          projectId: project.id,
        });
        const threadId = rootComment.commentThreadId as CommentThreadId;

        await expect(
          db1().postCommentInThread(
            { projectId: await otherProjectId(db1()) },
            { id: uuid.v4() as CommentId, threadId, body: "reply text" },
          ),
        ).rejects.toThrow(NotFoundError);

        await expect(
          db1().postCommentInThread(
            { projectId: project.id, branchId: branch.id },
            { id: uuid.v4() as CommentId, threadId, body: "reply text" },
          ),
        ).rejects.toThrow(NotFoundError);
      }));
  });

  describe("deleteCommentInProject", () => {
    it("works", () =>
      withDb(async (_sudo, _users, [db1], project) => {
        const rootComment = await postRootComment(db1(), {
          projectId: project.id,
        });

        const deleted = await db1().deleteCommentInProject(
          { projectId: project.id },
          rootComment.id,
        );

        expect(deleted.deletedAt).toBeTruthy();
        expect(
          await db1().getThreadsForProject({ projectId: project.id }),
        ).toMatchObject([]);
      }));

    it("throws NotFoundError if project or branch is wrong", () =>
      withBranch(async (branch, _helpers, _sudo, _users, [db1], project) => {
        const rootComment = await postRootComment(db1(), {
          projectId: project.id,
        });

        await expect(
          db1().deleteCommentInProject(
            { projectId: await otherProjectId(db1()) },
            rootComment.id,
          ),
        ).rejects.toThrow(NotFoundError);

        await expect(
          db1().deleteCommentInProject(
            { projectId: project.id, branchId: branch.id },
            rootComment.id,
          ),
        ).rejects.toThrow(NotFoundError);
      }));
  });

  describe("deleteThreadInProject", () => {
    it("works", () =>
      withDb(async (_sudo, _users, [db1], project) => {
        const rootComment = await postRootComment(db1(), {
          projectId: project.id,
        });
        const threadId = rootComment.commentThreadId as CommentThreadId;

        const deleted = await db1().deleteThreadInProject(
          { projectId: project.id },
          threadId,
        );

        expect(deleted.deletedAt).toBeTruthy();
        expect(
          await db1().getThreadsForProject({ projectId: project.id }),
        ).toMatchObject([]);
      }));

    it("throws NotFoundError if project or branch is wrong", () =>
      withBranch(async (branch, _helpers, _sudo, _users, [db1], project) => {
        const rootComment = await postRootComment(db1(), {
          projectId: project.id,
        });
        const threadId = rootComment.commentThreadId as CommentThreadId;

        await expect(
          db1().deleteThreadInProject(
            { projectId: await otherProjectId(db1()) },
            threadId,
          ),
        ).rejects.toThrow(NotFoundError);

        await expect(
          db1().deleteThreadInProject(
            { projectId: project.id, branchId: branch.id },
            threadId,
          ),
        ).rejects.toThrow(NotFoundError);
      }));
  });
});
