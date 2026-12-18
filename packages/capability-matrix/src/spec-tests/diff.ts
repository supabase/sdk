// What a change to the spec files does to the test ids: the check behind "an
// id never changes and is never reused".
import { readFileSync } from "node:fs";
import { listSpecFiles } from "../structural";
import { changedSpecTests, rebackedSpecTests } from "./compare";
import type { SpecTests } from "./model";
import { parseSpecTests } from "./parse";

/** The valid `## Tests` sections of a specs directory, by capability id. */
export function readSpecTests(specsDir: string): Map<string, SpecTests> {
  const specs = new Map<string, SpecTests>();
  for (const { id, file } of listSpecFiles(specsDir)) {
    const result = parseSpecTests(readFileSync(file, "utf8"), id);
    if (result.status === "valid") {
      specs.set(id, result.tests);
    }
  }
  return specs;
}

export interface SpecTestsDiff {
  /**
   * Ids that `base` has and `head` has not, and that are not retired: each
   * needs an entry in the retired list.
   */
  removed: string[];
  /**
   * Ids whose scenario gained or lost its `@mock` tag in `head`. Each is
   * another test, so it needs a new id.
   */
  rebacked: string[];
  /**
   * Ids whose test reads differently in `head`. Whether one needs a new id
   * is the author's call: no code can tell a clarification from a changed
   * test, so these are listed and never fail.
   */
  changed: string[];
}

/** Compares the tests of two versions of the specs. */
export function diffSpecTests(
  base: ReadonlyMap<string, SpecTests>,
  head: ReadonlyMap<string, SpecTests>,
  retired: ReadonlySet<string>,
): SpecTestsDiff {
  const headIds = new Set(
    [...head.values()].flatMap((spec) => spec.tests.map((test) => test.id)),
  );
  const removed: string[] = [];
  const rebacked: string[] = [];
  const changed: string[] = [];
  for (const [capabilityId, before] of base) {
    for (const test of before.tests) {
      if (!headIds.has(test.id) && !retired.has(test.id)) {
        removed.push(test.id);
      }
    }
    const after = head.get(capabilityId);
    if (after !== undefined) {
      rebacked.push(...rebackedSpecTests(before, after));
      changed.push(...changedSpecTests(before, after));
    }
  }
  return { removed, rebacked, changed };
}
