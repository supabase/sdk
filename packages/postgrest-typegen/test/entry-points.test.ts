import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";

import packageJson from "../package.json" with { type: "json" };

const packageRoot = join(import.meta.dir, "..");
const transpiler = new Bun.Transpiler({ loader: "ts" });

const runtimeImports = (file: string): Set<string> => {
  const reached = new Set<string>();
  const pending = [file];
  for (let current = pending.pop(); current; current = pending.pop()) {
    if (reached.has(current)) continue;
    reached.add(current);
    for (const { path } of transpiler.scanImports(
      readFileSync(current, "utf8"),
    )) {
      const resolved = Bun.resolveSync(path, dirname(current));
      const inPackage =
        resolved.startsWith(packageRoot) &&
        !resolved.includes(`${sep}node_modules${sep}`);
      if (inPackage) pending.push(resolved);
      else reached.add(path);
    }
  }
  return reached;
};

const subpaths = Object.entries(packageJson.exports).filter(
  ([subpath]) => subpath !== ".",
);

describe("subpath entry points", () => {
  test.each(subpaths)("%s never loads ArkType", (_, conditions) => {
    const reached = runtimeImports(join(packageRoot, conditions.bun));
    expect(reached).not.toContain("arktype");
    expect(reached).not.toContain(join(packageRoot, "src/validation.ts"));
  });

  test("the root still exports the validator", () => {
    expect(runtimeImports(join(packageRoot, "src/index.ts"))).toContain(
      "arktype",
    );
  });
});
