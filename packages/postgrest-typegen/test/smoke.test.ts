import { describe, expect, test } from "bun:test";

import * as pkg from "../src/index.ts";
import {
  generateGo,
  generatePython,
  generateTypescript,
} from "../src/generation/index.ts";
import { introspect } from "../src/introspection/index.ts";
import {
  GENERATOR_METADATA_VERSION,
  type GeneratorMetadata,
} from "../src/types.ts";

/**
 * Surface smoke test. It pins the public API shape so the subpath exports and
 * barrel stay wired up. The three bundled generators (PGMETA-106/107) and `introspect`
 * (PGMETA-108/109/110) are implemented; the focused behavior lives in
 * `test/generation/` and `test/introspection/`.
 */
describe("public API surface", () => {
  test("barrel re-exports introspection and generation entry points", () => {
    expect(typeof pkg.introspect).toBe("function");
    expect(typeof pkg.generateTypescript).toBe("function");
    expect(typeof pkg.generateGo).toBe("function");
    expect(typeof pkg.generatePython).toBe("function");
  });

  test("introspect assembles an empty GeneratorMetadata from empty results", async () => {
    const metadata = await introspect({ query: async () => ({ rows: [] }) });
    expect(Object.keys(metadata).sort()).toEqual([
      "columns",
      "foreignTables",
      "functions",
      "materializedViews",
      "primaryKeys",
      "relationships",
      "rpcFunctions",
      "schemas",
      "tables",
      "types",
      "version",
      "views",
    ]);
    expect(metadata.tables).toEqual([]);
    expect(metadata.primaryKeys).toEqual([]);
    expect(metadata.relationships).toEqual([]);
  });

  const emptyMetadata: GeneratorMetadata = {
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

  test("implemented generators produce output for empty metadata", async () => {
    expect(generateGo(emptyMetadata)).toContain("package database");
    expect(generatePython(emptyMetadata)).toContain(
      "from pydantic import BaseModel",
    );
    expect(await generateTypescript(emptyMetadata)).toContain(
      "export type Database",
    );
  });

  test("the types entry has no imports, so it pulls in no dependency", async () => {
    const source = await Bun.file(
      new URL("../src/types.ts", import.meta.url),
    ).text();
    expect(new Bun.Transpiler({ loader: "ts" }).scanImports(source)).toEqual(
      [],
    );
  });

  test("the types subpath resolves to the types entry", async () => {
    const specifier = "@supabase/postgrest-typegen/types";
    const types: object = await import(specifier);
    expect(Object.keys(types)).toEqual(["GENERATOR_METADATA_VERSION"]);
  });
});
