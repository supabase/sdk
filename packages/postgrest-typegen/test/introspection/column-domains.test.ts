import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { Pool } from "pg";
import { Wait } from "testcontainers";

import { introspect } from "../../src/introspection/index.ts";
import { parseGeneratorMetadata } from "../../src/validation.ts";
import type { GeneratorMetadata } from "../../src/types.ts";

const SCHEMA = /* SQL */ `
  create schema billing;
  create domain public.email as text check (value ~ '@');
  create domain billing.work_email as public.email check (value ~ '\\.com$');
  create type public.mood as enum ('happy', 'sad');
  create domain public.positive_mood as public.mood check (value <> 'sad');

  create table public.customers (
    id int8 primary key,
    name text,
    tags text[],
    moods_plain public.mood[],
    email public.email not null,
    emails public.email[],
    work_email billing.work_email,
    work_emails billing.work_email[],
    mood public.positive_mood
  );
`;

describe.each(["14", "15"])("column domains (PostgreSQL %s)", (version) => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let metadata: GeneratorMetadata;

  beforeAll(async () => {
    container = await new PostgreSqlContainer(`postgres:${version}-alpine`)
      .withWaitStrategy(Wait.forHealthCheck())
      .withStartupTimeout(120_000)
      .start();
    pool = new Pool({ connectionString: container.getConnectionUri() });
    await pool.query(SCHEMA);
    metadata = await introspect(pool, { includedSchemas: ["public"] });
  }, 180_000);

  afterAll(async () => {
    await pool?.end();
    await container?.stop();
  });

  test("names the domain of each column typed as a domain or an array of one", () => {
    const columns = metadata.columns.filter(
      (column) => column.table === "customers",
    );
    expect(
      Object.fromEntries(columns.map((column) => [column.name, column.domain])),
    ).toEqual({
      id: null,
      name: null,
      tags: null,
      moods_plain: null,
      email: { schema: "public", name: "email" },
      emails: { schema: "public", name: "email" },
      work_email: { schema: "billing", name: "work_email" },
      work_emails: { schema: "billing", name: "work_email" },
      mood: { schema: "public", name: "positive_mood" },
    });
    expect(columns.find((column) => column.name === "email")).toMatchObject({
      data_type: "text",
      format: "text",
      type_schema: "pg_catalog",
    });
  });

  test("the document passes validation", () => {
    expect(() => parseGeneratorMetadata(metadata)).not.toThrow();
  });
});
