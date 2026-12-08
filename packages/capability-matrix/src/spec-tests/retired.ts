// The retired tests: ids that a spec once had and that are never used again.
// An SDK that still has a test under such an id is told to delete it.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import type { Finding } from "../types";

/** The file that lists the retired tests, in the specs directory. */
export const RETIRED_TESTS_FILE = "retired-tests.yaml";

export interface RetiredTest {
  /** The qualified id, `<capability id>.<slug>`. */
  id: string;
  /** The day the test was retired, as `YYYY-MM-DD`. */
  date: string;
  /** The qualified id of the test that replaces it, when one does. */
  replacedBy?: string;
}

/** A qualified test id: area, group, method and slug. */
const QUALIFIED_ID = /^[a-z0-9_]+(\.[a-z0-9_]+){3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KNOWN_KEYS = ["id", "date", "replaced_by"];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A day that exists. `Date` rolls 30 February over, so it has to read back. */
function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE.test(value)) {
    return false;
  }
  const day = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value
  );
}

/**
 * Reads the retired tests of a specs directory. A directory without the file
 * has none.
 */
export function loadRetiredTests(specsDir: string): {
  retired: RetiredTest[];
  findings: Finding[];
} {
  const file = join(specsDir, RETIRED_TESTS_FILE);
  const findings: Finding[] = [];
  const problem = (message: string): void => {
    findings.push({ level: "error", file, message });
  };
  if (!existsSync(file)) {
    return { retired: [], findings };
  }

  let document: unknown;
  try {
    document = parse(readFileSync(file, "utf8"));
  } catch (error) {
    problem(`YAML parse error: ${(error as Error).message}`);
    return { retired: [], findings };
  }
  if (!isRecord(document) || !Array.isArray(document.retired)) {
    problem('the file must hold one key, "retired", with a list');
    return { retired: [], findings };
  }

  const retired: RetiredTest[] = [];
  const seen = new Set<string>();
  document.retired.forEach((entry: unknown, at: number) => {
    const where = `retired[${at}]`;
    if (!isRecord(entry)) {
      problem(`${where} must be a map with "id" and "date"`);
      return;
    }
    const before = findings.length;
    for (const key of Object.keys(entry)) {
      if (!KNOWN_KEYS.includes(key)) {
        problem(`${where} has the unknown key "${key}"`);
      }
    }
    const { id, date, replaced_by: replacedBy } = entry;
    if (typeof id !== "string" || !QUALIFIED_ID.test(id)) {
      problem(
        `${where}.id must be a qualified test id, <area>.<group>.<method>.<slug>`,
      );
    } else if (seen.has(id)) {
      problem(`${where}.id "${id}" is listed twice`);
    }
    // An unquoted YAML date is a string here: YAML 1.2 has no date type.
    if (!isDate(date)) {
      problem(`${where}.date must be a day, as YYYY-MM-DD`);
    }
    if (
      replacedBy !== undefined &&
      (typeof replacedBy !== "string" || !QUALIFIED_ID.test(replacedBy))
    ) {
      problem(`${where}.replaced_by must be a qualified test id`);
    } else if (replacedBy !== undefined && replacedBy === id) {
      problem(`${where}.replaced_by names the retired id itself`);
    }
    if (findings.length > before) {
      return;
    }
    seen.add(id as string);
    retired.push({
      id: id as string,
      date: date as string,
      ...(replacedBy === undefined ? {} : { replacedBy: replacedBy as string }),
    });
  });
  return { retired, findings };
}

/** A test that a spec file has today. */
export interface LiveTest {
  id: string;
  file: string;
  line: number;
}

/**
 * Holds the retired list against the tests the specs have today: a retired
 * id is never used again, and a replacement is a test that exists or existed.
 */
export function checkRetiredTests(
  retired: readonly RetiredTest[],
  live: readonly LiveTest[],
  retiredFile: string,
): Finding[] {
  const findings: Finding[] = [];
  const retiredIds = new Set(retired.map((test) => test.id));
  const liveIds = new Set(live.map((test) => test.id));
  for (const test of live) {
    if (retiredIds.has(test.id)) {
      findings.push({
        level: "error",
        file: test.file,
        line: test.line,
        message: `test id "${test.id}" is retired (${RETIRED_TESTS_FILE}). A retired id is never used again: give the test a new id`,
      });
    }
  }
  for (const test of retired) {
    if (
      test.replacedBy !== undefined &&
      !liveIds.has(test.replacedBy) &&
      !retiredIds.has(test.replacedBy)
    ) {
      findings.push({
        level: "error",
        file: retiredFile,
        message: `"${test.id}" is replaced by "${test.replacedBy}", which no spec has and which is not retired either`,
      });
    }
  }
  return findings;
}
