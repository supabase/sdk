import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { Pool } from "pg";
import { Wait } from "testcontainers";

import { generateTypescript } from "../../src/generation/typescript.ts";
import { introspect } from "../../src/introspection/index.ts";
import { sortGeneratorMetadata } from "../../src/sort.ts";

/**
 * A `NOT NULL` column without a `DEFAULT` that a `BEFORE INSERT` trigger fills
 * is optional in Insert only when its comment has an `@hasDefault` line: the
 * catalog does not say which columns a trigger sets.
 */
let container: StartedPostgreSqlContainer;
let pool: Pool;

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:18-alpine")
    .withUsername("postgres")
    .withPassword("postgres")
    .withDatabase("postgres")
    .withWaitStrategy(Wait.forHealthCheck())
    .withStartupTimeout(120_000)
    .start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  await pool.query(/* SQL */ `
    create table asset_value (
      id int primary key,
      amount numeric not null,
      fx_rate numeric not null,
      contribution numeric not null,
      unmarked numeric not null,
      counter int not null default 0
    );
    comment on column asset_value.fx_rate is '@hasDefault';
    comment on column asset_value.contribution is
      E'Computed from amount unless sent.\n@hasDefault';
    comment on column asset_value.unmarked is 'Set by a trigger.';

    create function asset_value_fill() returns trigger language plpgsql as $$
    begin
      new.fx_rate := coalesce(new.fx_rate, 5);
      new.contribution := coalesce(new.contribution, new.amount * 2);
      return new;
    end
    $$;
    create trigger asset_value_fill before insert on asset_value
      for each row execute function asset_value_fill();
  `);
}, 180_000);

afterAll(async () => {
  await pool?.end();
  await container?.stop();
});

describe("@hasDefault (integration, PostgreSQL 18)", () => {
  test("a marked column has a default and is optional in Insert", async () => {
    const metadata = sortGeneratorMetadata(await introspect(pool));

    const hasDefaultByName = Object.fromEntries(
      metadata.columns
        .filter((column) => column.table === "asset_value")
        .map((column) => [column.name, column.has_default]),
    );
    expect(hasDefaultByName).toEqual({
      id: false,
      amount: false,
      fx_rate: true,
      contribution: true,
      unmarked: false,
      counter: true,
    });

    const output = await generateTypescript(metadata);
    const section = (name: "Row" | "Insert" | "Update") => {
      const start = output.indexOf(`${name}: {`);
      return output.slice(start, output.indexOf("}", start));
    };
    expect(section("Row")).toContain("fx_rate: number\n");
    expect(section("Insert")).toContain("fx_rate?: number\n");
    expect(section("Insert")).toContain("contribution?: number\n");
    expect(section("Insert")).toContain("unmarked: number\n");
    expect(section("Insert")).toContain("amount: number\n");
  });
});
