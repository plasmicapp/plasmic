import { AssetObject, AssetStorage } from "@/wab/server/assets/storage";
import {
  AssetTransformer,
  TransformError,
  TransformResult,
} from "@/wab/server/assets/transform";
import type { AssetOwner, GrantState } from "@/wab/server/db/asset-grants";
import { logger } from "@/wab/server/observability";
import { assetsContract } from "@/wab/shared/api/assets";
import type { AssetId } from "@plasmic-shared/assets/urls";
import type { ServerInferRequest, ServerInferResponses } from "@ts-rest/core";
import { createExpressEndpoints, initServer } from "@ts-rest/express";
import type { Application, Response } from "express-serve-static-core";
import { parse } from "node:querystring";
import { finished } from "node:stream";

export type AssetDeps = {
  grantState: (owner: AssetOwner, id: AssetId) => Promise<GrantState>;
  readAsset: AssetStorage;
  transform: AssetTransformer;
  deadlineMs?: number;
};

const CACHE_CONTROL = "public, max-age=86400, s-maxage=86400";
export const MAX_ASSET_BYTES = 100 * 1024 * 1024;
// Types a browser can run as a document on our host.
const ACTIVE_CONTENT =
  /^\s*(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml)\b/i;

function setOriginalHeaders(res: Response, meta: AssetObject) {
  if (meta.disposition) {
    res.set("Content-Disposition", meta.disposition);
  }
  if (meta.etag) {
    res.set("ETag", meta.etag);
  }
  if (meta.lastModified) {
    res.set("Last-Modified", meta.lastModified.toUTCString());
  }
}

type GetAsset = typeof assetsContract.getAsset;

async function getAsset(
  deps: AssetDeps,
  { params: { assetId }, query }: ServerInferRequest<GetAsset>,
  res: Response,
  signal: AbortSignal,
): Promise<ServerInferResponses<GetAsset>> {
  const { owner, transforms } = query;
  const state = await deps.grantState(owner, assetId);
  signal.throwIfAborted();
  if (state === "missing") {
    return { status: 404, body: undefined };
  }
  const tag =
    "projectId" in owner
      ? `asset-owner-p-${owner.projectId}`
      : `asset-owner-cms-${owner.cmsDatabaseId}`;
  if (state === "blocked") {
    res.set("Cache-Tag", tag);
    res.set("Cache-Control", "public, max-age=300, s-maxage=300");
    return { status: 403, body: undefined };
  }

  const meta = await deps.readAsset(assetId, signal);
  if (signal.aborted || meta.size > MAX_ASSET_BYTES) {
    meta.body.destroy();
    signal.throwIfAborted();
    return { status: 413, body: undefined };
  }

  let result: TransformResult = meta;
  if (transforms && /^image\/(?!svg)/i.test(meta.contentType)) {
    meta.body.destroy();
    result = await deps.transform(assetId, transforms, signal);
    if (signal.aborted) {
      result.body.destroy();
      signal.throwIfAborted();
    }
  } else {
    setOriginalHeaders(res, meta);
  }
  res.set("Content-Type", result.contentType);
  if (ACTIVE_CONTENT.test(result.contentType)) {
    res.set("Content-Security-Policy", "sandbox");
  }
  if (result.size !== undefined) {
    res.set("Content-Length", String(result.size));
  }
  res.set("Cache-Tag", tag);
  res.set("Cache-Control", CACHE_CONTROL);
  // ts-rest calls pipe() after we return. A failure on either side must close the other.
  res.once("close", () => result.body.destroy());
  finished(result.body, (error) => {
    if (error && !res.destroyed) {
      logger.error("Asset stream failed", { error });
      res.destroy(error);
    }
  });
  res.flushHeaders();
  return { status: 200, body: result.body };
}

// The response can outlive the ts-rest handler while the body streams.
function requestDeadline(res: Response, ms = 60_000) {
  const controller = new AbortController();
  const deadline = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => {
      const error = new Error("Asset service request timed out");
      controller.abort(error);
      if (res.headersSent) {
        logger.error("Asset stream timed out", { error });
        res.destroy(error);
      }
      reject(error);
    }, ms);
    res.once("close", () => {
      clearTimeout(timer);
      controller.abort();
    });
  });
  return { signal: controller.signal, deadline };
}

export function addAssetRoutes(app: Application, deps: AssetDeps) {
  // Keep duplicate values and unknown keys visible to the contract.
  app.set("query parser", (s: string) => parse(s, "&", "=", { maxKeys: 0 }));
  app.enable("strict routing");
  app.enable("case sensitive routing");
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("Access-Control-Allow-Origin", "*");
    res.set("X-Content-Type-Options", "nosniff");
    // Reject encoded paths before Express decodes the route parameter.
    if (req.path.includes("%")) {
      res.status(404).end();
      return;
    }
    next();
  });

  app.options(assetsContract.getAsset.path, (_req, res) => {
    res.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.set(
      "Access-Control-Allow-Headers",
      "Range, If-None-Match, If-Modified-Since, If-Range",
    );
    res.status(204).end();
  });

  const router = initServer().router(assetsContract, {
    getAsset: async (request) => {
      const { res } = request;
      res.set(
        "Access-Control-Expose-Headers",
        "Content-Length, Content-Range, ETag, Last-Modified, Content-Disposition",
      );
      const { signal, deadline } = requestDeadline(res, deps.deadlineMs);
      try {
        return await Promise.race([
          getAsset(deps, request, res, signal),
          deadline,
        ]);
      } catch (error) {
        if (
          (error instanceof Error && error.name === "NoSuchKey") ||
          (error instanceof TransformError && error.status === 404)
        ) {
          return { status: 404, body: undefined };
        }
        if (!res.destroyed) {
          logger.error("Asset service request failed", { error });
        }
        return { status: 503, body: undefined };
      }
    },
  });
  createExpressEndpoints(assetsContract, router, app, {
    requestValidationErrorHandler: (_error, _req, res) => res.status(404).end(),
  });
  app.use((_req, res) => res.status(404).end());
}
