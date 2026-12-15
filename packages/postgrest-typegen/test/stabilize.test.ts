import { describe, expect, test } from "bun:test";

import { generateGo } from "../src/generation/go.ts";
import { generatePython } from "../src/generation/python.ts";
import { generateTypescript } from "../src/generation/typescript.ts";
import { resolveRpcFunctions } from "../src/rpc.ts";
import { sortGeneratorMetadata } from "../src/sort.ts";
import { stabilizeGeneratorMetadata } from "../src/stabilize.ts";
import {
  type GeneratorMetadata,
  serializeGeneratorMetadata,
} from "../src/types.ts";
import {
  baseColumn,
  baseFunction,
  baseSchema,
  baseTable,
  baseView,
  buildMetadata,
  int4Type,
  textType,
  userStatusEnum,
} from "./generation/fixtures.ts";

// The same schema as introspected from two databases: built-in types keep
// their oids, every user object gets `offset` added to its oid.
const metadataAt = (offset: number): GeneratorMetadata => {
  const users = 1000 + offset;
  const activeUsers = 1001 + offset;
  const usersType = 2000 + offset;
  const address = 2001 + offset;
  const addressRelation = 2002 + offset;
  const status = 100 + offset;
  const statusDomain = 2003 + offset;
  const metadata = buildMetadata({
    schemas: [{ ...baseSchema, id: 2200 + offset }],
    tables: [
      baseTable({
        id: users,
        name: "users",
        bytes: 8192 + offset,
        size: `${8 + offset} kB`,
        live_rows_estimate: offset,
        dead_rows_estimate: offset,
      }),
    ],
    views: [baseView({ id: activeUsers, name: "active_users" })],
    columns: [
      baseColumn({
        table_id: users,
        table: "users",
        id: `${users}.1`,
        ordinal_position: 1,
        name: "id",
        format: "int4",
      }),
      baseColumn({
        table_id: users,
        table: "users",
        id: `${users}.3`,
        ordinal_position: 3,
        name: "status",
        format: "user_status",
        type_schema: "public",
      }),
      baseColumn({
        table_id: activeUsers,
        table: "active_users",
        id: `${activeUsers}.1`,
        ordinal_position: 1,
        name: "id",
        format: "int4",
      }),
    ],
    primaryKeys: [
      { schema: "public", table_name: "users", name: "id", table_id: users },
    ],
    types: [
      int4Type,
      textType,
      { ...userStatusEnum, id: status },
      {
        id: usersType,
        name: "users",
        schema: "public",
        format: "users",
        enums: [],
        attributes: [],
        comment: null,
        type_relation_id: users,
      },
      {
        id: address,
        name: "address",
        schema: "public",
        format: "address",
        enums: [],
        attributes: [
          { name: "street", type_id: textType.id },
          { name: "status", type_id: status },
        ],
        comment: null,
        type_relation_id: addressRelation,
      },
      {
        id: statusDomain,
        name: "active_status",
        schema: "public",
        format: "active_status",
        enums: [],
        attributes: [],
        comment: null,
        type_relation_id: null,
        base_type_id: status,
      },
    ],
    functions: [
      baseFunction({
        id: 3000 + offset,
        name: "find_user",
        args: [
          {
            mode: "in",
            name: "user_id",
            type_id: int4Type.id,
            has_default: false,
          },
        ],
        argument_types: "user_id integer",
        identity_argument_types: "user_id integer",
        return_type_id: usersType,
        return_type: "users",
        return_type_relation_id: users,
      }),
      baseFunction({
        id: 3001 + offset,
        name: "display_name",
        args: [
          { mode: "in", name: "", type_id: usersType, has_default: false },
        ],
        argument_types: "users",
        identity_argument_types: "users",
        return_type_id: textType.id,
        return_type: "text",
      }),
    ],
  });
  return { ...metadata, rpcFunctions: resolveRpcFunctions(metadata) };
};

describe("stabilizeGeneratorMetadata", () => {
  test("gives equivalent databases the same document", () => {
    const first = metadataAt(0);
    const second = metadataAt(50_000);
    expect(serializeGeneratorMetadata(first)).not.toBe(
      serializeGeneratorMetadata(second),
    );
    expect(serializeGeneratorMetadata(stabilizeGeneratorMetadata(first))).toBe(
      serializeGeneratorMetadata(stabilizeGeneratorMetadata(second)),
    );
  });

  test("rewrites every reference to the new ids", () => {
    const result = stabilizeGeneratorMetadata(metadataAt(0));
    const users = result.tables[0]!.id;
    const usersType = result.types.find(({ name }) => name === "users")!;
    const address = result.types.find(({ name }) => name === "address")!;
    const status = result.types.find(({ name }) => name === "user_status")!;
    const findUser = result.functions.find(({ name }) => name === "find_user")!;
    const displayName = result.functions.find(
      ({ name }) => name === "display_name",
    )!;

    expect(users).not.toBe(1000);
    expect(result.columns.slice(0, 2).map((column) => column.table_id)).toEqual(
      [users, users],
    );
    expect(result.columns[1]!.id).toBe(`${users}.3`);
    expect(result.primaryKeys[0]!.table_id).toBe(users);
    expect(usersType.type_relation_id).toBe(users);
    expect(address.attributes.map(({ type_id }) => type_id)).toEqual([
      result.types.find(({ name }) => name === "text")!.id,
      status.id,
    ]);
    expect(
      result.types.find(({ name }) => name === "active_status")!.base_type_id,
    ).toBe(status.id);
    expect(usersType).not.toHaveProperty("base_type_id");
    expect(findUser.return_type_id).toBe(usersType.id);
    expect(findUser.return_type_relation_id).toBe(users);
    expect(displayName.args[0]!.type_id).toBe(usersType.id);

    const overloads = result.rpcFunctions!.flatMap(
      ({ overloads }) => overloads,
    );
    const findUserOverload = overloads.find(
      ({ function_id }) => function_id === findUser.id,
    )!;
    expect(findUserOverload.returns.type_id).toBe(usersType.id);
    expect(findUserOverload.returns.relation_id).toBe(users);
    const displayNameOverload = overloads.find(
      ({ function_id }) => function_id === displayName.id,
    )!;
    expect(displayNameOverload.computed_field_of).toBe(users);
    expect(displayNameOverload.args[0]!.relation_id).toBe(users);
  });

  test("keeps the generated code unchanged", async () => {
    const metadata = sortGeneratorMetadata(metadataAt(0));
    const stabilized = sortGeneratorMetadata(
      stabilizeGeneratorMetadata(metadata),
    );
    const format = async (code: string) => code;
    expect(await generateTypescript(stabilized, { format })).toBe(
      await generateTypescript(metadata, { format }),
    );
    expect(generateGo(stabilized)).toBe(generateGo(metadata));
    expect(generatePython(stabilized)).toBe(generatePython(metadata));
  });

  test("leaves the other ids unchanged when an object is added", () => {
    const before = stabilizeGeneratorMetadata(metadataAt(0));
    const original = metadataAt(0);
    const after = stabilizeGeneratorMetadata({
      ...original,
      tables: [baseTable({ id: 999, name: "accounts" }), ...original.tables],
    });
    expect(after.tables[1]).toEqual(before.tables[0]!);
    expect(after.types).toEqual(before.types);
    expect(after.functions).toEqual(before.functions);
  });

  test("zeroes the table size and row estimates", () => {
    const [table] = stabilizeGeneratorMetadata(metadataAt(7)).tables;
    expect(table).toMatchObject({
      bytes: 0,
      size: "0 bytes",
      live_rows_estimate: 0,
      dead_rows_estimate: 0,
    });
  });

  test("is idempotent and does not mutate its input", () => {
    const metadata = metadataAt(0);
    const copy = structuredClone(metadata);
    const once = stabilizeGeneratorMetadata(metadata);
    expect(metadata).toEqual(copy);
    expect(stabilizeGeneratorMetadata(once)).toEqual(once);
  });

  test("keeps the order of every collection", () => {
    const metadata = metadataAt(0);
    const result = stabilizeGeneratorMetadata(metadata);
    expect(result.types.map(({ name }) => name)).toEqual(
      metadata.types.map(({ name }) => name),
    );
    expect(result.columns.map(({ name }) => name)).toEqual(
      metadata.columns.map(({ name }) => name),
    );
  });

  test("resolves rpcFunctions before rewriting the ids of a document without them", async () => {
    const { rpcFunctions: _, ...withoutRpcFunctions } = metadataAt(0);
    const metadata: GeneratorMetadata = {
      ...withoutRpcFunctions,
      functions: [
        ...withoutRpcFunctions.functions,
        baseFunction({
          id: 3002,
          name: "handle",
          args: [{ mode: "in", name: "", type_id: 3802, has_default: false }],
          argument_types: "jsonb",
          identity_argument_types: "jsonb",
          return_type_id: textType.id,
          return_type: "text",
        }),
      ],
      types: [
        ...withoutRpcFunctions.types,
        { ...textType, id: 3802, name: "jsonb", format: "jsonb" },
      ],
    };
    const result = stabilizeGeneratorMetadata(metadata);
    expect(result.rpcFunctions?.map(({ name }) => name)).toEqual(
      resolveRpcFunctions(metadata).map(({ name }) => name),
    );
    const format = async (code: string) => code;
    const generated = await generateTypescript(sortGeneratorMetadata(result), {
      format,
    });
    expect(generated).toContain('"handle":');
    expect(generated).toBe(
      await generateTypescript(sortGeneratorMetadata(metadata), { format }),
    );
  });

  test("throws on a reference to an object the metadata does not contain", () => {
    const metadata = metadataAt(0);
    expect(() =>
      stabilizeGeneratorMetadata({
        ...metadata,
        types: metadata.types.filter(({ name }) => name !== "user_status"),
      }),
    ).toThrow("type 100 is referenced but not in the metadata");
  });
});
