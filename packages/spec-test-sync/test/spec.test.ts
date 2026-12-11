import { execFileSync } from "node:child_process";
import {
  cpSync,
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
  readCheckout,
  type SpecCheckout,
  specLink,
  SyncError,
} from "../src/index";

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

  test("fails outside a checkout of supabase/sdk", () => {
    expect(() => loadSpecs(fixture("missing"))).toThrow(
      "This package has to run from a checkout of supabase/sdk.",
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
  function repository(): { root: string; git: (...args: string[]) => string } {
    const root = mkdtempSync(join(tmpdir(), "spec-test-sync-"));
    folders.push(root);
    cpSync(join(here, "fixtures", "sdk"), root, { recursive: true });
    const git = (...args: string[]): string =>
      execFileSync(
        "git",
        [
          "-C",
          root,
          "-c",
          "user.name=test",
          "-c",
          "user.email=test@example.com",
          "-c",
          "commit.gpgsign=false",
          ...args,
        ],
        { encoding: "utf8" },
      ).trim();
    git("init", "--quiet");
    git("add", ".");
    git("commit", "--quiet", "--no-verify", "-m", "first");
    return { root, git };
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
