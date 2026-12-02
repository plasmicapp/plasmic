import {
  cStandard400Response,
  cStandard4xxResponse,
} from "@/wab/shared/api/util";
import {
  ApiCmsDatabase,
  ApiCmsTable,
  CmsDatabaseId,
  CmsLocaleSpecificData,
  CmsMetaType,
  CmsRowId,
  CmsTableId,
  CmsTableSchema,
  CmsTableSettings,
} from "@/wab/shared/ApiSchema";
import { Dict } from "@/wab/shared/collections";
import { zParseJson, zTaggedString } from "@/wab/shared/utils/zod-utils";
import { initContract } from "@ts-rest/core";
import { z } from "zod";

const c = initContract();

const PrimitiveFilterCondSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
]);

const FilterCondSchema = z.union([
  PrimitiveFilterCondSchema,
  z.strictObject({ $in: z.array(PrimitiveFilterCondSchema) }),
  z.strictObject({ $gt: PrimitiveFilterCondSchema }),
  z.strictObject({ $ge: PrimitiveFilterCondSchema }),
  z.strictObject({ $lt: PrimitiveFilterCondSchema }),
  z.strictObject({ $le: PrimitiveFilterCondSchema }),
  z.strictObject({ $regex: PrimitiveFilterCondSchema }),
]);
export type FilterCond = z.infer<typeof FilterCondSchema>;

// Recursive schemas must be manually typed.
const FilterClauseSchema: z.Schema<FilterClause> = z
  .object({
    get $and() {
      return z.optional(z.array(FilterClauseSchema));
    },
    get $or() {
      return z.optional(z.array(FilterClauseSchema));
    },
    get $not() {
      return z.optional(FilterClauseSchema);
    },
  })
  .catchall(FilterCondSchema);
type LogicalFilterClause = {
  $and?: FilterClause[];
  $or?: FilterClause[];
  $not?: FilterClause;
};
export type FilterClause =
  | LogicalFilterClause
  | (LogicalFilterClause &
      Record<Exclude<string, keyof LogicalFilterClause>, FilterCond>);

const NonNegativeInt = z.number().nonnegative().int();

const ApiCmsQuerySchema = z.object({
  where: z.optional(FilterClauseSchema),
  limit: z.optional(NonNegativeInt),
  offset: z.optional(NonNegativeInt),
  order: z.optional(
    z.array(
      z.union([
        z.string(),
        z.object({
          field: z.string(),
          dir: z.union([z.literal("asc"), z.literal("desc")]),
        }),
      ]),
    ),
  ),
  fields: z.optional(z.array(z.string())),
});
export type ApiCmsQuery = z.infer<typeof ApiCmsQuerySchema>;

export interface PublicApiCmsRow {
  id: string;
  createdAt: string;
  updatedAt: string;
  identifier: string | null;
  data: CmsLocaleSpecificData;
}

export const publicCmsReadsContract = c.router({
  queryTable: {
    method: "GET",
    path: "/api/v1/cms/databases/:dbId/tables/:tableIdentifier/query",
    pathParams: z.object({
      dbId: zTaggedString<CmsDatabaseId>(),
      tableIdentifier: z.string(),
    }),
    query: z.object({
      // Query is encoded as the q= query param, a JSON string
      q: z.optional(z.string().transform(zParseJson(ApiCmsQuerySchema))),
      // draft=1 to query draft rows
      draft: z.optional(z.union([z.string(), z.literal("1")])),
      locale: z.optional(z.string()),
    }),
    responses: {
      200: c.type<{ rows: PublicApiCmsRow[] }>(),
      400: cStandard400Response(),
      401: cStandard4xxResponse(),
      403: cStandard4xxResponse(),
    },
  },
  countTable: {
    method: "GET",
    path: "/api/v1/cms/databases/:dbId/tables/:tableIdentifier/count",
    pathParams: z.object({
      dbId: zTaggedString<CmsDatabaseId>(),
      tableIdentifier: z.string(),
    }),
    query: z.object({
      // Query is encoded as the q= query param, a JSON string
      // Same as queryTable, but it only accepts the `where` field
      q: z.optional(
        z
          .string()
          .transform(zParseJson(ApiCmsQuerySchema.pick({ where: true }))),
      ),
      // draft=1 to query draft rows
      draft: z.optional(z.union([z.string(), z.literal("1")])),
    }),
    responses: {
      200: c.type<{ count: number }>(),
      400: cStandard400Response(),
      401: cStandard4xxResponse(),
      403: cStandard4xxResponse(),
    },
  },
  getDatabase: {
    method: "GET",
    path: "/api/v1/cms/databases/:dbId",
    pathParams: z.object({
      dbId: zTaggedString<CmsDatabaseId>(),
    }),
    responses: {
      200: c.type<ApiCmsDatabase>(),
    },
  },
});

// Validate structural fields and preserve additional Studio metadata.
const CmsBaseFieldMetaSchema = z
  .object({
    identifier: z.string(),
    defaultValueByLocale: z.record(z.unknown()),
  })
  .passthrough();

const CmsFieldMetaSchema: z.Schema<unknown> = z.lazy(() =>
  z.discriminatedUnion("type", [
    CmsBaseFieldMetaSchema.extend({
      type: z.enum([CmsMetaType.LIST, CmsMetaType.OBJECT]),
      fields: z.array(CmsFieldMetaSchema),
    }),
    CmsBaseFieldMetaSchema.extend({
      type: z.literal(CmsMetaType.REF),
      tableId: z.string().optional(),
    }),
    CmsBaseFieldMetaSchema.extend({
      type: z.literal(CmsMetaType.ENUM),
      options: z.array(z.string()).optional(),
    }),
    CmsBaseFieldMetaSchema.extend({
      type: z.enum([
        CmsMetaType.TEXT,
        CmsMetaType.LONG_TEXT,
        CmsMetaType.NUMBER,
        CmsMetaType.BOOLEAN,
        CmsMetaType.IMAGE,
        CmsMetaType.FILE,
        CmsMetaType.DATE_TIME,
        CmsMetaType.COLOR,
        CmsMetaType.RICH_TEXT,
      ]),
    }),
  ]),
);

export const CmsTableSchemaSchema = z
  .object({
    fields: z.array(CmsFieldMetaSchema),
  })
  .passthrough()
  .transform((schema) => schema as CmsTableSchema);

const CmsTableSettingsSchema = z.custom<CmsTableSettings>();

const CmsTableUpdateSchema = z.object({
  name: z.optional(z.string()),
  schema: z.optional(CmsTableSchemaSchema),
  description: z.optional(z.string().nullable()),
  settings: z.optional(CmsTableSettingsSchema.nullable()),
  isArchived: z.optional(z.boolean().nullable()),
});

export interface PublicApiCmsWriteRow {
  id: CmsRowId;
  tableId: CmsTableId;
  createdAt: Date | string;
  updatedAt: Date | string;
  identifier: string | null;
  data: Dict<unknown> | null;
  draftData: Dict<unknown> | null;
}

/**
 * Row data as sent by API clients, keyed by field identifier.
 * A value is either the default locale's value or a dict of values by locale.
 */
const CmsRowInputSchema = z.object({
  identifier: z.optional(z.string().nullable()),
  data: z.record(z.unknown()).nullish(),
});

const CmsPublishQuerySchema = z.object({
  // publish=1 to publish the rows instead of only saving drafts
  publish: z.optional(z.string()),
});

const cmsWriteOptions = {
  commonResponses: {
    401: cStandard4xxResponse(),
    403: cStandard4xxResponse(),
    404: cStandard4xxResponse(),
  },
};

export const publicCmsWritesContract = c.router(
  {
    upsertDatabaseTables: {
      method: "PUT",
      path: "/api/v1/cms/databases/:dbId/tables",
      pathParams: z.object({
        dbId: zTaggedString<CmsDatabaseId>(),
      }),
      body: z.object({
        deleteUnspecified: z.optional(z.boolean()),
        tables: z.array(
          CmsTableUpdateSchema.extend({
            identifier: z.string(),
          }),
        ),
      }),
      responses: {
        200: c.type<ApiCmsDatabase>(),
        400: cStandard400Response(),
      },
    },
    createRows: {
      method: "POST",
      path: "/api/v1/cms/databases/:dbId/tables/:tableIdentifier/rows",
      pathParams: z.object({
        dbId: zTaggedString<CmsDatabaseId>(),
        tableIdentifier: z.string(),
      }),
      query: CmsPublishQuerySchema,
      body: z.object({
        rows: z.array(CmsRowInputSchema),
      }),
      responses: {
        200: c.type<{ rows: PublicApiCmsWriteRow[] }>(),
        400: cStandard400Response(),
      },
    },
    updateRow: {
      method: "PUT",
      path: "/api/v1/cms/rows/:rowId",
      pathParams: z.object({
        rowId: zTaggedString<CmsRowId>(),
      }),
      query: CmsPublishQuerySchema,
      body: CmsRowInputSchema,
      responses: {
        200: c.type<PublicApiCmsWriteRow>(),
        400: cStandard400Response(),
      },
    },
    publishRow: {
      method: "POST",
      path: "/api/v1/cms/rows/:rowId/publish",
      pathParams: z.object({
        rowId: zTaggedString<CmsRowId>(),
      }),
      body: c.noBody(),
      responses: {
        200: c.type<PublicApiCmsWriteRow>(),
      },
    },
    deleteRow: {
      method: "DELETE",
      path: "/api/v1/cms/rows/:rowId",
      pathParams: z.object({
        rowId: zTaggedString<CmsRowId>(),
      }),
      responses: {
        200: c.type<Record<string, never>>(),
      },
    },
  },
  cmsWriteOptions,
);

export const cmsEditorTablesContract = c.router(
  {
    createTable: {
      method: "POST",
      path: "/api/v1/cmse/databases/:dbId/tables",
      pathParams: z.object({
        dbId: zTaggedString<CmsDatabaseId>(),
      }),
      body: z.object({
        name: z.string(),
        identifier: z.string(),
        schema: z.optional(CmsTableSchemaSchema),
      }),
      responses: {
        200: c.type<ApiCmsTable>(),
        400: cStandard400Response(),
      },
    },
    updateTable: {
      method: "PUT",
      path: "/api/v1/cmse/tables/:tableId",
      pathParams: z.object({
        tableId: zTaggedString<CmsTableId>(),
      }),
      body: CmsTableUpdateSchema,
      responses: {
        200: c.type<ApiCmsTable>(),
        400: cStandard400Response(),
      },
    },
    deleteTable: {
      method: "DELETE",
      path: "/api/v1/cmse/tables/:tableId",
      pathParams: z.object({
        tableId: zTaggedString<CmsTableId>(),
      }),
      responses: {
        200: c.type<Record<string, never>>(),
      },
    },
  },
  cmsWriteOptions,
);
