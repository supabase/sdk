import {
  GENERATOR_METADATA_VERSION,
  type GeneratorMetadata,
} from "../types.ts";
import { resolveRpcFunctions } from "../rpc.ts";
import { normalizeRows } from "./normalize.ts";
import { listRelationships } from "./relationships.ts";
import { COLUMNS_SQL } from "./sql/columns.sql.ts";
import { FOREIGN_TABLES_SQL } from "./sql/foreign_tables.sql.ts";
import { FUNCTION_RESULTS_SQL } from "./sql/function_results.sql.ts";
import { FUNCTIONS_SQL } from "./sql/functions.sql.ts";
import { DEFAULT_SYSTEM_SCHEMAS, filterByList } from "./sql/helpers.ts";
import { MATERIALIZED_VIEWS_SQL } from "./sql/materialized_views.sql.ts";
import { PRIMARY_KEYS_SQL } from "./sql/primary_keys.sql.ts";
import { SCHEMAS_SQL } from "./sql/schemas.sql.ts";
import { TABLES_SQL } from "./sql/table.sql.ts";
import { TYPES_SQL } from "./sql/types.sql.ts";
import { VIEW_DEFINITIONS_SQL } from "./sql/view_definitions.sql.ts";
import { VIEWS_SQL } from "./sql/views.sql.ts";
import { applyFunctionResultNullability } from "./function-result-nullability.ts";
import { applyViewColumnNullability } from "./view-nullability.ts";
import { applyColumnDefaults } from "./column-defaults.ts";

/**
 * Minimal structural database interface. `pg.Pool` / `pg.Client` satisfy it,
 * as do Bun and other drivers. postgres-meta injects its forked-pg pool here,
 * keeping its own error handling on its side of the boundary. Errors throw;
 * callers adapt.
 */
export interface Queryable {
  query(sql: string): Promise<{ rows: any[] }>;
}

export interface IntrospectOptions {
  includedSchemas?: string[];
  excludedSchemas?: string[];
  /**
   * PostgREST's `db-extra-search-path` schemas. A view in a generated schema
   * that selects from a view in one of them keeps the relationships of the
   * underlying tables, as in PostgREST. Nothing in these schemas is generated.
   */
  extraSearchPath?: string[];
}

/**
 * Introspect a database into the `GeneratorMetadata` contract.
 *
 * Port of `getGeneratorMetadata` from `postgres-meta/src/lib/generators.ts`.
 * Instead of going through the `PostgresMeta*` manager classes, it calls the
 * ported SQL builders directly with the single option combination the
 * generator path uses, then applies the int8 `normalize` coercion so output is
 * identical regardless of driver. Connection lifecycle is the caller's
 * responsibility — unlike `getGeneratorMetadata`, this does not end the pool.
 */
export async function introspect(
  db: Queryable,
  opts: IntrospectOptions = {},
): Promise<GeneratorMetadata> {
  // Most queries exclude the system schemas by default; foreign tables and
  // materialized views do not (matching the respective manager `list()` calls).
  const systemExcludingFilter = filterByList(
    opts.includedSchemas,
    opts.excludedSchemas,
    DEFAULT_SYSTEM_SCHEMAS,
  );
  const plainFilter = filterByList(opts.includedSchemas, opts.excludedSchemas);

  const queryRows = async (sql: string) =>
    normalizeRows((await db.query(sql)).rows);

  // Issued concurrently, matching postgres-meta's CLI path which ran its nine
  // introspection queries under Promise.all. A pooled Queryable runs them in
  // parallel; a single-connection one pipelines them, which is no worse than
  // awaiting each in turn.
  const [
    schemas,
    tables,
    foreignTables,
    views,
    materializedViews,
    columns,
    primaryKeys,
    relationships,
    functions,
    types,
    viewDefinitions,
    functionResults,
  ] = await Promise.all([
    queryRows(SCHEMAS_SQL({ schemaFilter: systemExcludingFilter })),
    queryRows(TABLES_SQL({ schemaFilter: systemExcludingFilter })),
    queryRows(FOREIGN_TABLES_SQL({ schemaFilter: plainFilter })),
    queryRows(VIEWS_SQL({ schemaFilter: systemExcludingFilter })),
    queryRows(MATERIALIZED_VIEWS_SQL({ schemaFilter: plainFilter })),
    queryRows(COLUMNS_SQL({ schemaFilter: systemExcludingFilter })),
    queryRows(PRIMARY_KEYS_SQL({ schemaFilter: systemExcludingFilter })),
    listRelationships(db, systemExcludingFilter, opts.extraSearchPath),
    queryRows(FUNCTIONS_SQL({ schemaFilter: systemExcludingFilter })),
    queryRows(TYPES_SQL),
    queryRows(VIEW_DEFINITIONS_SQL({ schemaFilter: systemExcludingFilter })),
    queryRows(FUNCTION_RESULTS_SQL({ schemaFilter: systemExcludingFilter })),
  ]);

  const metadata = {
    version: GENERATOR_METADATA_VERSION,
    schemas,
    tables,
    foreignTables,
    views,
    materializedViews,
    columns: applyColumnDefaults(
      applyViewColumnNullability(columns, viewDefinitions),
    ),
    primaryKeys,
    relationships,
    functions: applyFunctionResultNullability(
      functions.filter(
        ({ return_type }) =>
          !["trigger", "event_trigger"].includes(return_type),
      ),
      functionResults,
      viewDefinitions,
    ),
    types,
  } as GeneratorMetadata;
  return { ...metadata, rpcFunctions: resolveRpcFunctions(metadata) };
}
