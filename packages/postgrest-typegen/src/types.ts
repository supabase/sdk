/**
 * Public metadata contract for type generation.
 *
 * Plain declarations with no runtime dependency, served on their own as
 * `@supabase/postgrest-typegen/types`, so a consumer that only needs the
 * contract, or never validates, does not load ArkType. The shapes match
 * postgres-meta's `src/lib/types.ts` apart from the documented extensions
 * (`has_default` may be `null`, the view write flags, `rpcFunctions`), and the
 * ArkType validator in `validation.ts` is checked against them at compile time.
 *
 * `GeneratorMetadata` is the pluggable contract: the SQL introspector is the
 * default producer, but any source able to produce this shape can feed the
 * language generators.
 */

export type PostgresColumn = {
  table_id: number;
  schema: string;
  table: string;
  /** `<table_id>.<ordinal_position>` */
  id: string;
  ordinal_position: number;
  name: string;
  default_value: unknown;
  data_type: string;
  format: string;
  /**
   * Schema owning `format`'s type. Bare enum/composite/domain names are
   * ambiguous across schemas (two schemas can each define an enum named
   * `mood`); this disambiguates without changing `format` itself.
   */
  type_schema: string;
  /**
   * The domain the column is typed as, or for an array of a domain the
   * element's domain. `null` when the column is neither. Absent from
   * documents produced before it was added, which reads as `null`.
   */
  domain?: { schema: string; name: string } | null;
  is_identity: boolean;
  identity_generation: "ALWAYS" | "BY DEFAULT" | null;
  is_generated: boolean;
  is_nullable: boolean;
  is_updatable: boolean;
  is_unique: boolean;
  enums: string[];
  check: string | null;
  comment: string | null;
  /**
   * `true` when an insert may leave the column out because the database fills
   * it: the column has a `DEFAULT` (`default_value` is not `null`), or a line
   * of its comment is `@hasDefault`, for a column that a `BEFORE INSERT`
   * trigger fills. On a view column it reflects only that column's own
   * `DEFAULT` and directive: whether a writable view's insert type leaves its
   * other columns out is the generator's call (the bundled TypeScript
   * generator makes every view `Insert` field optional). Absent from
   * documents produced before it was added; a consumer then reads
   * `default_value !== null`.
   */
  has_default?: boolean;
};

export type PostgresForeignTable = {
  id: number;
  schema: string;
  name: string;
  comment: string | null;
  columns?: PostgresColumn[];
};

export type PostgresFunction = {
  id: number;
  schema: string;
  name: string;
  language: string;
  definition: string;
  complete_statement: string;
  args: {
    mode: "in" | "out" | "inout" | "variadic" | "table";
    name: string;
    type_id: number;
    /**
     * `null` for the OUT columns of RETURNS TABLE / OUT-arg functions: the
     * introspection SQL sizes `arg_has_defaults` from the input-arg count
     * while `arg_modes`/`arg_types` include output args, so the trailing rows
     * are padded with NULL. postgres-meta types this as a plain boolean, but
     * the contract has to describe what `introspect()` actually emits.
     */
    has_default: boolean | null;
    /**
     * Set on the `table` arguments, the columns of a `RETURNS TABLE` result:
     * `false` when the column can never be null. Absent from documents
     * produced before it was added, which read as `true`.
     */
    is_nullable?: boolean;
  }[];
  argument_types: string;
  identity_argument_types: string;
  return_type_id: number;
  return_type: string;
  return_type_relation_id: number | null;
  is_set_returning_function: boolean;
  prorows: number | null;
  behavior: "IMMUTABLE" | "STABLE" | "VOLATILE";
  security_definer: boolean;
  config_params: Record<string, string> | null;
};

export type PostgresMaterializedView = {
  id: number;
  schema: string;
  name: string;
  is_populated: boolean;
  comment: string | null;
  columns?: PostgresColumn[];
};

export type PostgresPrimaryKey = {
  schema: string;
  table_name: string;
  name: string;
  table_id: number;
};

export type PostgresRelationship = {
  foreign_key_name: string;
  schema: string;
  relation: string;
  columns: string[];
  is_one_to_one: boolean;
  referenced_schema: string;
  referenced_relation: string;
  referenced_columns: string[];
};

export type PostgresSchema = {
  id: number;
  name: string;
  owner: string;
};

export type PostgresTable = {
  id: number;
  schema: string;
  name: string;
  rls_enabled: boolean;
  rls_forced: boolean;
  replica_identity: "DEFAULT" | "INDEX" | "FULL" | "NOTHING";
  bytes: number;
  size: string;
  live_rows_estimate: number;
  dead_rows_estimate: number;
  comment: string | null;
  columns?: PostgresColumn[];
};

export type PostgresType = {
  id: number;
  name: string;
  schema: string;
  format: string;
  enums: string[];
  attributes: { name: string; type_id: number }[];
  comment: string | null;
  type_relation_id: number | null;
  /**
   * The `types` entry a generator resolves this type to. For a domain it is
   * the first base type that is not itself a domain, and for an array of a
   * domain it is the array type of that base. A base that is an array of a
   * domain resolves the same way. `null` for every other type, including an
   * array of a domain over an array, whose elements are arrays themselves.
   * Optional because version 1 documents predating the field are still
   * valid; a consumer treats a missing value as `null`.
   */
  base_type_id?: number | null;
};

export type PostgresView = {
  id: number;
  schema: string;
  name: string;
  is_updatable: boolean;
  /**
   * Whether INSERT works through this view: auto-updatable per
   * `pg_relation_is_updatable`, or made insertable by an INSTEAD OF INSERT
   * trigger or an unconditional INSTEAD rule. Tracked separately from
   * `is_updatable` (which mirrors `information_schema.views` and ignores
   * triggers). Optional because version 1 metadata predating this field is
   * still valid; consumers fall back to `is_updatable` when absent.
   */
  is_insert_enabled?: boolean;
  /** Same as `is_insert_enabled`, for UPDATE. */
  is_update_enabled?: boolean;
  comment: string | null;
  columns?: PostgresColumn[];
};

/**
 * A reference to a `types` entry by id. `format` is the `name` (the same
 * spelling `PostgresColumn.format` uses, `_` prefixed for arrays) and
 * `type_schema` the schema of the type `base_type_id` names, or of the type
 * itself when that is `null`; both are `null` when the type is not in
 * `types`, which never happens in a document produced by `introspect()`.
 */
export type RpcTypeReference = {
  type_id: number;
  format: string | null;
  type_schema: string | null;
};

export type RpcFunctionArg = {
  type_id: number;
  format: string | null;
  type_schema: string | null;
  /** Empty for an unnamed parameter. */
  name: string;
  mode: "in" | "inout" | "variadic";
  has_default: boolean;
  /**
   * The relation whose row type this parameter has, when that relation is in
   * the metadata. A caller passes such a parameter as a row object.
   */
  relation_id: number | null;
};

export type RpcFunctionReturns = {
  type_id: number;
  format: string | null;
  type_schema: string | null;
  /**
   * The relation whose rows the function returns, when that relation is in
   * the metadata; the row shape is the relation's `columns`.
   */
  relation_id: number | null;
  /**
   * The columns of a `RETURNS TABLE (…)` result, in name order; `null` for
   * every other return type, including a record built from `OUT` parameters.
   */
  columns: RpcFunctionReturnColumn[] | null;
};

export type RpcFunctionReturnColumn = {
  type_id: number;
  format: string | null;
  type_schema: string | null;
  name: string;
  /**
   * `false` when the column can never be null: the last statement of a
   * `BEGIN ATOMIC` body proves it, or a `@notNull` line of the function
   * comment names it. Absent from documents produced before it was added,
   * which read as `true`.
   */
  is_nullable?: boolean;
};

export type RpcFunctionOverload = {
  /** The `functions` entry this overload was resolved from. */
  function_id: number;
  /** The input parameters (`in`, `inout` and `variadic`), in name order. */
  args: RpcFunctionArg[];
  returns: RpcFunctionReturns;
  /** `true` when the response is an array of rows or values. */
  is_set_returning: boolean;
  /** The planner's `ROWS` estimate of a set-returning function, else `null`. */
  rows_estimate: number | null;
  /**
   * Present when the result can be embedded and sub-selected like a relation.
   * `to` names the relation (or composite type) whose rows come back, `from`
   * the relation a sole row-typed parameter embeds from, or `*` when the
   * function is called directly. `is_one_to_one` is `true` when at most one
   * row comes back, so a client may unwrap the array. `is_setof_return`
   * mirrors `is_set_returning`. `to_schema` is present only when the relation
   * lives in another schema than the function: `to` stays the bare name, which
   * clients that predate `to_schema` read in the function's schema.
   */
  setof_options: {
    from: string;
    to: string;
    to_schema?: string;
    is_one_to_one: boolean;
    is_setof_return: boolean;
  } | null;
  /**
   * The relation this function is a computed field of: its sole input
   * parameter has that relation's row type, the relation is in the function's
   * schema, and no column of the relation shares the function's name. Such a
   * function is selectable as a nullable column of the relation.
   */
  computed_field_of: number | null;
  /**
   * Why PostgREST cannot resolve a call to this overload, when it cannot: the
   * function conflicts with another overload, or its sole parameter is an
   * unnamed row, which PostgREST never matches under `/rpc` (the function is
   * a computed field or computed relationship, reached by embedding).
   * Generators surface the message instead of a callable signature.
   */
  error: string | null;
};

/**
 * A function PostgREST exposes under `/rpc`, with its overloads resolved.
 * Produced by `resolveRpcFunctions` from the raw `functions` collection.
 */
export type RpcFunction = {
  schema: string;
  name: string;
  /** Ordered by argument list, then by return type. Never empty. */
  overloads: RpcFunctionOverload[];
};

/**
 * Bumped whenever `GeneratorMetadata`'s shape changes in a way a consumer
 * should branch on. Out-of-process consumers (a generator in another
 * language's SDK repo, fed JSON over a process boundary) only see the
 * serialized document, so a shape change is otherwise undetectable until
 * something breaks at read time.
 */
export const GENERATOR_METADATA_VERSION = 1;

/**
 * The complete set of introspected metadata required to generate types.
 * Produced by `introspect()` (the default SQL-based producer) or any other
 * source able to satisfy this shape. The table-like collections drop the
 * optional `columns` field; columns are carried separately on `columns`.
 */
export type GeneratorMetadata = {
  version: typeof GENERATOR_METADATA_VERSION;
  schemas: PostgresSchema[];
  tables: Omit<PostgresTable, "columns">[];
  foreignTables: Omit<PostgresForeignTable, "columns">[];
  views: Omit<PostgresView, "columns">[];
  materializedViews: Omit<PostgresMaterializedView, "columns">[];
  columns: PostgresColumn[];
  primaryKeys: PostgresPrimaryKey[];
  relationships: PostgresRelationship[];
  functions: PostgresFunction[];
  types: PostgresType[];
  /**
   * The PostgREST view of `functions`: which are callable through `/rpc`, how
   * their overloads group and what a call returns. Derived from the other
   * collections by `resolveRpcFunctions`, which `introspect()` runs. Optional
   * because version 1 documents predating the collection are still valid;
   * a generator falls back to running `resolveRpcFunctions` itself.
   *
   * Nothing keeps it in sync with the collections it was derived from. A
   * caller that edits the document after `introspect()`, for example to drop
   * schemas or functions or to renumber ids, either assigns the result of
   * `resolveRpcFunctions` on the edited document or removes the field, so
   * generators resolve it again.
   */
  rpcFunctions?: RpcFunction[];
};

/**
 * Serialize a {@link GeneratorMetadata} value to the JSON document that
 * crosses the process boundary to an out-of-process generator (e.g. `dart
 * run supabase_typegen`). `GeneratorMetadata` is plain, JSON-safe data, so
 * this is a thin, explicit boundary rather than a transform, kept as a named
 * export so every caller serializes the contract the same way.
 */
export function serializeGeneratorMetadata(
  metadata: GeneratorMetadata,
): string {
  return JSON.stringify(metadata);
}
