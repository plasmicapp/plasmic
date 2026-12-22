import { BadRequestError } from "@/wab/shared/ApiErrors/errors";
import { DATA_SOURCE_LOWER } from "@/wab/shared/Labels";
import { ensure } from "@/wab/shared/common";
import { DataSourceMeta } from "@/wab/shared/data-sources-meta/data-sources";
import {
  GRAPHQL_META,
  GraphqlDataSource,
} from "@/wab/shared/data-sources-meta/graphql-meta";
import {
  HTTP_META,
  HttpDataSource,
} from "@/wab/shared/data-sources-meta/http-meta";
import {
  POSTGRES_META,
  PostgresDataSource,
  QueryBuilderPostgresConfig,
} from "@/wab/shared/data-sources-meta/postgres-meta";
import {
  SUPABASE_META,
  SupabaseDataSource,
} from "@/wab/shared/data-sources-meta/supabase-meta";
import {
  ZAPIER_META,
  ZapierDataSource,
} from "@/wab/shared/data-sources-meta/zapier-meta";
import { DEVFLAGS } from "@/wab/shared/devflags";
import { Config } from "@react-awesome-query-builder/antd";

export type GenericDataSource =
  | HttpDataSource
  | GraphqlDataSource
  | SupabaseDataSource
  | PostgresDataSource
  | ZapierDataSource;

const DATA_SOURCE_METAS = {
  http: HTTP_META,
  graphql: GRAPHQL_META,
  supabase: SUPABASE_META,
  postgres: POSTGRES_META,
  zapier: ZAPIER_META,
} as const;

export type DataSourceType = keyof typeof DATA_SOURCE_METAS;

export function getDataSourceMeta(type: string): DataSourceMeta {
  const meta = tryGetDataSourceMeta(type);
  if (!meta) {
    throw new BadRequestError(`Unsupported ${DATA_SOURCE_LOWER} type ${type}`);
  }
  return meta;
}

export function isSupportedDataSourceType(
  type: string,
): type is DataSourceType {
  return tryGetDataSourceMeta(type) !== undefined;
}

/** For callers that can carry on without knowing the type, e.g. a stale tab. */
export function tryGetDataSourceMeta(type: string): DataSourceMeta | undefined {
  return DATA_SOURCE_METAS[type];
}

export function getAllPublicDataSourceMetas() {
  return getAllDataSourceMetas().filter(
    (meta) => !DEVFLAGS.hiddenDataSources.includes(meta.id),
  );
}

export function getAllDataSourceMetas() {
  return Object.values(DATA_SOURCE_METAS);
}

export function getAllDataSourceTypes() {
  return getAllDataSourceMetas().map((s) => s.id);
}

export const DATA_SOURCE_QUERY_BUILDER_CONFIG = {
  postgres: QueryBuilderPostgresConfig,
};

export function getDataSourceQueryBuilderConfig(type: string): Config {
  return ensure(
    DATA_SOURCE_QUERY_BUILDER_CONFIG[type],
    () => `Unexpected ${DATA_SOURCE_LOWER} type ${type}`,
  );
}
