/**
 * Replace the oids in {@link GeneratorMetadata} with ids derived from what
 * each object is.
 *
 * `introspect()` uses PostgreSQL oids as ids. Oids change on every database
 * reset and differ between equivalent databases, so two documents describing
 * the same schema never serialize the same. Each id here is a hash of the
 * object's kind and identity (schema and name, plus the argument list for a
 * function), so it depends on nothing else in the database: adding an object
 * leaves every other id unchanged, and a snapshot diff shows only what
 * changed.
 */
import { resolveRpcFunctions } from "./rpc.ts";
import type { GeneratorMetadata } from "./types.ts";

const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const UINT64_MASK = 0xffffffffffffffffn;
const SAFE_INTEGER_MASK = BigInt(Number.MAX_SAFE_INTEGER);
const encoder = new TextEncoder();

// FNV-1a over UTF-8, truncated to 53 bits so every id is a safe integer in
// JavaScript and in any JSON consumer that reads numbers as doubles.
const hashId = (key: string): number => {
  let hash = FNV_OFFSET_BASIS;
  for (const byte of encoder.encode(key)) {
    hash = ((hash ^ BigInt(byte)) * FNV_PRIME) & UINT64_MASK;
  }
  return Number(hash & SAFE_INTEGER_MASK);
};

const identity = (...parts: string[]): string => JSON.stringify(parts);

class IdSpace {
  readonly #idsByOid = new Map<number, number>();
  readonly #identitiesById = new Map<number, string>();
  readonly kind: string;

  constructor(kind: string) {
    this.kind = kind;
  }

  add(oid: number, objectIdentity: string): void {
    if (this.#idsByOid.has(oid)) {
      return;
    }
    const id = hashId(`${this.kind}:${objectIdentity}`);
    const existing = this.#identitiesById.get(id);
    if (existing !== undefined && existing !== objectIdentity) {
      throw new Error(
        `stabilizeGeneratorMetadata: the ${this.kind}s ${existing} and ${objectIdentity} hash to the same id`,
      );
    }
    this.#identitiesById.set(id, objectIdentity);
    this.#idsByOid.set(oid, id);
  }

  get(oid: number): number {
    const id = this.#idsByOid.get(oid);
    if (id === undefined) {
      throw new TypeError(
        `stabilizeGeneratorMetadata: ${this.kind} ${oid} is referenced but not in the metadata`,
      );
    }
    return id;
  }

  getNullable(oid: number | null): number | null {
    return oid === null ? null : this.get(oid);
  }
}

/**
 * Return a new {@link GeneratorMetadata} whose ids are derived from each
 * object's identity instead of its oid, and whose table size and row
 * estimates are zero. Every field that refers to an id is rewritten to match,
 * so the generators produce the same output from either document.
 *
 * Pure and idempotent, and it keeps the order of every collection, so an
 * input entry and its output entry share an index. Apply
 * `sortGeneratorMetadata` as well before serializing a document to compare.
 *
 * A document without `rpcFunctions` gets them resolved first, since
 * `resolveRpcFunctions` recognizes some built-in types by their oid.
 *
 * Throws when a reference points at an object the metadata does not contain,
 * since such a reference cannot be given a stable id. `introspect()` never
 * produces one: `types` holds every type, and the row type of every relation.
 */
export function stabilizeGeneratorMetadata(
  metadata: GeneratorMetadata,
): GeneratorMetadata {
  const rpcFunctions = metadata.rpcFunctions ?? resolveRpcFunctions(metadata);
  const schemaIds = new IdSpace("schema");
  const relationIds = new IdSpace("relation");
  const typeIds = new IdSpace("type");
  const functionIds = new IdSpace("function");

  for (const schema of metadata.schemas) {
    schemaIds.add(schema.id, identity(schema.name));
  }
  for (const relation of [
    ...metadata.tables,
    ...metadata.foreignTables,
    ...metadata.views,
    ...metadata.materializedViews,
  ]) {
    relationIds.add(relation.id, identity(relation.schema, relation.name));
  }
  for (const type of metadata.types) {
    typeIds.add(type.id, identity(type.schema, type.name));
    if (type.type_relation_id !== null) {
      relationIds.add(type.type_relation_id, identity(type.schema, type.name));
    }
  }
  for (const fn of metadata.functions) {
    functionIds.add(
      fn.id,
      identity(fn.schema, fn.name, fn.identity_argument_types),
    );
  }

  return {
    version: metadata.version,
    schemas: metadata.schemas.map((schema) => ({
      ...schema,
      id: schemaIds.get(schema.id),
    })),
    tables: metadata.tables.map((table) => ({
      ...table,
      id: relationIds.get(table.id),
      bytes: 0,
      size: "0 bytes",
      live_rows_estimate: 0,
      dead_rows_estimate: 0,
    })),
    foreignTables: metadata.foreignTables.map((foreignTable) => ({
      ...foreignTable,
      id: relationIds.get(foreignTable.id),
    })),
    views: metadata.views.map((view) => ({
      ...view,
      id: relationIds.get(view.id),
    })),
    materializedViews: metadata.materializedViews.map((materializedView) => ({
      ...materializedView,
      id: relationIds.get(materializedView.id),
    })),
    columns: metadata.columns.map((column) => {
      const tableId = relationIds.get(column.table_id);
      return {
        ...column,
        table_id: tableId,
        id: `${tableId}.${column.ordinal_position}`,
      };
    }),
    primaryKeys: metadata.primaryKeys.map((primaryKey) => ({
      ...primaryKey,
      table_id: relationIds.get(primaryKey.table_id),
    })),
    relationships: [...metadata.relationships],
    functions: metadata.functions.map((fn) => ({
      ...fn,
      id: functionIds.get(fn.id),
      args: fn.args.map((arg) => ({
        ...arg,
        type_id: typeIds.get(arg.type_id),
      })),
      return_type_id: typeIds.get(fn.return_type_id),
      return_type_relation_id: relationIds.getNullable(
        fn.return_type_relation_id,
      ),
    })),
    types: metadata.types.map((type) => ({
      ...type,
      id: typeIds.get(type.id),
      attributes: type.attributes.map((attribute) => ({
        ...attribute,
        type_id: typeIds.get(attribute.type_id),
      })),
      type_relation_id: relationIds.getNullable(type.type_relation_id),
      ...(type.base_type_id !== undefined && {
        base_type_id: typeIds.getNullable(type.base_type_id),
      }),
    })),
    rpcFunctions: rpcFunctions.map((fn) => ({
      ...fn,
      overloads: fn.overloads.map((overload) => ({
        ...overload,
        function_id: functionIds.get(overload.function_id),
        args: overload.args.map((arg) => ({
          ...arg,
          type_id: typeIds.get(arg.type_id),
          relation_id: relationIds.getNullable(arg.relation_id),
        })),
        returns: {
          ...overload.returns,
          type_id: typeIds.get(overload.returns.type_id),
          relation_id: relationIds.getNullable(overload.returns.relation_id),
          columns:
            overload.returns.columns?.map((column) => ({
              ...column,
              type_id: typeIds.get(column.type_id),
            })) ?? null,
        },
        computed_field_of: relationIds.getNullable(overload.computed_field_of),
      })),
    })),
  };
}
