import {
  CmsTableSchemaSchema,
  publicCmsWritesContract,
} from "@/wab/shared/api/cms";
import { CmsMetaType } from "@/wab/shared/ApiSchema";

const title = {
  identifier: "title",
  type: CmsMetaType.TEXT,
  defaultValueByLocale: {},
};

describe("CmsTableSchemaSchema", () => {
  it("preserves optional metadata and localized defaults", () => {
    const schema = {
      fields: [
        {
          ...title,
          type: CmsMetaType.LIST,
          fields: [
            {
              ...title,
              maxChars: 10,
              defaultValueByLocale: { "": "Hello", fr: "Salut" },
            },
          ],
        },
      ],
    };
    expect(CmsTableSchemaSchema.parse(schema)).toEqual(schema);
  });

  it.each([
    { type: CmsMetaType.REF, tableId: 123 },
    { type: CmsMetaType.ENUM, options: [123] },
    { type: CmsMetaType.OBJECT },
    {
      type: CmsMetaType.LIST,
      fields: [{ identifier: "nested", type: CmsMetaType.TEXT }],
    },
    { type: "unknown" },
    { defaultValueByLocale: [] },
  ])("rejects invalid field metadata %j", (overrides) => {
    expect(
      CmsTableSchemaSchema.safeParse({ fields: [{ ...title, ...overrides }] })
        .success,
    ).toBe(false);
  });
});

describe("public CMS write bodies", () => {
  it.each([undefined, null, {}, false, 0, "x"])(
    "requires rows and tables to be arrays (%j)",
    (value) => {
      expect(
        publicCmsWritesContract.createRows.body.safeParse({ rows: value })
          .success,
      ).toBe(false);
      expect(
        publicCmsWritesContract.upsertDatabaseTables.body.safeParse({
          tables: value,
        }).success,
      ).toBe(false);
    },
  );
});
