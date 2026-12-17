import { parseDbUriForTypeorm } from "@/wab/server/db/DbCon";

describe("parseDbUriForTypeorm", () => {
  it("names the role of the URI the way typeorm reads it", () => {
    expect(
      parseDbUriForTypeorm("postgres://wab0@postgres-wab-cluster/wab"),
    ).toMatchObject({
      username: "wab0",
      host: "postgres-wab-cluster",
      database: "wab",
    });
  });

  it("overrides the role of ormconfig.json", () => {
    const options = {
      username: "wab",
      ...parseDbUriForTypeorm("postgres://wab1@localhost/wab"),
    };
    expect(options.username).toEqual("wab1");
    expect(options).not.toHaveProperty("user");
  });

  it("leaves the role alone when the URI has none", () => {
    expect(parseDbUriForTypeorm("postgres://localhost/wab")).not.toHaveProperty(
      "username",
    );
  });
});
