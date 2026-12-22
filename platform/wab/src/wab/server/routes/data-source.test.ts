import { SharedApiTester } from "@/wab/server/__testonly__/api-tester";
import {
  createBackend,
  createDatabase,
} from "@/wab/server/__testonly__/backend-util";
import { DbMgr, SUPER_USER, normalActor } from "@/wab/server/db/DbMgr";
import { DataSource } from "@/wab/server/entities/Entities";
import { mkApiDataSource } from "@/wab/server/routes/data-source";
import { BadRequestError } from "@/wab/shared/ApiErrors/errors";
import { ApiDataSource } from "@/wab/shared/ApiSchema";
import { ensure } from "@/wab/shared/common";
import { DataSourceType } from "@/wab/shared/data-sources-meta/data-source-registry";
import { Connection } from "typeorm";

function mkHttpDataSource(opts: {
  credentials?: Record<string, any>;
  settings?: Record<string, any>;
}): DataSource {
  return {
    id: "ds1",
    name: "My API",
    source: "http",
    credentials: opts.credentials ?? {},
    settings: { baseUrl: "https://api.example.com", ...opts.settings },
  } as unknown as DataSource;
}

describe("mkApiDataSource hasPrivateConfig", () => {
  it("is false for a vanilla integration, including the default Content-Type header", () => {
    // HTTP/GraphQL integrations are created with
    // `commonHeaders: { "Content-Type": "application/json" }` prefilled, so
    // treating that as private config would flag every vanilla integration.
    const api = mkApiDataSource(
      mkHttpDataSource({
        settings: { commonHeaders: { "Content-Type": "application/json" } },
      }),
    );

    expect(api.hasPrivateConfig).toBe(false);
  });

  it("is true when a default header goes beyond the generated one", () => {
    const api = mkApiDataSource(
      mkHttpDataSource({
        settings: {
          commonHeaders: {
            "Content-Type": "application/json",
            Authorization: "Bearer hunter2",
          },
        },
      }),
    );

    expect(api.hasPrivateConfig).toBe(true);
  });

  it("is true for hidden behavior-changing headers, even common ones", () => {
    // A custom Accept or a non-JSON Content-Type changes the response format
    // or body encoding; hiding it while reporting no private config would
    // silently change behavior after migration.
    expect(
      mkApiDataSource(
        mkHttpDataSource({
          settings: {
            commonHeaders: {
              "Content-Type": "application/x-www-form-urlencoded",
            },
          },
        }),
      ).hasPrivateConfig,
    ).toBe(true);
    expect(
      mkApiDataSource(
        mkHttpDataSource({
          settings: { commonHeaders: { Accept: "application/xml" } },
        }),
      ).hasPrivateConfig,
    ).toBe(true);
  });

  it("is true when legacy credentials carry headers", () => {
    const api = mkApiDataSource(
      mkHttpDataSource({
        credentials: { commonHeaders: { "X-Api-Key": "hunter2" } },
      }),
    );

    expect(api.hasPrivateConfig).toBe(true);
  });

  it("is true for a generated default kept in credentials", () => {
    // Unlike settings, credentials are never sent, so migration can't copy it.
    const api = mkApiDataSource(
      mkHttpDataSource({
        credentials: {
          commonHeaders: { "Content-Type": "application/json" },
        },
      }),
    );

    expect(api.hasPrivateConfig).toBe(true);
  });

  it("ignores unset values", () => {
    const api = mkApiDataSource(
      mkHttpDataSource({
        credentials: { commonHeaders: {} },
        settings: { commonHeaders: undefined },
      }),
    );

    expect(api.hasPrivateConfig).toBe(false);
  });
});

describe("mkApiDataSource settings for non-editors", () => {
  it("keeps the generated default header visible so a migration can copy it", () => {
    const api = mkApiDataSource(
      mkHttpDataSource({
        settings: {
          commonHeaders: {
            "Content-Type": "application/json",
            Authorization: "Bearer hunter2",
          },
        },
      }),
      true,
    );

    expect(api.settings).toEqual({
      baseUrl: "https://api.example.com",
      commonHeaders: { "Content-Type": "application/json" },
    });
  });

  it("omits commonHeaders without a generated default", () => {
    const api = mkApiDataSource(
      mkHttpDataSource({
        settings: { commonHeaders: { Authorization: "Bearer hunter2" } },
      }),
      true,
    );

    expect(api.settings).toEqual({ baseUrl: "https://api.example.com" });
  });
});

describe("data sources of a removed type", () => {
  let api: SharedApiTester;
  let con: Connection;
  let sudoDbMgr: DbMgr;
  let baseURL: string;
  let cleanup: () => Promise<void>;
  let removedTypeSource: ApiDataSource;
  let opId: string;
  let workspaceId: ApiDataSource["workspaceId"];

  /**
   * Creates a supported data source, then rewrites its type to a removed one.
   * `beforeRemoval` runs while the type is still supported.
   */
  async function createRemovedTypeSource(
    name: string,
    beforeRemoval?: (source: ApiDataSource) => Promise<void>,
  ): Promise<ApiDataSource> {
    const source = await api.createDataSource({
      name,
      source: "http",
      credentials: {},
      settings: { baseUrl: "https://api.example.com" },
      workspaceId,
    });
    await beforeRemoval?.(source);
    await con
      .getRepository(DataSource)
      .update({ id: source.id }, { source: "airtable" as DataSourceType });
    return source;
  }

  beforeAll(async () => {
    const database = await createDatabase();
    con = database.con;
    sudoDbMgr = new DbMgr(con.createEntityManager(), SUPER_USER);
    const backend = await createBackend(database.dburi);
    baseURL = `${backend.host}/api/v1`;
    cleanup = async () => {
      await backend.cleanup();
      await database.cleanup();
    };

    api = new SharedApiTester(baseURL);
    await api.refreshCsrfToken();
    await api.signUp({
      email: `${Date.now()}@example.com`,
      password: "SuperStrongPassword!!",
      firstName: "GivenName",
      lastName: "FamilyName",
    });
    await sudoDbMgr.markEmailAsVerified(
      await sudoDbMgr.getUserById(api.user()!.id),
    );

    const workspace = ensure(
      await new DbMgr(
        con.createEntityManager(),
        normalActor(api.user()!.id),
      ).getPersonalWorkspace(),
      "User must have a personal workspace",
    );
    workspaceId = workspace.id;
    removedTypeSource = await createRemovedTypeSource(
      "Was Airtable",
      async (source) => {
        const op = await sudoDbMgr.createDataSourceOperation(
          { name: "get", templates: {} },
          source.id,
        );
        opId = op.id;
      },
    );
  });

  afterAll(async () => {
    await api.dispose();
    await cleanup();
  });

  it("are left out of the workspace list", async () => {
    await api.createDataSource({
      name: "Still supported",
      source: "http",
      credentials: {},
      settings: { baseUrl: "https://api.example.com" },
      workspaceId: removedTypeSource.workspaceId,
    });

    const listed = (
      await api.listDataSources(removedTypeSource.workspaceId)
    ).flatMap(({ dataSources }) => dataSources.map(({ name }) => name));

    expect(listed).toEqual(["Still supported"]);
  });

  it("reject reads and updates with a bad request", async () => {
    await expect(api.getDataSourceById(removedTypeSource.id)).rejects.toThrow(
      BadRequestError,
    );
    await expect(
      api.updateDataSource(removedTypeSource.id, { name: "Renamed" }),
    ).rejects.toThrow(BadRequestError);
  });

  it("reject executing a stored operation with a bad request", async () => {
    const res = await api.apiTester.rawReq(
      "post",
      `/server-data/sources/${removedTypeSource.id}/execute`,
      { opId },
    );

    expect(res.status()).toBe(400);
    expect(await res.json()).toMatchObject({
      error: {
        name: "BadRequestError",
        message: "Unsupported data source type airtable",
      },
    });
  });

  it("can still be deleted", async () => {
    // Own fixture, so that deleting it cannot affect the other tests.
    const toDelete = await createRemovedTypeSource("Was Airtable, to delete");

    await api.deleteDataSource(toDelete.id);

    await expect(sudoDbMgr.getDataSourceById(toDelete.id)).rejects.toThrow(
      "not found",
    );
  });
});
