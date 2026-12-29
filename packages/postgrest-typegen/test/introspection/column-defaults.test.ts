import { describe, expect, test } from "bun:test";

import { applyColumnDefaults } from "../../src/introspection/column-defaults.ts";
import { baseColumn } from "../generation/fixtures.ts";

const hasDefault = (overrides: Parameters<typeof baseColumn>[0]) =>
  applyColumnDefaults([baseColumn(overrides)])[0]!.has_default;

describe("applyColumnDefaults", () => {
  test("a column with a DEFAULT has a default", () => {
    expect(hasDefault({ default_value: "0" })).toBe(true);
  });

  test("a column with neither a DEFAULT nor the directive has none", () => {
    expect(hasDefault({})).toBe(false);
    expect(hasDefault({ comment: "Filled by a trigger." })).toBe(false);
  });

  test("an @hasDefault line marks the column", () => {
    expect(hasDefault({ comment: "@hasDefault" })).toBe(true);
    expect(hasDefault({ comment: "  @hasDefault\t" })).toBe(true);
    expect(hasDefault({ comment: "Set by a trigger.\n@hasDefault" })).toBe(
      true,
    );
    expect(hasDefault({ comment: "@hasDefault\r\nSet by a trigger." })).toBe(
      true,
    );
    expect(hasDefault({ comment: "@hasDefault\u00a0" })).toBe(true);
  });

  test("the directive must be a line of its own, spelled exactly", () => {
    expect(hasDefault({ comment: "@hasdefault" })).toBe(false);
    expect(hasDefault({ comment: "@hasDefault true" })).toBe(false);
    expect(hasDefault({ comment: "see @hasDefault" })).toBe(false);
    expect(hasDefault({ comment: "@hasDefaults" })).toBe(false);
  });

  test("leaves every other field as it was", () => {
    const column = baseColumn({ comment: "@hasDefault", is_nullable: false });
    expect(applyColumnDefaults([column])).toEqual([
      { ...column, has_default: true },
    ]);
  });
});
