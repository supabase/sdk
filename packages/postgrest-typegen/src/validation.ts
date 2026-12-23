/**
 * Opt-in runtime validation of the {@link GeneratorMetadata} contract.
 *
 * Kept apart from `types.ts` so that importing the contract, `introspect()` or
 * the generators never loads ArkType: only a consumer that imports from this
 * module (directly or through the package root) pays for it. `introspect()`
 * does not validate; integrators with a custom producer wrap its result in
 * `parseGeneratorMetadata` themselves.
 */
import { type } from "arktype";

import { GENERATOR_METADATA_VERSION, type GeneratorMetadata } from "./types.ts";

export const postgresColumnSchema = type({
  table_id: "number",
  schema: "string",
  table: "string",
  id: "string",
  ordinal_position: "number",
  name: "string",
  default_value: "unknown",
  data_type: "string",
  format: "string",
  type_schema: "string",
  "domain?": type({ schema: "string", name: "string" }).or("null"),
  is_identity: "boolean",
  identity_generation: "'ALWAYS' | 'BY DEFAULT' | null",
  is_generated: "boolean",
  is_nullable: "boolean",
  is_updatable: "boolean",
  is_unique: "boolean",
  enums: "string[]",
  check: "string | null",
  comment: "string | null",
  "has_default?": "boolean",
});

export const postgresForeignTableSchema = type({
  id: "number",
  schema: "string",
  name: "string",
  comment: "string | null",
  "columns?": postgresColumnSchema.array(),
});

export const postgresFunctionSchema = type({
  id: "number",
  schema: "string",
  name: "string",
  language: "string",
  definition: "string",
  complete_statement: "string",
  args: type({
    mode: "'in' | 'out' | 'inout' | 'variadic' | 'table'",
    name: "string",
    type_id: "number",
    has_default: "boolean | null",
    "is_nullable?": "boolean",
  }).array(),
  argument_types: "string",
  identity_argument_types: "string",
  return_type_id: "number",
  return_type: "string",
  return_type_relation_id: "number | null",
  is_set_returning_function: "boolean",
  prorows: "number | null",
  behavior: "'IMMUTABLE' | 'STABLE' | 'VOLATILE'",
  security_definer: "boolean",
  config_params: type({ "[string]": "string" }).or("null"),
});

export const postgresMaterializedViewSchema = type({
  id: "number",
  schema: "string",
  name: "string",
  is_populated: "boolean",
  comment: "string | null",
  "columns?": postgresColumnSchema.array(),
});

export const postgresPrimaryKeySchema = type({
  schema: "string",
  table_name: "string",
  name: "string",
  table_id: "number",
});

export const postgresRelationshipSchema = type({
  foreign_key_name: "string",
  schema: "string",
  relation: "string",
  columns: "string[]",
  is_one_to_one: "boolean",
  referenced_schema: "string",
  referenced_relation: "string",
  referenced_columns: "string[]",
});

export const postgresSchemaSchema = type({
  id: "number",
  name: "string",
  owner: "string",
});

export const postgresTableSchema = type({
  id: "number",
  schema: "string",
  name: "string",
  rls_enabled: "boolean",
  rls_forced: "boolean",
  replica_identity: "'DEFAULT' | 'INDEX' | 'FULL' | 'NOTHING'",
  bytes: "number",
  size: "string",
  live_rows_estimate: "number",
  dead_rows_estimate: "number",
  comment: "string | null",
  "columns?": postgresColumnSchema.array(),
});

export const postgresTypeSchema = type({
  id: "number",
  name: "string",
  schema: "string",
  format: "string",
  enums: "string[]",
  attributes: type({ name: "string", type_id: "number" }).array(),
  comment: "string | null",
  type_relation_id: "number | null",
  "base_type_id?": "number | null",
});

export const postgresViewSchema = type({
  id: "number",
  schema: "string",
  name: "string",
  is_updatable: "boolean",
  "is_insert_enabled?": "boolean",
  "is_update_enabled?": "boolean",
  comment: "string | null",
  "columns?": postgresColumnSchema.array(),
});

export const rpcTypeReferenceSchema = type({
  type_id: "number",
  format: "string | null",
  type_schema: "string | null",
});

export const rpcFunctionArgSchema = rpcTypeReferenceSchema.merge({
  name: "string",
  mode: "'in' | 'inout' | 'variadic'",
  has_default: "boolean",
  relation_id: "number | null",
});

export const rpcFunctionReturnsSchema = rpcTypeReferenceSchema.merge({
  relation_id: "number | null",
  columns: rpcTypeReferenceSchema
    .merge({
      name: "string",
      "is_nullable?": "boolean",
    })
    .array()
    .or("null"),
});

export const rpcFunctionOverloadSchema = type({
  function_id: "number",
  args: rpcFunctionArgSchema.array(),
  returns: rpcFunctionReturnsSchema,
  is_set_returning: "boolean",
  rows_estimate: "number | null",
  setof_options: type({
    from: "string",
    to: "string",
    "to_schema?": "string",
    is_one_to_one: "boolean",
    is_setof_return: "boolean",
  }).or("null"),
  computed_field_of: "number | null",
  error: "string | null",
});

export const rpcFunctionSchema = type({
  schema: "string",
  name: "string",
  overloads: rpcFunctionOverloadSchema.array(),
});

/**
 * ArkType validator for {@link GeneratorMetadata}. Its inferred type is checked
 * against the interface at compile time, so the two cannot drift.
 */
export const generatorMetadataSchema = type({
  version: `${GENERATOR_METADATA_VERSION}`,
  schemas: postgresSchemaSchema.array(),
  tables: postgresTableSchema.omit("columns").array(),
  foreignTables: postgresForeignTableSchema.omit("columns").array(),
  views: postgresViewSchema.omit("columns").array(),
  materializedViews: postgresMaterializedViewSchema.omit("columns").array(),
  columns: postgresColumnSchema.array(),
  primaryKeys: postgresPrimaryKeySchema.array(),
  relationships: postgresRelationshipSchema.array(),
  functions: postgresFunctionSchema.array(),
  types: postgresTypeSchema.array(),
  "rpcFunctions?": rpcFunctionSchema.array(),
});

/**
 * JSON Schema for {@link generatorMetadataSchema}, published so out-of-process
 * consumers (a generator living in its own SDK repo, not this package) can
 * validate or generate types against the contract without depending on
 * ArkType or this package's TypeScript types.
 */
export const generatorMetadataJsonSchema =
  generatorMetadataSchema.toJsonSchema();

/**
 * Validate an unknown value against the {@link generatorMetadataSchema} and
 * return it typed as {@link GeneratorMetadata}. Throws a `TypeError` with
 * ArkType's human-readable summary if validation fails.
 *
 * ```ts
 * const metadata = parseGeneratorMetadata(await introspect(db));
 * ```
 */
export function parseGeneratorMetadata(data: unknown): GeneratorMetadata {
  const out = generatorMetadataSchema(data);
  if (out instanceof type.errors) {
    throw new TypeError(`Invalid GeneratorMetadata: ${out.summary}`);
  }
  return out;
}
