import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { Pool } from "pg";
import { Wait } from "testcontainers";

import { generateGo } from "../../src/generation/go.ts";
import { generatePython } from "../../src/generation/python.ts";
import { generateTypescript } from "../../src/generation/typescript.ts";
import { introspect } from "../../src/introspection/index.ts";
import { resolveRpcFunctions } from "../../src/rpc.ts";
import { sortGeneratorMetadata } from "../../src/sort.ts";
import { stabilizeGeneratorMetadata } from "../../src/stabilize.ts";
import { serializeGeneratorMetadata } from "../../src/types.ts";
import { parseGeneratorMetadata } from "../../src/validation.ts";
import type { GeneratorMetadata } from "../../src/types.ts";

/**
 * Integration coverage for `introspect()` against a real Postgres container,
 * using the same `00-init.sql` / `01-memes.sql` fixtures as postgres-meta.
 *
 * `pg.Pool` is passed directly as the `Queryable` — it satisfies the structural
 * interface and returns int8 columns as strings, exercising `normalize.ts`.
 */
const FIXTURE_DIR = join(import.meta.dir, "fixtures");
const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name);

let container: StartedPostgreSqlContainer;
let pool: Pool;
let full: GeneratorMetadata;
let onlyPublic: GeneratorMetadata;
let excludingPublic: GeneratorMetadata;
let copy: GeneratorMetadata;

beforeAll(async () => {
  // The fixtures reference the `postgres` superuser role, so match it (the
  // testcontainers default is `test`).
  container = await new PostgreSqlContainer("postgres:15-alpine")
    .withUsername("postgres")
    .withPassword("postgres")
    .withDatabase("postgres")
    .withWaitStrategy(Wait.forHealthCheck())
    .withStartupTimeout(120_000)
    .start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  await pool.query(readFileSync(join(FIXTURE_DIR, "00-init.sql"), "utf8"));
  await pool.query(readFileSync(join(FIXTURE_DIR, "01-memes.sql"), "utf8"));

  full = await introspect(pool);
  onlyPublic = await introspect(pool, { includedSchemas: ["public"] });
  excludingPublic = await introspect(pool, { excludedSchemas: ["public"] });

  await pool.query("create database fixture_copy");
  const copyUrl = new URL(container.getConnectionUri());
  copyUrl.pathname = "/fixture_copy";
  const copyPool = new Pool({ connectionString: copyUrl.toString() });
  try {
    await copyPool.query(
      readFileSync(join(FIXTURE_DIR, "00-init.sql"), "utf8"),
    );
    await copyPool.query(
      readFileSync(join(FIXTURE_DIR, "01-memes.sql"), "utf8"),
    );
    copy = await introspect(copyPool);
  } finally {
    await copyPool.end();
  }
}, 180_000);

afterAll(async () => {
  await pool?.end();
  await container?.stop();
});

const findTable = (m: GeneratorMetadata, name: string) =>
  m.tables.find((t) => t.schema === "public" && t.name === name);

describe("introspect (integration)", () => {
  test("returns the public schema and excludes system schemas", () => {
    const names = full.schemas.map((s) => s.name);
    expect(names).toContain("public");
    expect(names).not.toContain("pg_catalog");
    expect(names).not.toContain("information_schema");
  });

  test("normalizes int8 ids to numbers while leaving composite column ids as strings", () => {
    const users = findTable(full, "users");
    expect(users).toBeDefined();
    expect(typeof users!.id).toBe("number");

    const idColumn = full.columns.find(
      (c) => c.table_id === users!.id && c.name === "id",
    );
    expect(idColumn).toBeDefined();
    // table_id is int8 → number; the column's composite id stays a "<oid>.<attnum>" string
    expect(typeof idColumn!.table_id).toBe("number");
    expect(typeof idColumn!.id).toBe("string");
    expect(idColumn!.id).toContain(".");
  });

  test("users columns introspect with expected formats/flags", () => {
    const users = findTable(full, "users")!;
    const cols = full.columns
      .filter((c) => c.table_id === users.id)
      .sort(byName)
      .map((c) => ({
        name: c.name,
        format: c.format,
        type_schema: c.type_schema,
        is_nullable: c.is_nullable,
        is_identity: c.is_identity,
      }));

    expect(cols).toMatchInlineSnapshot(`
      [
        {
          "format": "numeric",
          "is_identity": false,
          "is_nullable": true,
          "name": "decimal",
          "type_schema": "pg_catalog",
        },
        {
          "format": "int8",
          "is_identity": true,
          "is_nullable": false,
          "name": "id",
          "type_schema": "pg_catalog",
        },
        {
          "format": "text",
          "is_identity": false,
          "is_nullable": true,
          "name": "name",
          "type_schema": "pg_catalog",
        },
        {
          "format": "user_status",
          "is_identity": false,
          "is_nullable": true,
          "name": "status",
          "type_schema": "public",
        },
        {
          "format": "uuid",
          "is_identity": false,
          "is_nullable": true,
          "name": "user_uuid",
          "type_schema": "pg_catalog",
        },
      ]
    `);
  });

  describe("primary keys", () => {
    test("single-column primary key (users.id)", () => {
      const users = findTable(full, "users")!;
      const pks = full.primaryKeys
        .filter((pk) => pk.table_id === users.id)
        .map((pk) => pk.name);
      expect(pks).toEqual(["id"]);
    });

    test("every primary key entry resolves to a real table id", () => {
      const tableIds = new Set(full.tables.map((t) => t.id));
      expect(full.primaryKeys.every((pk) => tableIds.has(pk.table_id))).toBe(
        true,
      );
    });

    test("excludedSchemas drops the named schema's primary keys", () => {
      expect(
        excludingPublic.primaryKeys.every((pk) => pk.schema !== "public"),
      ).toBe(true);
    });
  });

  test("excludes trigger and event_trigger functions", () => {
    expect(full.functions.some((f) => f.return_type === "trigger")).toBe(false);
    expect(full.functions.some((f) => f.return_type === "event_trigger")).toBe(
      false,
    );
    // the plain `add(integer, integer)` SQL function from 00-init survives
    expect(
      full.functions.some((f) => f.schema === "public" && f.name === "add"),
    ).toBe(true);
  });

  describe("rpcFunctions", () => {
    test("is the resolved view of the other collections", () => {
      expect(full.rpcFunctions).toEqual(resolveRpcFunctions(full));
    });

    test("leaves out functions PostgREST cannot call", () => {
      // `add(integer, integer)`: two unnamed parameters of a type that is not
      // json, jsonb or text.
      expect(full.functions.some((f) => f.name === "add")).toBe(true);
      expect(full.rpcFunctions?.some((f) => f.name === "add")).toBe(false);
    });

    test("resolves a row-typed parameter and a row return", () => {
      const fn = full.rpcFunctions?.find(
        (f) => f.name === "function_returning_single_row",
      );
      const todos = full.tables.find((t) => t.name === "todos");
      const users = full.tables.find((t) => t.name === "users");
      expect(fn?.overloads).toHaveLength(1);
      const [overload] = fn?.overloads ?? [];
      expect(overload?.args).toEqual([
        expect.objectContaining({
          name: "todos",
          mode: "in",
          format: "todos",
          type_schema: "public",
          has_default: false,
          relation_id: todos?.id,
        }),
      ]);
      expect(overload?.returns).toEqual(
        expect.objectContaining({
          format: "users",
          relation_id: users?.id,
          columns: null,
        }),
      );
      expect(overload?.setof_options).toEqual({
        from: "todos",
        to: "users",
        is_one_to_one: true,
        is_setof_return: false,
      });
      expect(overload?.computed_field_of).toBe(todos?.id ?? -1);
      expect(overload?.error).toBeNull();
    });

    test("resolves RETURNS TABLE into named columns", () => {
      const fn = full.rpcFunctions?.find(
        (f) => f.name === "function_returning_table",
      );
      expect(fn?.overloads[0]?.returns.columns?.map((c) => c.name)).toEqual([
        "id",
        "name",
      ]);
      expect(fn?.overloads[0]?.is_set_returning).toBe(true);
    });

    test("marks a computed field that returns no rows as not callable", () => {
      const fn = full.rpcFunctions?.find((f) => f.name === "blurb");
      const todos = full.tables.find((t) => t.name === "todos");
      expect(fn?.overloads[0]?.computed_field_of).toBe(todos?.id ?? -1);
      expect(fn?.overloads[0]?.error).toContain("no matches were found");
    });

    test("marks a computed relationship as not callable but still embeddable", () => {
      const fn = full.rpcFunctions?.find(
        (f) => f.name === "test_unnamed_row_setof",
      );
      const byRow = fn?.overloads.filter((o) => o.args[0]?.name === "");
      expect(byRow).toHaveLength(2);
      for (const overload of byRow ?? []) {
        expect(overload.error).toContain("no matches were found");
        expect(overload.setof_options?.to).toBe("todos");
      }
      const byId = fn?.overloads.find((o) => o.args[0]?.name === "user_id");
      expect(byId?.error).toBeNull();
    });

    test("reports unresolvable overloads", () => {
      const fn = full.rpcFunctions?.find(
        (f) => f.name === "postgrest_unresolvable_function",
      );
      expect(fn?.overloads.map((o) => o.error)).toEqual([
        null,
        expect.stringContaining("Could not choose the best candidate function"),
        expect.stringContaining("Could not choose the best candidate function"),
      ]);
    });
  });

  test("columns typed as a domain or an array of a domain resolve to its base type", () => {
    const table = findTable(full, "domain_columns")!;
    const cols = full.columns
      .filter((c) => c.table_id === table.id && c.name !== "id")
      .sort(byName)
      .map((c) => ({
        name: c.name,
        data_type: c.data_type,
        format: c.format,
        type_schema: c.type_schema,
        enums: c.enums,
      }));

    expect(cols).toEqual([
      {
        name: "email",
        data_type: "text",
        format: "text",
        type_schema: "pg_catalog",
        enums: [],
      },
      {
        name: "emails",
        data_type: "ARRAY",
        format: "_text",
        type_schema: "pg_catalog",
        enums: [],
      },
      {
        name: "mood",
        data_type: "USER-DEFINED",
        format: "mood",
        type_schema: "public",
        enums: ["happy", "sad"],
      },
      {
        name: "moods",
        data_type: "ARRAY",
        format: "_mood",
        type_schema: "public",
        enums: ["happy", "sad"],
      },
      {
        name: "stock_status",
        data_type: "USER-DEFINED",
        format: "user_status",
        type_schema: "inventory",
        enums: ["STOCKED", "DISCONTINUED"],
      },
      {
        name: "stock_statuses",
        data_type: "ARRAY",
        format: "_user_status",
        type_schema: "inventory",
        enums: ["STOCKED", "DISCONTINUED"],
      },
    ]);
  });

  test("resolves each domain and array of a domain to its base type", () => {
    const typeByName = (schema: string, name: string) => {
      const type = full.types.find(
        (t) => t.schema === schema && t.name === name,
      );
      if (!type) throw new Error(`missing type ${schema}.${name}`);
      return type;
    };
    const baseOf = (schema: string, name: string) => {
      const { base_type_id } = typeByName(schema, name);
      const base = full.types.find((t) => t.id === base_type_id);
      return base ? `${base.schema}.${base.name}` : base_type_id;
    };

    expect({
      email: baseOf("public", "email"),
      _email: baseOf("public", "_email"),
      work_email: baseOf("public", "work_email"),
      _work_email: baseOf("public", "_work_email"),
      positive_mood: baseOf("public", "positive_mood"),
      _positive_mood: baseOf("public", "_positive_mood"),
      stock_status: baseOf("public", "stock_status"),
      _stock_status: baseOf("public", "_stock_status"),
      text: baseOf("pg_catalog", "text"),
      _text: baseOf("pg_catalog", "_text"),
      mood: baseOf("public", "mood"),
      email_list: baseOf("public", "email_list"),
      int_list: baseOf("public", "int_list"),
      _int_list: baseOf("public", "_int_list"),
      domain_composite: baseOf("public", "domain_composite"),
    }).toEqual({
      email: "pg_catalog.text",
      _email: "pg_catalog._text",
      work_email: "pg_catalog.text",
      _work_email: "pg_catalog._text",
      positive_mood: "public.mood",
      _positive_mood: "public._mood",
      stock_status: "inventory.user_status",
      _stock_status: "inventory._user_status",
      text: null,
      _text: null,
      mood: null,
      email_list: "pg_catalog._text",
      int_list: "pg_catalog._int4",
      _int_list: "pg_catalog._int4",
      domain_composite: null,
    });
  });

  test("includes composite and enum types", () => {
    expect(
      full.types.some(
        (t) =>
          t.schema === "public" &&
          t.name === "user_status" &&
          t.enums.length > 0,
      ),
    ).toBe(true);
    expect(
      full.types.some(
        (t) =>
          t.name === "composite_type_with_array_attribute" &&
          t.attributes.length > 0,
      ),
    ).toBe(true);
  });

  describe("names shared between schemas", () => {
    const statusColumn = (m: GeneratorMetadata, schema: string) => {
      const users = m.tables.find(
        (t) => t.schema === schema && t.name === "users",
      )!;
      return m.columns.find(
        (c) => c.table_id === users.id && c.name === "status",
      )!;
    };

    test("lists a same-named table once per schema", () => {
      const schemas = full.tables
        .filter((t) => t.name === "users")
        .map((t) => t.schema)
        .sort();
      expect(schemas).toEqual(["inventory", "public"]);
    });

    test("tells same-named enum types apart by type_schema", () => {
      expect(statusColumn(full, "public")).toMatchObject({
        format: "user_status",
        type_schema: "public",
        enums: ["ACTIVE", "INACTIVE"],
      });
      expect(statusColumn(full, "inventory")).toMatchObject({
        format: "user_status",
        type_schema: "inventory",
        enums: ["STOCKED", "DISCONTINUED"],
      });
      const enumTypes = full.types
        .filter((t) => t.name === "user_status")
        .map((t) => [t.schema, t.enums]);
      expect(enumTypes).toEqual(
        expect.arrayContaining([
          ["public", ["ACTIVE", "INACTIVE"]],
          ["inventory", ["STOCKED", "DISCONTINUED"]],
        ]),
      );
      expect(enumTypes).toHaveLength(2);
    });

    test("carries both schemas on a cross-schema foreign key", () => {
      expect(full.relationships).toContainEqual(
        expect.objectContaining({
          schema: "inventory",
          relation: "users",
          columns: ["public_user_id"],
          referenced_schema: "public",
          referenced_relation: "users",
          referenced_columns: ["id"],
        }),
      );
    });

    test("filters relationships by the schema of the referencing side", () => {
      const inventory = excludingPublic.relationships.filter(
        (r) => r.schema === "inventory",
      );
      expect(inventory).toContainEqual(
        expect.objectContaining({
          relation: "users",
          referenced_schema: "public",
          referenced_relation: "users",
        }),
      );
      expect(inventory).toContainEqual(
        expect.objectContaining({
          relation: "items",
          referenced_schema: "inventory",
          referenced_relation: "users",
        }),
      );
      expect(
        onlyPublic.relationships.some((r) => r.schema === "inventory"),
      ).toBe(false);
    });
  });

  describe("relationships", () => {
    const has = (
      m: GeneratorMetadata,
      relation: string,
      referenced: string,
    ): boolean =>
      m.relationships.some(
        (r) =>
          r.schema === "public" &&
          r.relation === relation &&
          r.referenced_schema === "public" &&
          r.referenced_relation === referenced,
      );

    test("table→table foreign key (todos → users)", () => {
      expect(has(full, "todos", "users")).toBe(true);
    });

    test("view→table expansion (todos_view → users)", () => {
      expect(has(full, "todos_view", "users")).toBe(true);
    });

    test("table→view expansion (todos → users_view)", () => {
      expect(has(full, "todos", "users_view")).toBe(true);
    });

    test("view→view expansion (todos_view → users_view)", () => {
      expect(has(full, "todos_view", "users_view")).toBe(true);
    });
  });

  describe("function args", () => {
    test("keep declaration order under a sort-based aggregate plan", async () => {
      // Rewriting half of the functions moves their pg_proc rows behind
      // higher oids, so the sort that feeds the aggregate gets unsorted input.
      const names = Array.from(
        { length: 40 },
        (_, i) => `arg_${String(i).padStart(2, "0")}`,
      );
      const signature = names.map((name) => `${name} int`).join(", ");
      const sortingPool = new Pool({
        connectionString: container.getConnectionUri(),
        options: "-c enable_hashagg=off",
      });
      try {
        await pool.query("create schema arg_order");
        for (let i = 0; i < 20; i++) {
          await pool.query(
            `create function arg_order.f${i}(${signature}) returns void language sql as ''`,
          );
        }
        for (let i = 0; i < 20; i += 2) {
          await pool.query(
            `create or replace function arg_order.f${i}(${signature}) returns void language sql as 'select'`,
          );
        }
        const metadata = await introspect(sortingPool, {
          includedSchemas: ["arg_order"],
        });
        expect(metadata.functions).toHaveLength(20);
        for (const fn of metadata.functions) {
          expect(fn.args.map((arg) => arg.name)).toEqual(names);
        }
      } finally {
        await sortingPool.end();
        await pool.query("drop schema if exists arg_order cascade");
      }
    });
  });

  describe("parseGeneratorMetadata round-trips real introspection output", () => {
    test("RETURNS TABLE functions emit null has_default for their OUT columns", () => {
      const fn = full.functions.find(
        (f) => f.schema === "public" && f.name === "function_returning_table",
      );
      expect(fn).toBeDefined();
      const tableArgs = fn!.args.filter((a) => a.mode === "table");
      expect(tableArgs.length).toBeGreaterThan(0);
      expect(tableArgs.every((a) => a.has_default === null)).toBe(true);
    });

    test("validates without throwing", () => {
      expect(() => parseGeneratorMetadata(full)).not.toThrow();
    });
  });

  describe("view writability flags", () => {
    test("auto-updatable views enable both insert and update", () => {
      const view = full.views.find(
        (candidate) =>
          candidate.schema === "public" && candidate.name === "todos_view",
      );
      expect(view?.is_updatable).toBe(true);
      expect(view?.is_insert_enabled).toBe(true);
      expect(view?.is_update_enabled).toBe(true);
    });

    test("INSTEAD OF triggers and rules enable insert and update independently", async () => {
      // A join view is not auto-updatable; INSTEAD OF triggers and
      // unconditional INSTEAD rules make individual write events work, and
      // the affected views' columns must stay writable rather than degrading
      // to non-updatable. Conditional rules do not make a view writable.
      await pool.query(/* SQL */ `
        create schema instead_of_trigger_test;
        create table instead_of_trigger_test.profile (
          id int primary key,
          username text
        );
        create table instead_of_trigger_test.profile_type (
          id int primary key,
          name text
        );
        create function instead_of_trigger_test.noop_trigger()
        returns trigger
        language plpgsql
        as $$
        begin
          return new;
        end;
        $$;

        create view instead_of_trigger_test.insert_trigger_view as
          select p.id, p.username, pt.name
          from instead_of_trigger_test.profile p
          join instead_of_trigger_test.profile_type pt on pt.id = p.id;
        create trigger insert_trigger
          instead of insert on instead_of_trigger_test.insert_trigger_view
          for each row
          execute function instead_of_trigger_test.noop_trigger();

        create view instead_of_trigger_test.update_trigger_view as
          select p.id, p.username, pt.name
          from instead_of_trigger_test.profile p
          join instead_of_trigger_test.profile_type pt on pt.id = p.id;
        create trigger update_trigger
          instead of update on instead_of_trigger_test.update_trigger_view
          for each row
          execute function instead_of_trigger_test.noop_trigger();

        create view instead_of_trigger_test.both_triggers_view as
          select p.id, p.username, pt.name
          from instead_of_trigger_test.profile p
          join instead_of_trigger_test.profile_type pt on pt.id = p.id;
        create trigger both_insert_trigger
          instead of insert on instead_of_trigger_test.both_triggers_view
          for each row
          execute function instead_of_trigger_test.noop_trigger();
        create trigger both_update_trigger
          instead of update on instead_of_trigger_test.both_triggers_view
          for each row
          execute function instead_of_trigger_test.noop_trigger();

        create view instead_of_trigger_test.insert_rule_view as
          select p.id, p.username, pt.name
          from instead_of_trigger_test.profile p
          join instead_of_trigger_test.profile_type pt on pt.id = p.id;
        create rule insert_rule as
          on insert to instead_of_trigger_test.insert_rule_view do instead
          insert into instead_of_trigger_test.profile (id, username)
          values (new.id, new.username);

        create view instead_of_trigger_test.conditional_rule_view as
          select p.id, p.username, pt.name
          from instead_of_trigger_test.profile p
          join instead_of_trigger_test.profile_type pt on pt.id = p.id;
        create rule conditional_rule as
          on update to instead_of_trigger_test.conditional_rule_view
          where new.id > 0 do instead nothing;

        create view instead_of_trigger_test.read_only_view as
          select p.id, p.username, pt.name
          from instead_of_trigger_test.profile p
          join instead_of_trigger_test.profile_type pt on pt.id = p.id;
      `);
      try {
        const metadata = await introspect(pool, {
          includedSchemas: ["instead_of_trigger_test"],
        });
        const expectations: Record<
          string,
          {
            insertEnabled: boolean;
            updateEnabled: boolean;
            columnsUpdatable: boolean;
          }
        > = {
          insert_trigger_view: {
            insertEnabled: true,
            updateEnabled: false,
            columnsUpdatable: true,
          },
          update_trigger_view: {
            insertEnabled: false,
            updateEnabled: true,
            columnsUpdatable: true,
          },
          both_triggers_view: {
            insertEnabled: true,
            updateEnabled: true,
            columnsUpdatable: true,
          },
          insert_rule_view: {
            insertEnabled: true,
            updateEnabled: false,
            columnsUpdatable: true,
          },
          conditional_rule_view: {
            insertEnabled: false,
            updateEnabled: false,
            columnsUpdatable: false,
          },
          read_only_view: {
            insertEnabled: false,
            updateEnabled: false,
            columnsUpdatable: false,
          },
        };
        for (const [viewName, expected] of Object.entries(expectations)) {
          const view = metadata.views.find(
            (candidate) => candidate.name === viewName,
          );
          expect(view?.is_updatable, viewName).toBe(false);
          expect(view?.is_insert_enabled, viewName).toBe(
            expected.insertEnabled,
          );
          expect(view?.is_update_enabled, viewName).toBe(
            expected.updateEnabled,
          );
          const viewColumns = metadata.columns.filter(
            (column) => column.table === viewName,
          );
          expect(viewColumns.length, viewName).toBe(3);
          expect(
            viewColumns.every(
              (column) => column.is_updatable === expected.columnsUpdatable,
            ),
            viewName,
          ).toBe(true);
        }
      } finally {
        await pool.query("drop schema instead_of_trigger_test cascade");
      }
    });
  });

  describe("schema filters", () => {
    test("includedSchemas restricts to the named schema", () => {
      expect(onlyPublic.schemas.every((s) => s.name === "public")).toBe(true);
      expect(findTable(onlyPublic, "users")).toBeDefined();
    });

    test("excludedSchemas drops the named schema's objects", () => {
      expect(excludingPublic.schemas.some((s) => s.name === "public")).toBe(
        false,
      );
      expect(excludingPublic.tables.every((t) => t.schema !== "public")).toBe(
        true,
      );
      expect(excludingPublic.columns.every((c) => c.schema !== "public")).toBe(
        true,
      );
    });
  });
});

describe("stabilizeGeneratorMetadata (integration)", () => {
  const stableDocument = (metadata: GeneratorMetadata) =>
    serializeGeneratorMetadata(
      sortGeneratorMetadata(stabilizeGeneratorMetadata(metadata)),
    );

  test("gives two databases loaded from the same fixtures the same document", () => {
    expect(serializeGeneratorMetadata(sortGeneratorMetadata(copy))).not.toBe(
      serializeGeneratorMetadata(sortGeneratorMetadata(full)),
    );
    expect(stableDocument(copy)).toBe(stableDocument(full));
  });

  test("keeps the generated code unchanged", async () => {
    const format = async (code: string) => code;
    for (const metadata of [full, onlyPublic, excludingPublic]) {
      const sorted = sortGeneratorMetadata(metadata);
      const stabilized = sortGeneratorMetadata(
        stabilizeGeneratorMetadata(metadata),
      );
      expect(await generateTypescript(stabilized, { format })).toBe(
        await generateTypescript(sorted, { format }),
      );
      expect(generateGo(stabilized)).toBe(generateGo(sorted));
      expect(generatePython(stabilized)).toBe(generatePython(sorted));
    }
  });
});
