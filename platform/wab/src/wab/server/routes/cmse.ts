import { toTagged } from "@/wab/commons/types";
import { uploadDataUriToS3 } from "@/wab/server/cdn/images";
import { DbMgr } from "@/wab/server/db/DbMgr";
import { CmsDatabase } from "@/wab/server/entities/Entities";
import { getImageSize, isImageSupported } from "@/wab/server/image/metadata";
import { transactionalHandler, userDbMgr } from "@/wab/server/routes/util";
import { mkApiWorkspaces } from "@/wab/server/routes/workspaces";
import { triggerWebhookOnly } from "@/wab/server/trigger-webhooks";
import { traverseSchemaFields } from "@/wab/server/util/cms-util";
import { BadRequestError } from "@/wab/shared/ApiErrors/errors";
import {
  ApiCmsDatabase,
  ApiCmsDatabaseMeta,
  ApiCmseRow,
  ApiCreateCmsRowsResponse,
  CmsDatabaseId,
  CmsRowData,
  CmsRowId,
  CmsRowRevisionId,
  CmsTableId,
  CmsUploadedFile,
  ListCmsDatabasesMetaResponse,
  TeamId,
  WorkspaceId,
} from "@/wab/shared/ApiSchema";
import { cmsEditorTablesContract } from "@/wab/shared/api/cms";
import { ensureArray, ensureString, ensureType } from "@/wab/shared/common";
import { initServer } from "@ts-rest/express";
import { UploadedFile } from "express-fileupload";
import { Request, Response } from "express-serve-static-core";
import { flatten, mapValues, pick } from "lodash";

export async function listDatabases(req: Request, res: Response) {
  if (req.query.workspaceId) {
    const workspaceId = req.query.workspaceId as WorkspaceId;
    const mgr = userDbMgr(req);
    const databases = await mgr.listCmsDatabases(workspaceId as WorkspaceId);
    res.json({ databases: await makeApiDatabases(mgr, databases) });
  } else if (req.query.teamId) {
    const teamId = req.query.teamId as TeamId;
    const mgr = userDbMgr(req);
    const workspaces = await mgr.getAffiliatedWorkspaces(teamId);
    const databases = flatten(
      await Promise.all(
        workspaces.map(async (w) => await mgr.listCmsDatabases(w.id)),
      ),
    );
    res.json({ databases: await makeApiDatabases(mgr, databases) });
  } else {
    throw new BadRequestError(
      "Can only fetch databases for a specific workspace",
    );
  }
}

export async function getCmsDatabaseAndSecretTokenById(
  req: Request,
  res: Response,
) {
  const databaseId = req.params.dbId;
  const includeArchived = req.query.includeArchived as boolean | undefined;
  const mgr = userDbMgr(req);
  const database = await mgr.getCmsDatabaseAndSecretTokenById(
    databaseId as CmsDatabaseId,
  );
  res.json(await makeApiDatabase(mgr, database, includeArchived));
}

export async function getDatabaseMeta(req: Request, res: Response) {
  const databaseId = req.params.dbId;
  const mgr = userDbMgr(req);
  const database = await mgr.getCmsDatabaseById(databaseId as CmsDatabaseId);
  res.json(
    ensureType<ApiCmsDatabaseMeta>(pick(database, "id", "name", "publicToken")),
  );
}

export async function listDatabasesMeta(req: Request, res: Response) {
  const mgr = userDbMgr(req);
  const workspaces = await mgr.getAffiliatedWorkspaces();
  const apiWorkspaces = await mkApiWorkspaces(mgr, workspaces);
  const data = await Promise.all(
    workspaces.map(async (workspace, i) => {
      return {
        workspace: apiWorkspaces[i],
        databases: await mgr.listCmsDatabases(workspace.id),
      };
    }),
  );
  res.json(ensureType<ListCmsDatabasesMetaResponse>(data));
}

export async function updateDatabase(req: Request, res: Response) {
  const databaseId = req.params.dbId;
  const mgr = userDbMgr(req);
  const database = await mgr.updateCmsDatabaseById(
    databaseId as CmsDatabaseId,
    req.body,
  );
  req.analytics.track("Update cms database", {
    workspaceId: database.workspaceId,
    databaseName: database.name,
    databaseId: database.id as CmsDatabaseId,
  });
  res.json(await makeApiDatabase(mgr, database));
}

export async function deleteDatabase(req: Request, res: Response) {
  const databaseId = req.params.dbId;
  const mgr = userDbMgr(req);
  const db = await mgr.getCmsDatabaseById(databaseId as CmsDatabaseId);
  req.analytics.track("Delete cms database", {
    workspaceId: db.workspaceId,
    databaseName: db.name,
    databaseId: db.id as CmsDatabaseId,
  });
  await mgr.deleteCmsDatabase(databaseId as CmsDatabaseId);
  res.json({});
}

export async function makeApiDatabases(mgr: DbMgr, databases: CmsDatabase[]) {
  return await Promise.all(databases.map(async (d) => makeApiDatabase(mgr, d)));
}

export async function makeApiDatabase(
  mgr: DbMgr,
  database: CmsDatabase,
  includeArchived: boolean = false,
): Promise<ApiCmsDatabase> {
  const tables = await mgr.listCmsTables(database.id, includeArchived);
  // Older API-created fields can omit defaults required when resaving the schema.
  for (const table of tables) {
    traverseSchemaFields(table.schema.fields, (field) => {
      field.defaultValueByLocale ??= {};
    });
  }
  return {
    // eslint-disable-next-line @typescript-eslint/no-misused-spread -- flattens the entity into the API response
    ...database,
    tables,
  };
}

export async function createDatabase(req: Request, res: Response) {
  const name = ensureString(req.body.name);
  const workspaceId = ensureString(req.body.workspaceId);
  const mgr = userDbMgr(req);
  const db = await mgr.createCmsDatabase({
    name,
    workspaceId: workspaceId as WorkspaceId,
  });
  req.analytics.track("Create cms database", {
    workspaceId: workspaceId as WorkspaceId,
    databaseName: name,
    databaseId: db.id as CmsDatabaseId,
  });
  res.json(await makeApiDatabase(mgr, db));
}

export async function cloneDatabase(req: Request, res: Response) {
  const databaseId: CmsDatabaseId = toTagged(req.params.dbId);
  const databaseName = req.body.name as string;

  const mgr = userDbMgr(req);
  const newDb = await mgr.cloneCmsDatabase(databaseId, databaseName);
  const updatedDb = await mgr.getCmsDatabaseById(newDb.id);
  res.json(await makeApiDatabase(mgr, updatedDb));
}

const s = initServer();
export const cmsEditorTablesServer = s.router(cmsEditorTablesContract, {
  createTable: transactionalHandler(async ({ req, params, body }) => {
    const { name, identifier, schema } = body;
    const mgr = userDbMgr(req);
    const table = await mgr.createCmsTable({
      name,
      identifier,
      databaseId: params.dbId,
      schema,
    });
    req.analytics.track("Create cms table", {
      tableId: table.id,
      tableName: name,
      databaseId: params.dbId,
    });
    return { status: 200, body: table };
  }),
  updateTable: transactionalHandler(async ({ req, params, body }) => {
    const mgr = userDbMgr(req);
    const table = await mgr.updateCmsTable(params.tableId, body);
    req.analytics.track("Update cms table", {
      tableId: table.id,
      tableName: table.name,
      databaseId: table.databaseId,
    });
    return { status: 200, body: table };
  }),
  deleteTable: transactionalHandler(async ({ req, params }) => {
    const mgr = userDbMgr(req);
    const table = await mgr.getCmsTableById(params.tableId);
    req.analytics.track("Delete cms table", {
      tableId: table.id,
      tableName: table.name,
      databaseId: table.databaseId,
    });
    await mgr.deleteCmsTable(params.tableId);
    return { status: 200, body: {} };
  }),
});

export async function listRows(req: Request, res: Response) {
  const mgr = userDbMgr(req);
  const rows = await mgr.queryCmsRows(
    req.params.tableId as CmsTableId,
    {
      limit: 5000,
    },
    { useDraft: true },
  );
  const fields = ensureArray(req.query.fields ?? []) as string[];
  if (fields && fields.length > 0) {
    const projectedRows = projectRows(rows, fields);
    res.json({ rows: projectedRows });
  } else {
    res.json({ rows });
  }
}

function projectRows(rows: ApiCmseRow[], fields: string[]) {
  return rows.map((row) => ({
    ...row,
    data: row.data ? projectRowData(row.data, fields) : row.data,
    draftData: row.draftData
      ? projectRowData(row.draftData, fields)
      : row.draftData,
  }));
}

function projectRowData(data: CmsRowData, fields: string[]) {
  return mapValues(data, (langData) => pick(langData, ...fields));
}

export async function deleteRow(req: Request, res: Response) {
  const mgr = userDbMgr(req);
  const row = await mgr.getCmsRowById(req.params.rowId as CmsRowId);
  req.analytics.track("Delete cms row", {
    rowId: row.id as CmsRowId,
    tableId: row.tableId,
    tableName: row.table?.name,
    databaseId: row.table?.databaseId,
  });
  await mgr.deleteCmsRow(req.params.rowId as CmsRowId);
  res.json({});
}

export async function cloneRow(req: Request, res: Response) {
  const mgr = userDbMgr(req);
  const row = await mgr.getCmsRowById(req.params.rowId as CmsRowId);
  req.analytics.track("Clone cms row", {
    rowId: row.id as CmsRowId,
    tableId: row.tableId,
    tableName: row.table?.name,
    databaseId: row.table?.databaseId,
  });
  const clonedRow = await mgr.cloneCmsRow(
    row.tableId as CmsTableId,
    req.params.rowId as CmsRowId,
    req.body,
  );
  res.json(clonedRow);
}

export async function checkUniqueFields(req: Request, res: Response) {
  const mgr = userDbMgr(req);
  const uniqueFields = await mgr.checkUniqueFields(
    req.params.tableId as CmsTableId,
    req.body,
  );
  res.json(uniqueFields);
}

export async function updateRow(req: Request, res: Response) {
  const mgr = userDbMgr(req);
  const row = await mgr.updateCmsRow(req.params.rowId as CmsRowId, req.body);
  req.analytics.track("Update cms row", {
    rowId: row.id as CmsRowId,
    tableId: row.tableId,
    tableName: row.table?.name,
    databaseId: row.table?.databaseId,
  });
  res.json(row);
}

export async function triggerTableWebhooks(req: Request, res: Response) {
  const event = req.query.event as string;
  const mgr = userDbMgr(req);
  const table = await mgr.getCmsTableById(req.params.tableId as CmsTableId);
  const webhooks = table.settings?.webhooks?.filter(
    (hook) => hook.event === event,
  );
  if (webhooks && webhooks.length > 0) {
    const responses = await Promise.all(
      webhooks.map((hook) => triggerWebhookOnly(hook)),
    );
    res.json({ responses });
  } else {
    res.json({ responses: [] });
  }
}

export async function createRows(req: Request, res: Response) {
  const mgr = userDbMgr(req);
  const rows = await mgr.createCmsRows(
    req.params.tableId as CmsTableId,
    req.body.rows,
  );
  rows.forEach((row) => {
    req.analytics.track("Create cms row", {
      rowId: row.id as CmsRowId,
      tableId: row.tableId,
      tableName: row.table?.name,
      databaseId: row.table?.databaseId,
    });
  });
  res.json(ensureType<ApiCreateCmsRowsResponse>({ rows: rows }));
}

export async function getRow(req: Request, res: Response) {
  const mgr = userDbMgr(req);
  const row = await mgr.getCmsRowById(req.params.rowId as CmsRowId);
  res.json(row);
}

export async function listRowRevisions(req: Request, res: Response) {
  const mgr = userDbMgr(req);
  const revisions = await mgr.listCmsRowRevisionsByRowId(
    req.params.rowId as CmsRowId,
  );
  res.json({ revisions });
}

export async function getRowRevision(req: Request, res: Response) {
  const mgr = userDbMgr(req);
  const revision = await mgr.getCmsRowRevisionById(
    req.params.revId as CmsRowRevisionId,
  );
  res.json({ revision });
}

function mkDataUri(mime: string, charset: string, data: Buffer) {
  const encodedData = data.toString("base64");
  return `data:${mime};charset=${charset};base64,${encodedData}`;
}

async function upload(file: UploadedFile): Promise<CmsUploadedFile> {
  let size: { width: number; height: number } | undefined;
  if (isImageSupported(file.mimetype)) {
    try {
      size = await getImageSize(file.data);
    } catch (e) {
      throw new BadRequestError(
        `Could not read image ${file.name}: ${e.message}`,
      );
    }
  }

  const dataUri = mkDataUri(file.mimetype, file.encoding, file.data);
  const result = await uploadDataUriToS3(dataUri, { imageOnly: false });
  if (result.isErr()) {
    throw result.error;
  }

  const imageMeta =
    size?.width && size?.height
      ? { width: size.width, height: size.height }
      : undefined;

  return {
    name: file.name,
    url: result.value,
    mimetype: file.mimetype,
    size: file.size,
    imageMeta,
  };
}

export async function cmsFileUpload(req: Request, res: Response) {
  if (!req.files || Object.keys(req.files).length === 0) {
    res.status(400).send("No files were uploaded.");
    return;
  }

  const promises = Promise.all(
    Object.entries(req.files).flatMap(([_, files]) =>
      Array.isArray(files) ? files.map((f) => upload(f)) : [upload(files)],
    ),
  );
  const files = ensureType<CmsUploadedFile[]>(await promises);

  res.json({ files });
}
