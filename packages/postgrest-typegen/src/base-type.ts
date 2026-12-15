import type { PostgresType } from "./types.ts";

export function resolveBaseType(
  typesById: ReadonlyMap<number, PostgresType>,
  type: PostgresType | undefined,
): PostgresType | undefined {
  if (type?.base_type_id == null) return type;
  return typesById.get(type.base_type_id) ?? type;
}
