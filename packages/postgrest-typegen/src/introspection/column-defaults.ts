import type { PostgresColumn } from "../types.ts";

const HAS_DEFAULT_DIRECTIVE = /^[^\S\n]*@hasDefault[^\S\n]*$/m;

/**
 * Set `has_default` on every column: `true` when the column has a `DEFAULT`
 * or a line of its comment is `@hasDefault`. The directive marks a column that
 * something other than a `DEFAULT`, such as a `BEFORE INSERT` trigger, fills
 * when an insert leaves it out; the catalog does not record which columns a
 * trigger sets.
 */
export function applyColumnDefaults<T extends PostgresColumn>(
  columns: T[],
): T[] {
  return columns.map((column) => ({
    ...column,
    has_default:
      column.default_value !== null ||
      HAS_DEFAULT_DIRECTIVE.test(column.comment ?? ""),
  }));
}
