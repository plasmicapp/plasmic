import "@/wab/server/observability/setup";
import { addAssetRoutes } from "@/wab/server/assets/handler";
import { makeAssetStorage } from "@/wab/server/assets/storage";
import { makeAssetTransformer } from "@/wab/server/assets/transform";
import { parseConfigFromEnv } from "@/wab/server/config";
import { ensureDbConnection } from "@/wab/server/db/DbCon";
import { getAssetGrantState } from "@/wab/server/db/asset-grants";
import { runExpressApp } from "@/wab/server/server-common";
import { ensure, spawn } from "@/wab/shared/common";
import express from "express";

async function main() {
  const config = parseConfigFromEnv();
  const db = await ensureDbConnection(config.databaseUri, "default", {
    maxConnections: 20,
    useEnvPassword: true,
  });
  const app = express();
  app.set("port", process.env.BACKEND_PORT || 3011);
  app.set("name", "assets");
  app.disable("x-powered-by");
  addAssetRoutes(app, {
    grantState: (owner, id) => getAssetGrantState(db.manager, owner, id),
    readAsset: makeAssetStorage(
      ensure(
        process.env.SITE_ASSETS_BUCKET2,
        "SITE_ASSETS_BUCKET2 is required",
      ),
    ),
    transform: makeAssetTransformer(
      ensure(
        process.env.IMG_OPTIMIZER_INTERNAL_ORIGIN,
        "IMG_OPTIMIZER_INTERNAL_ORIGIN is required",
      ),
    ),
  });
  return runExpressApp(app, config);
}

if (require.main === module) {
  spawn(main());
}
