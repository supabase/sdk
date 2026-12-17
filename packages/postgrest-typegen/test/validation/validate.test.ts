import { describe, expect, test } from "bun:test";

import {
  GENERATOR_METADATA_VERSION,
  type GeneratorMetadata,
  type PostgresColumn,
  type PostgresForeignTable,
  type PostgresFunction,
  type PostgresMaterializedView,
  type PostgresPrimaryKey,
  type PostgresRelationship,
  type PostgresSchema,
  type PostgresTable,
  type PostgresType,
  type PostgresView,
  type RpcFunction,
  type RpcFunctionArg,
  type RpcFunctionOverload,
  type RpcFunctionReturns,
  type RpcTypeReference,
  serializeGeneratorMetadata,
} from "../../src/types.ts";
import {
  generatorMetadataJsonSchema,
  generatorMetadataSchema,
  parseGeneratorMetadata,
  postgresColumnSchema,
  postgresForeignTableSchema,
  postgresFunctionSchema,
  postgresMaterializedViewSchema,
  postgresPrimaryKeySchema,
  postgresRelationshipSchema,
  postgresSchemaSchema,
  postgresTableSchema,
  postgresTypeSchema,
  postgresViewSchema,
  rpcFunctionArgSchema,
  rpcFunctionOverloadSchema,
  rpcFunctionReturnsSchema,
  rpcFunctionSchema,
  rpcTypeReferenceSchema,
} from "../../src/validation.ts";
import { resolveRpcFunctions } from "../../src/rpc.ts";
import {
  addressCompositeType,
  baseColumn,
  baseFunction,
  baseRelationship,
  baseTable,
  buildMetadata,
  textType,
  userStatusEnum,
} from "../generation/fixtures.ts";

/**
 * Compile-time equivalence: the ArkType validator's inferred type must stay
 * structurally identical to the hand-written contract in `types.ts`. If either
 * side drifts (an optional key becomes `| undefined`, a union changes),
 * `assertEquals` fails to compile.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const assertEquals = <_Expected extends true>(): void => {};

assertEquals<Equals<typeof postgresColumnSchema.infer, PostgresColumn>>();
assertEquals<
  Equals<typeof postgresForeignTableSchema.infer, PostgresForeignTable>
>();
assertEquals<Equals<typeof postgresFunctionSchema.infer, PostgresFunction>>();
assertEquals<
  Equals<typeof postgresMaterializedViewSchema.infer, PostgresMaterializedView>
>();
assertEquals<
  Equals<typeof postgresPrimaryKeySchema.infer, PostgresPrimaryKey>
>();
assertEquals<
  Equals<typeof postgresRelationshipSchema.infer, PostgresRelationship>
>();
assertEquals<Equals<typeof postgresSchemaSchema.infer, PostgresSchema>>();
assertEquals<Equals<typeof postgresTableSchema.infer, PostgresTable>>();
assertEquals<Equals<typeof postgresTypeSchema.infer, PostgresType>>();
assertEquals<Equals<typeof postgresViewSchema.infer, PostgresView>>();
assertEquals<Equals<typeof rpcTypeReferenceSchema.infer, RpcTypeReference>>();
assertEquals<Equals<typeof rpcFunctionArgSchema.infer, RpcFunctionArg>>();
assertEquals<
  Equals<typeof rpcFunctionReturnsSchema.infer, RpcFunctionReturns>
>();
assertEquals<
  Equals<typeof rpcFunctionOverloadSchema.infer, RpcFunctionOverload>
>();
assertEquals<Equals<typeof rpcFunctionSchema.infer, RpcFunction>>();
assertEquals<Equals<typeof generatorMetadataSchema.infer, GeneratorMetadata>>();

describe("parseGeneratorMetadata", () => {
  const validMetadata: GeneratorMetadata = buildMetadata({
    tables: [baseTable()],
    columns: [
      baseColumn({
        name: "id",
        format: "int8",
        is_identity: true,
        ordinal_position: 1,
      }),
      baseColumn({
        name: "status",
        format: "user_status",
        is_nullable: true,
        ordinal_position: 2,
      }),
    ],
    relationships: [baseRelationship()],
    functions: [
      baseFunction({
        name: "add",
        args: [{ mode: "in", name: "a", type_id: 23, has_default: false }],
      }),
    ],
    types: [userStatusEnum, textType, addressCompositeType],
  });

  test("returns the value unchanged when it satisfies the contract", () => {
    expect(parseGeneratorMetadata(validMetadata)).toEqual(validMetadata);
  });

  test("accepts the resolved rpcFunctions collection", () => {
    const withRpc = {
      ...validMetadata,
      rpcFunctions: resolveRpcFunctions(validMetadata),
    };
    expect(withRpc.rpcFunctions).toHaveLength(1);
    expect(parseGeneratorMetadata(withRpc)).toEqual(withRpc);
  });

  test("rejects an rpcFunctions entry that does not have the resolved shape", () => {
    const bad = {
      ...validMetadata,
      rpcFunctions: [{ schema: "public", name: "add", overloads: [{}] }],
    };
    expect(() => parseGeneratorMetadata(bad)).toThrow(TypeError);
  });

  test("accepts a fully empty metadata", () => {
    const empty: GeneratorMetadata = {
      version: GENERATOR_METADATA_VERSION,
      schemas: [],
      tables: [],
      foreignTables: [],
      views: [],
      materializedViews: [],
      columns: [],
      primaryKeys: [],
      relationships: [],
      functions: [],
      types: [],
    };
    expect(parseGeneratorMetadata(empty)).toEqual(empty);
  });

  test("accepts views without the trigger-aware writability fields", () => {
    // Version 1 documents produced before is_insert_enabled and
    // is_update_enabled existed must keep validating.
    const legacy = {
      ...buildMetadata(),
      views: [
        {
          id: 16386,
          schema: "public",
          name: "tickets_view",
          is_updatable: true,
          comment: null,
        },
      ],
    };
    expect(parseGeneratorMetadata(legacy)).toEqual(legacy);
  });

  test("rejects a non-object", () => {
    expect(() => parseGeneratorMetadata(null)).toThrow(TypeError);
    expect(() => parseGeneratorMetadata("nope")).toThrow(
      "Invalid GeneratorMetadata",
    );
  });

  test("rejects a missing top-level collection", () => {
    const { types: _dropped, ...missingTypes } = validMetadata;
    expect(() => parseGeneratorMetadata(missingTypes)).toThrow(/types/);
  });

  test("rejects a column with a wrong field type", () => {
    const bad = {
      ...validMetadata,
      columns: [{ ...validMetadata.columns[0], is_nullable: "yes" }],
    };
    expect(() => parseGeneratorMetadata(bad)).toThrow(TypeError);
  });

  test("accepts a column with or without a domain", () => {
    const column = validMetadata.columns[0]!;
    const withDomains = {
      ...validMetadata,
      columns: [
        { ...column, domain: { schema: "public", name: "email" } },
        { ...column, domain: null },
        column,
      ],
    };
    expect(parseGeneratorMetadata(withDomains)).toEqual(withDomains);
  });

  test("rejects a column domain without a schema", () => {
    const bad = {
      ...validMetadata,
      columns: [{ ...validMetadata.columns[0], domain: { name: "email" } }],
    };
    expect(() => parseGeneratorMetadata(bad)).toThrow(TypeError);
  });

  test("rejects an invalid enum value (identity_generation)", () => {
    const bad = {
      ...validMetadata,
      columns: [
        { ...validMetadata.columns[0], identity_generation: "SOMETIMES" },
      ],
    };
    expect(() => parseGeneratorMetadata(bad)).toThrow(TypeError);
  });

  test("rejects a relationship missing referenced_columns", () => {
    const { referenced_columns: _dropped, ...badRel } =
      validMetadata.relationships[0]!;
    const bad = { ...validMetadata, relationships: [badRel] };
    expect(() => parseGeneratorMetadata(bad)).toThrow(TypeError);
  });

  test("rejects a version mismatch", () => {
    const bad = { ...validMetadata, version: 2 };
    expect(() => parseGeneratorMetadata(bad)).toThrow(TypeError);
  });

  test("rejects a primary key missing table_id", () => {
    const { table_id: _dropped, ...badPrimaryKey } = {
      schema: "public",
      table_name: "tickets",
      name: "id",
      table_id: 1,
    };
    const bad = { ...validMetadata, primaryKeys: [badPrimaryKey] };
    expect(() => parseGeneratorMetadata(bad)).toThrow(TypeError);
  });

  test("accepts functions whose OUT/TABLE args have null has_default", () => {
    // `introspect()` emits `has_default: null` for the OUT columns of
    // RETURNS TABLE / OUT-arg functions: the introspection SQL sizes
    // `arg_has_defaults` from the input-arg count (`pronargs`) while
    // `arg_modes`/`arg_types` include the output args, so the trailing rows
    // get NULL. The validator must accept that real introspector output.
    const withNullHasDefault = buildMetadata({
      functions: [
        baseFunction({
          name: "function_returning_table",
          args: [
            { mode: "in", name: "user_id", type_id: 23, has_default: false },
            {
              mode: "table",
              name: "id",
              type_id: 23,
              has_default: null as unknown as boolean,
            },
          ],
        }),
      ],
    });
    expect(() => parseGeneratorMetadata(withNullHasDefault)).not.toThrow();
  });
});

describe("generatorMetadataSchema", () => {
  test("is exported for advanced/custom validation flows", () => {
    expect(typeof generatorMetadataSchema).toBe("function");
  });
});

describe("serializeGeneratorMetadata", () => {
  const validMetadata: GeneratorMetadata = buildMetadata({
    tables: [baseTable()],
    columns: [baseColumn({ name: "id" })],
  });

  test("round-trips through JSON without loss", () => {
    const json = serializeGeneratorMetadata(validMetadata);
    expect(JSON.parse(json)).toEqual(validMetadata);
  });

  test("produces a value parseGeneratorMetadata accepts unchanged", () => {
    const json = serializeGeneratorMetadata(validMetadata);
    expect(parseGeneratorMetadata(JSON.parse(json))).toEqual(validMetadata);
  });
});

describe("generatorMetadataJsonSchema", () => {
  test("is a JSON Schema object requiring every top-level collection", () => {
    const schema = generatorMetadataJsonSchema as {
      type: string;
      required: string[];
    };
    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(
      expect.arrayContaining([
        "version",
        "schemas",
        "tables",
        "primaryKeys",
        "relationships",
      ]),
    );
  });

  test("describes rpcFunctions without requiring it", () => {
    const schema = generatorMetadataJsonSchema as {
      required: string[];
      properties: Record<string, unknown>;
    };
    expect(schema.properties).toHaveProperty("rpcFunctions");
    expect(schema.required).not.toContain("rpcFunctions");
  });

  test("is itself JSON-serializable", () => {
    expect(() => JSON.stringify(generatorMetadataJsonSchema)).not.toThrow();
  });
});
