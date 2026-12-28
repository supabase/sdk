import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test } from "bun:test";
import {
  loadSpecs,
  ownPackage,
  readCheckout,
  type SpecCheckout,
  specLink,
  SyncError,
} from "../src/index";
import { type Repository, repository as gitRepository } from "./repository";

const here = dirname(fileURLToPath(import.meta.url));
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const fixture = (name: string): SpecCheckout => ({
  root: join(here, "fixtures", name),
  commit: COMMIT,
  dirty: false,
});

const SIGN_OUT = `https://github.com/supabase/sdk/blob/${COMMIT}/packages/capability-matrix/specs/auth/session/sign_out.md?plain=1`;

describe("loadSpecs", () => {
  const { capabilities, retired } = loadSpecs(fixture("sdk"));

  test("reads the spec files that have tests, in the order of their paths", () => {
    expect(
      capabilities.map(({ id, area, group, method }) => ({
        id,
        area,
        group,
        method,
      })),
    ).toEqual([
      {
        id: "auth.session.sign_out",
        area: "auth",
        group: "session",
        method: "sign_out",
      },
      {
        id: "storage.buckets.create_bucket",
        area: "storage",
        group: "buckets",
        method: "create_bucket",
      },
    ]);
  });

  test("keeps a scenario and a scenario template apart, with a link and a backend per test", () => {
    expect(capabilities[0]?.entries).toEqual([
      {
        kind: "scenario",
        test: {
          id: "auth.session.sign_out.local_no_session",
          slug: "local_no_session",
          link: `${SIGN_OUT}#L11`,
          backend: "stack",
        },
      },
      {
        kind: "template",
        examples: [
          {
            id: "auth.session.sign_out.local_404",
            slug: "local_404",
            link: `${SIGN_OUT}#L25`,
            backend: "mock",
          },
          {
            id: "auth.session.sign_out.local_500",
            slug: "local_500",
            link: `${SIGN_OUT}#L26`,
            backend: "mock",
          },
        ],
      },
    ]);
  });

  test("has no retired test when the checkout has no retired list", () => {
    expect(retired.size).toBe(0);
  });

  test("stops at a spec file with invalid tests, and names the line", () => {
    let error: unknown;
    try {
      loadSpecs(fixture("invalid-sdk"));
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(SyncError);
    const [problem, ...rest] = (error as SyncError).problems;
    expect(rest).toEqual([]);
    expect(problem).toStartWith(
      "packages/capability-matrix/specs/auth/session/sign_out.md:10: ",
    );
  });

  test("fails for a folder that is not supabase/sdk", () => {
    expect(() => loadSpecs(fixture("missing"))).toThrow(
      "--specs has to name supabase/sdk: the folder of a checkout, or a commit, tag or branch.",
    );
  });
});

describe("loadSpecs, with specs that do not parse", () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) {
      rmSync(folder, { recursive: true });
    }
  });

  const NAME = "@supabase/sdk-spec-test-sync";
  const PROBLEM =
    "\n  - packages/capability-matrix/specs/auth/session/sign_out.md:10: ";

  /** The invalid fixture, at a commit where this package has `version`. */
  function invalidCheckout(version?: string, dirty = false): SpecCheckout {
    const root = mkdtempSync(join(tmpdir(), "spec-test-sync-"));
    folders.push(root);
    cpSync(join(here, "fixtures", "invalid-sdk"), root, { recursive: true });
    if (version !== undefined) {
      mkdirSync(join(root, "packages/spec-test-sync"), { recursive: true });
      writeFileSync(
        join(root, "packages/spec-test-sync/package.json"),
        JSON.stringify({ name: NAME, version }),
      );
    }
    return { root, commit: COMMIT, dirty };
  }

  const messageOf = (checkout: SpecCheckout, version: string): string => {
    try {
      loadSpecs(checkout, { name: NAME, version });
    } catch (error) {
      return error instanceof SyncError ? error.message : String(error);
    }
    return "";
  };

  test("says to update when the commit has a newer version of this package", () => {
    expect(messageOf(invalidCheckout("0.5.0"), "0.3.1")).toStartWith(
      `Cannot read the specs of supabase/sdk at ${COMMIT}. This is ${NAME} 0.3.1 and that commit has 0.5.0, so its specs are probably written for a newer parser. Update ${NAME} to 0.5.0 or newer and run again.${PROBLEM}`,
    );
  });

  test.each([
    ["the same version", "0.3.1"],
    ["an older version", "0.2.9"],
    ["no version of this package", undefined],
    ["a version that is not three numbers", "next"],
  ])("names both causes when the commit has %s", (_, version) => {
    expect(messageOf(invalidCheckout(version), "0.3.1")).toStartWith(
      `Cannot read the specs of supabase/sdk at ${COMMIT}. Either a spec is invalid there, or the specs are written for a parser that is newer than ${NAME} 0.3.1 and not released yet. In a checkout of supabase/sdk, \`bun run validate\` in packages/capability-matrix tells which.${PROBLEM}`,
    );
  });

  test("compares the versions by their numbers", () => {
    expect(messageOf(invalidCheckout("0.10.0"), "0.9.3")).toContain(
      "and that commit has 0.10.0,",
    );
    expect(messageOf(invalidCheckout("1.0.0-beta.1"), "0.9.3")).toContain(
      "and that commit has 1.0.0-beta.1,",
    );
  });

  test("says so when the specs are not committed", () => {
    expect(messageOf(invalidCheckout("0.3.1", true), "0.3.1")).toStartWith(
      `Cannot read the specs of supabase/sdk at ${COMMIT}, with changes that are not committed. Either `,
    );
  });

  test("names the version of this package by default", () => {
    const self = ownPackage();
    expect(self.name).toBe(NAME);
    expect(self.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(() => loadSpecs(invalidCheckout())).toThrow(
      `${self.name} ${self.version}`,
    );
  });
});

describe("loadSpecs, in a git checkout", () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) {
      rmSync(folder, { recursive: true });
    }
  });

  const SPEC = "packages/capability-matrix/specs/auth/session/sign_out.md";
  const ID = "auth.session.sign_out";

  /** A copy of the fixture as a git repository with one commit. */
  function repository(): Repository {
    const made = gitRepository();
    folders.push(made.root);
    return made;
  }

  /** Rewrites the sign-out spec of a repository. */
  function rewrite(root: string, change: (markdown: string) => string): void {
    const file = join(root, SPEC);
    writeFileSync(file, change(readFileSync(file, "utf8")));
  }

  test("says which tests of a spec file changed since a commit", () => {
    const { root, git } = repository();
    const first = git("rev-parse", "HEAD");
    rewrite(root, (markdown) =>
      markdown
        // A wording change to one scenario.
        .replace("Then the call succeeds", "Then the call returns no error")
        // One cell of one row.
        .replace("| local_500 | 500    |", "| local_500 | 503    |")
        // A new row.
        .replace(
          "| local_500 | 503    |",
          "| local_500 | 503    |\n      | local_429 | 429    |",
        ),
    );
    git("commit", "--quiet", "--no-verify", "-am", "second");

    const specs = loadSpecs(readCheckout(root));

    expect([...(specs.changedSince(first, SPEC) ?? [])].sort()).toEqual([
      `${ID}.local_429`,
      `${ID}.local_500`,
      `${ID}.local_no_session`,
    ]);
    // Nothing changed since the commit the checkout is at.
    expect(specs.changedSince(git("rev-parse", "HEAD"), SPEC)).toEqual(
      new Set(),
    );
  });

  test("finds no change in a test that only moved", () => {
    const { root, git } = repository();
    const first = git("rev-parse", "HEAD");
    rewrite(root, (markdown) =>
      markdown.replace("## Tests", "A new paragraph.\n\n## Tests"),
    );
    git("commit", "--quiet", "--no-verify", "-am", "second");

    const specs = loadSpecs(readCheckout(root));

    expect(specs.changedSince(first, SPEC)).toEqual(new Set());
    // The links of new stubs name the new line all the same.
    const [signOut] = specs.capabilities;
    expect(signOut?.entries[0]).toMatchObject({
      test: { link: expect.stringContaining("#L13") },
    });
  });

  test("cannot say for a commit or a file that the checkout does not have", () => {
    const { root } = repository();
    const specs = loadSpecs(readCheckout(root));
    expect(specs.changedSince("f".repeat(40), SPEC)).toBeUndefined();
    expect(
      specs.changedSince(readCheckout(root).commit, "specs/other.md"),
    ).toBeUndefined();
    expect(specs.changedSince("HEAD", SPEC)).toBeUndefined();
  });

  test("reads the retired tests, by id", () => {
    const { root } = repository();
    writeFileSync(
      join(root, "packages/capability-matrix/specs/retired-tests.yaml"),
      `retired:\n  - id: ${ID}.default_scope\n    date: 2026-12-08\n    replaced_by: ${ID}.local_404\n`,
    );
    expect(loadSpecs(readCheckout(root)).retired).toEqual(
      new Map([
        [
          `${ID}.default_scope`,
          {
            id: `${ID}.default_scope`,
            date: "2026-12-08",
            replacedBy: `${ID}.local_404`,
          },
        ],
      ]),
    );
  });

  test("stops at an invalid retired list", () => {
    const { root } = repository();
    writeFileSync(
      join(root, "packages/capability-matrix/specs/retired-tests.yaml"),
      "retired: 1\n",
    );
    expect(() => loadSpecs(readCheckout(root))).toThrow(
      'packages/capability-matrix/specs/retired-tests.yaml: the file must hold one key, "retired", with a list',
    );
  });
});

describe("specLink", () => {
  test("is a permalink to the line, in the Markdown source", () => {
    expect(
      specLink(
        COMMIT,
        "packages/capability-matrix/specs/auth/session/sign_out.md",
        334,
      ),
    ).toBe(`${SIGN_OUT}#L334`);
  });
});

describe("readCheckout", () => {
  test("reads the commit of this checkout", () => {
    const root = resolve(here, "..", "..", "..");
    const checkout = readCheckout(root);
    expect(checkout.root).toBe(root);
    expect(checkout.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(typeof checkout.dirty).toBe("boolean");
  });

  test("fails for a folder that is not a git checkout", () => {
    const folder = mkdtempSync(join(tmpdir(), "spec-test-sync-"));
    try {
      expect(() => readCheckout(folder)).toThrow(SyncError);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});
