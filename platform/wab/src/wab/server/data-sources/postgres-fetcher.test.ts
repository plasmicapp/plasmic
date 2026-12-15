import { PostgresFetcher } from "@/wab/server/data-sources/postgres-fetcher";
import { _testonly } from "@/wab/server/util/url";
import { DataSourceError } from "@/wab/shared/data-sources-meta/data-sources";
import { DataSourceSchema } from "@plasmicapp/data-sources";
import { AddressInfo, createServer, Server } from "node:net";

const SCHEMA: DataSourceSchema = {
  tables: [
    {
      id: "users",
      label: "users",
      fields: [
        {
          id: "id",
          label: "id",
          type: "number",
          readOnly: false,
          primaryKey: true,
        },
        {
          id: "name",
          label: "name",
          type: "string",
          readOnly: false,
          primaryKey: false,
        },
        {
          // A column name with double quote to verify identifier escaping.
          id: `weird"name`,
          label: "weird",
          type: "string",
          readOnly: false,
          primaryKey: false,
        },
      ],
    },
  ],
};

const SETTINGS = {
  host: "localhost",
  port: "5432",
  name: "db",
  user: "user",
};

function makeFetcher() {
  const fetcher = new PostgresFetcher({
    credentials: { password: "pass" },
    settings: SETTINGS,
  } as any);
  const queryMock = vi.fn().mockResolvedValue({ rows: [], fields: [] });
  // Inject a fake pool with schema so getList builds SQL without touching a real database.
  (fetcher as any).pool = { query: queryMock, connect: vi.fn() };
  (fetcher as any).schema = SCHEMA;
  return { fetcher, queryMock };
}

describe("PostgresFetcher.getList ORDER BY", () => {
  it("quotes a valid sort field", async () => {
    const { fetcher, queryMock } = makeFetcher();
    await fetcher.getList({
      resource: "users",
      sort: [{ field: "name", order: "asc" }],
    });
    const queryStr = queryMock.mock.calls[0][0] as string;
    expect(queryStr).toContain(`ORDER BY "name" ASC`);
  });

  it("escapes embedded double quotes in a valid sort field", async () => {
    const { fetcher, queryMock } = makeFetcher();
    await fetcher.getList({
      resource: "users",
      sort: [{ field: `weird"name`, order: "desc" }],
    });
    const queryStr = queryMock.mock.calls[0][0] as string;
    expect(queryStr).toContain(`ORDER BY "weird""name" DESC`);
  });

  it("rejects a stacked-query injection in the sort field", async () => {
    const { fetcher, queryMock } = makeFetcher();
    await expect(
      fetcher.getList({
        resource: "users",
        sort: [{ field: "1; SELECT pg_sleep(5); --", order: "asc" }],
      }),
    ).rejects.toThrow(DataSourceError);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("rejects a subquery-based blind injection in the sort field", async () => {
    const { fetcher } = makeFetcher();
    await expect(
      fetcher.getList({
        resource: "users",
        sort: [{ field: "(SELECT 1 FROM pg_sleep(2))", order: "asc" }],
      }),
    ).rejects.toThrow(/Invalid sort field/);
  });

  it("rejects a non-string sort field", async () => {
    const { fetcher } = makeFetcher();
    await expect(
      fetcher.getList({
        resource: "users",
        sort: [{ field: { evil: true } as any, order: "asc" }],
      }),
    ).rejects.toThrow(DataSourceError);
  });
});

describe("PostgresFetcher password", () => {
  it.each([undefined, null, "", 123])(
    "rejects invalid password %j",
    (password) => {
      expect(
        () =>
          new PostgresFetcher({
            credentials: { password },
            settings: SETTINGS,
          } as any),
      ).toThrow(/Postgres password should be a non-empty string/);
    },
  );
});

describe("PostgresFetcher internal hosts", () => {
  let server: Server;
  let port: string;
  let connections: number;

  beforeEach(async () => {
    connections = 0;
    server = createServer((socket) => {
      connections++;
      socket.destroy();
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    port = `${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    _testonly.ssrfAllowedIpAddresses.length = 0;
    await new Promise((resolve) => server.close(resolve));
  });

  function query(settings: Record<string, unknown>) {
    const fetcher = new PostgresFetcher({
      credentials: { password: "pass" },
      settings: { ...SETTINGS, port, ...settings },
    } as any);
    return (fetcher as any).pool.query("SELECT 1");
  }

  it.each([
    ["a loopback address", { host: "127.0.0.1" }],
    ["a name that resolves to loopback", { host: "localhost" }],
    ["a private address", { host: "10.14.0.131" }],
    ["the metadata server", { host: "169.254.169.254" }],
    [
      "an IPv4-mapped IPv6 address",
      { host: "example.com", connectionOptions: { host: "::ffff:127.0.0.1" } },
    ],
    [
      "an IPv6 loopback address",
      { host: "example.com", connectionOptions: { host: "::1" } },
    ],
    [
      "a host overridden by connection options",
      { host: "example.com", connectionOptions: { host: "127.0.0.1" } },
    ],
    [
      "a Unix domain socket",
      {
        host: "example.com",
        connectionOptions: { host: "/var/run/postgresql" },
      },
    ],
  ])("refuses %s", async (_name, settings) => {
    const err = await query(settings).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DataSourceError);
    expect(err.message).toMatch(/^Connecting to .* is not allowed$/);
    expect(connections).toBe(0);
  });

  it("connects to an allowed address", async () => {
    _testonly.ssrfAllowedIpAddresses.push("127.0.0.1");
    const err = await query({ host: "127.0.0.1" }).catch((e: unknown) => e);
    expect(err.message).not.toMatch(/is not allowed/);
    expect(connections).toBe(1);
  });
});
