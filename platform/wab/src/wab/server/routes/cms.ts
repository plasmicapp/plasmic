import { apiAuth } from "@/wab/server/auth/routes";
import { CmsRow } from "@/wab/server/entities/Entities";
import { makeApiDatabase } from "@/wab/server/routes/cmse";
import { transactionalHandler, userDbMgr } from "@/wab/server/routes/util";
import {
  CmsRowCache,
  CmsTableCache,
  denormalizeCmsData,
  getRefIds,
  makeFieldMetaMap,
  makeSelectionTree,
  normalizeCmsData,
  projectCmsData,
  RootSelection,
} from "@/wab/server/util/cms-util";
import {
  PublicApiCmsWriteRow,
  publicCmsReadsContract,
  publicCmsWritesContract,
} from "@/wab/shared/api/cms";
import { BadRequestError } from "@/wab/shared/ApiErrors/errors";
import { CmsRowId, CmsTableId, CmsTableSchema } from "@/wab/shared/ApiSchema";
import { multimap, notNil, setMultimap, unexpected } from "@/wab/shared/common";
import { initServer } from "@ts-rest/express";
import { NextFunction } from "express";
import { Request, Response } from "express-serve-static-core";
import { differenceBy } from "lodash";

const s = initServer();
export const publicCmsReadsServer = s.router(publicCmsReadsContract, {
  queryTable: async ({ params, query, req }) => {
    const dbMgr = userDbMgr(req);
    const table = await dbMgr.getCmsTableByIdentifier(
      params.dbId,
      params.tableIdentifier,
    );

    const cmsQuery = query.q || {};
    const locale = fixLocale(query.locale ?? "");
    const useDraft = query.draft === "1";
    const queryOpts = { useDraft };
    const rows = await dbMgr.queryCmsRows(table.id, cmsQuery, queryOpts);

    const rowCache = new CmsRowCache(dbMgr, queryOpts);
    rowCache.fill(table.id, rows);

    const tableCache = new CmsTableCache(dbMgr);
    tableCache.fill(table);

    const fieldPaths =
      cmsQuery.fields && cmsQuery.fields.length > 0
        ? // legacy behavior: don't error on "_id"
          // "_id" is not a valid field identifier, so we can exclude it here
          cmsQuery.fields.filter((f) => f !== "_id")
        : // defaults to all top-level fields
          ["*"];

    // Build a selection tree that helps us figure out what refs to resolve
    const selectionTree = await makeSelectionTree(
      tableCache,
      table,
      fieldPaths,
    );

    // Resolve refs recursively, storing them in rowCache
    const resolveNested = async (
      prevRowIds: Set<CmsRowId>,
      selection: RootSelection,
    ): Promise<void> => {
      // Get previous row data, only projecting selected ref fields
      const refsOnlySelection: RootSelection = {
        table: selection.table,
        fields: new Map(
          [...selection.fields.entries()].filter(
            ([_fieldPath, fieldSelection]) => fieldSelection.type === "ref",
          ),
        ),
      };
      const prevRowDatas = [...prevRowIds]
        .map((rowId) => rowCache.getCached(selection.table.id, rowId))
        .filter(notNil)
        .map((row) => projectCmsData(row, locale, useDraft, refsOnlySelection));
      if (prevRowDatas.length === 0) {
        return;
      }

      // Collect referenced table/row ID pairs that need to be resolved
      const nextRowIdsByTable: [CmsTableId, CmsRowId][] = [];
      const nextRowIdsByFieldPath: [string, CmsRowId][] = [];
      for (const [fieldPath, fieldSelection] of selection.fields.entries()) {
        if (fieldSelection.type === "leaf") {
          continue; // don't resolve leaf fields
        }

        prevRowDatas
          .flatMap((rowData) => {
            const val = rowData[fieldSelection.field.identifier];
            return getRefIds(val, fieldSelection);
          })
          .forEach((id) => {
            nextRowIdsByTable.push([fieldSelection.table.id, id]);
            nextRowIdsByFieldPath.push([fieldPath, id]);
          });
      }

      // Load referenced rows by table
      for (const [tableId, rowIds] of multimap(nextRowIdsByTable)) {
        await rowCache.load(tableId, rowIds);
      }

      // Resolve next level
      for (const [fieldPath, rowIds] of setMultimap(nextRowIdsByFieldPath)) {
        const refSelection = selection.fields.get(fieldPath);
        if (refSelection?.type === "ref") {
          await resolveNested(rowIds, refSelection);
        } else {
          unexpected();
        }
      }
    };
    await resolveNested(new Set(rows.map((row) => row.id)), selectionTree);

    // Project data using the selection and rowCache
    return {
      status: 200,
      body: {
        rows: rows.map((row) => ({
          id: row.id,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          identifier: row.identifier,
          data: projectCmsData(row, locale, useDraft, selectionTree, rowCache),
        })),
      },
    };
  },
  countTable: async ({ params, query, req }) => {
    const dbMgr = userDbMgr(req);
    const table = await dbMgr.getCmsTableByIdentifier(
      params.dbId,
      params.tableIdentifier,
    );

    const cmsQuery = query.q || {};
    const useDraft = query.draft === "1";
    const count = await dbMgr.countCmsRows(table.id, cmsQuery, { useDraft });
    return {
      status: 200,
      body: {
        count,
      },
    };
  },
  getDatabase: async ({ params, req }) => {
    const mgr = userDbMgr(req);
    const database = await mgr.getCmsDatabaseById(params.dbId);
    const apiDatabase = await makeApiDatabase(mgr, database);
    return {
      status: 200,
      body: apiDatabase,
    };
  },
});

function toWriteApiCmsRow(
  row: CmsRow,
  tableSchema: CmsTableSchema,
  locales?: string[],
): PublicApiCmsWriteRow {
  return {
    id: row.id,
    tableId: row.tableId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    identifier: row.identifier,
    data: denormalizeCmsData(row.data, tableSchema.fields, locales),
    draftData: denormalizeCmsData(row.draftData, tableSchema.fields, locales),
  };
}

function shouldPublish(query: { publish?: string }) {
  return query.publish === "1";
}

export const publicCmsWritesServer = s.router(publicCmsWritesContract, {
  upsertDatabaseTables: {
    middleware: [apiAuth],
    handler: transactionalHandler(async ({ req, params, body }) => {
      const databaseId = params.dbId;
      const { deleteUnspecified, tables } = body;
      const mgr = userDbMgr(req);
      const existingTables = await mgr.listCmsTables(databaseId);
      if (deleteUnspecified) {
        const toDrop = differenceBy(
          existingTables,
          tables,
          (t) => t.identifier,
        );
        for (const table of toDrop) {
          await mgr.deleteCmsTable(table.id);
        }
      }
      for (const table of tables) {
        const existingTable = existingTables.find(
          (t) => t.identifier === table.identifier,
        );
        if (existingTable) {
          await mgr.updateCmsTable(existingTable.id, table);
        } else {
          const { name } = table;
          if (!name) {
            throw new BadRequestError(
              `Table "${table.identifier}" must have a name to be created`,
            );
          }
          await mgr.createCmsTable({
            ...table,
            name,
            databaseId,
          });
        }
      }

      const updatedDb = await mgr.getCmsDatabaseById(databaseId);
      return { status: 200, body: await makeApiDatabase(mgr, updatedDb) };
    }),
  },
  createRows: transactionalHandler(async ({ req, params, query, body }) => {
    const mgr = userDbMgr(req);
    const table = await mgr.getCmsTableByIdentifier(
      params.dbId,
      params.tableIdentifier,
    );
    const db = await mgr.getCmsDatabaseById(params.dbId);
    const fieldMeta = makeFieldMetaMap(table.schema);
    const rows = await mgr.createCmsRows(
      table.id,
      body.rows.map((row) => {
        const normalizedData = normalizeCmsData(
          row.data,
          fieldMeta,
          db.extraData.locales,
        );
        return shouldPublish(query)
          ? { data: normalizedData, identifier: row.identifier }
          : { draftData: normalizedData, identifier: row.identifier };
      }),
    );
    rows.forEach((row) => {
      req.analytics.track("Create cms row", {
        rowId: row.id,
        tableId: row.tableId,
        tableName: table.name,
        databaseId: table.databaseId,
      });
    });
    return {
      status: 200,
      body: {
        rows: rows.map((row) =>
          toWriteApiCmsRow(row, table.schema, db.extraData.locales),
        ),
      },
    };
  }),
  updateRow: transactionalHandler(async ({ req, params, query, body }) => {
    const mgr = userDbMgr(req);
    const row = await mgr.getCmsRowById(params.rowId);
    const table = await mgr.getCmsTableById(row.tableId);
    const db = await mgr.getCmsDatabaseById(table.databaseId);

    let updatedRow = await mgr.updateCmsRow(row.id, {
      identifier: body.identifier,
      draftData: normalizeCmsData(
        body.data,
        makeFieldMetaMap(table.schema),
        db.extraData.locales,
      ),
    });
    if (shouldPublish(query)) {
      // Publish the merged draft so earlier edits are included.
      updatedRow = await mgr.publishCmsRow(row.id);
    }
    req.analytics.track("Update cms row", {
      rowId: row.id,
      tableId: row.tableId,
      tableName: table.name,
      databaseId: table.databaseId,
    });
    return {
      status: 200,
      body: toWriteApiCmsRow(updatedRow, table.schema, db.extraData.locales),
    };
  }),
  publishRow: transactionalHandler(async ({ req, params }) => {
    const mgr = userDbMgr(req);
    const row = await mgr.publishCmsRow(params.rowId);
    const table = await mgr.getCmsTableById(row.tableId);
    const db = await mgr.getCmsDatabaseById(table.databaseId);
    req.analytics.track("Publish cms row", {
      rowId: row.id,
      tableId: row.tableId,
      tableName: table.name,
      databaseId: table.databaseId,
    });
    return {
      status: 200,
      body: toWriteApiCmsRow(row, table.schema, db.extraData.locales),
    };
  }),
  deleteRow: transactionalHandler(async ({ req, params }) => {
    const mgr = userDbMgr(req);
    const row = await mgr.getCmsRowById(params.rowId);
    req.analytics.track("Delete cms row", {
      rowId: row.id,
      tableId: row.tableId,
      tableName: row.table?.name,
      databaseId: row.table?.databaseId,
    });
    await mgr.deleteCmsRow(params.rowId);
    return { status: 200, body: {} };
  }),
});

function fixLocale(locale: string) {
  return locale === "undefined" ? "" : locale;
}

export function cachePublicCmsRead(
  req: Request,
  res: Response | null,
  next: NextFunction,
) {
  // Instruct cloudfront to cache reads for 1 minute for
  // now to avoid huge spikes.  But we make an exception for
  // when we are requesting the "draft" version, as that should
  // always return the freshest draft data.
  if (req.query.draft !== "1") {
    res?.setHeader("Cache-Control", `max-age=${60}`);
  }
  return next();
}
