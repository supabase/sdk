import { describe, expect, test } from "bun:test";
import {
  INSERT_MARKER,
  type SpecCapability,
  type SpecEntry,
  type SpecTest,
  type SpecTestReader,
  sync,
  SyncError,
  type SyncInput,
} from "../src/index";
import { ExampleGenerator, exampleReader } from "./language";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const OLD_COMMIT = "89abcdef0123456789abcdef0123456789abcdef";
const SPEC_URL = `https://github.com/supabase/sdk/blob/${COMMIT}/specs`;

// A slug that starts with `mock_` is a test of a `@mock` scenario.
const one = (capabilityId: string, slug: string, line: number): SpecTest => ({
  id: `${capabilityId}.${slug}`,
  slug,
  link: `${SPEC_URL}/${capabilityId.replaceAll(".", "/")}.md?plain=1#L${line}`,
  backend: slug.startsWith("mock_") ? "mock" : "stack",
});

/**
 * A capability by its entries: a number is the line of a scenario, a map is a
 * scenario template with a line per row.
 */
function capability(
  id: string,
  entries: Record<string, number | Record<string, number>>,
): SpecCapability {
  const [area = "", group = "", method = ""] = id.split(".");
  return {
    id,
    area,
    group,
    method,
    entries: Object.entries(entries).map(([slug, value]): SpecEntry =>
      typeof value === "number"
        ? { kind: "scenario", test: one(id, slug, value) }
        : {
            kind: "template",
            examples: Object.entries(value).map(([row, line]) =>
              one(id, row, line),
            ),
          },
    ),
  };
}

const signOut = capability("auth.session.sign_out", {
  local_no_session: 11,
  answers: { local_404: 25 },
});

const SIGN_OUT_FILE = `# Spec tests for auth.session.sign_out

# ${SPEC_URL}/auth/session/sign_out.md?plain=1#L11
test auth.session.sign_out.local_no_session todo
  fail

# ${SPEC_URL}/auth/session/sign_out.md?plain=1#L25
test auth.session.sign_out.local_404 todo
  fail

# ${INSERT_MARKER}
`;

function input(
  overrides: Partial<SyncInput> & { files?: Record<string, string> } = {},
): SyncInput {
  const { files = {}, ...rest } = overrides;
  return {
    capabilities: [signOut],
    statuses: { "auth.session.sign_out": "implemented" },
    output: { auth: "/sdk/tests/spec/auth" },
    generator: new ExampleGenerator(),
    reader: exampleReader,
    read: (path) => files[path],
    commit: COMMIT,
    // No spec file changed since any commit, and no test is retired.
    changedSince: () => new Set(),
    retired: new Map(),
    ...rest,
  };
}

const PATH = "/sdk/tests/spec/auth/session/sign_out.test";

const problemsOf = (syncInput: SyncInput): readonly string[] => {
  try {
    sync(syncInput);
  } catch (error) {
    if (error instanceof SyncError) {
      return error.problems;
    }
    throw error;
  }
  return [];
};

describe("sync, a capability with no test file", () => {
  test("creates the file the generator writes, one stub per test", () => {
    expect(sync(input())).toEqual([
      {
        path: PATH,
        capabilityId: "auth.session.sign_out",
        change: "created",
        content: SIGN_OUT_FILE,
        added: [
          "auth.session.sign_out.local_no_session",
          "auth.session.sign_out.local_404",
        ],
        refreshed: [],
        retired: [],
      },
    ]);
  });

  test("needs tests for a partially implemented capability too", () => {
    const [file] = sync(
      input({
        statuses: { "auth.session.sign_out": "partially_implemented" },
      }),
    );
    expect(file?.change).toBe("created");
  });

  test.each(["not_implemented", "not_applicable", undefined])(
    "writes nothing for a capability with status %p",
    (status) => {
      const statuses: Record<string, string> = status
        ? { "auth.session.sign_out": status }
        : {};
      expect(sync(input({ statuses }))).toEqual([]);
    },
  );

  const bucket = capability("storage.buckets.create_bucket", {
    is_private: 11,
  });
  const both = {
    capabilities: [signOut, bucket],
    statuses: {
      "auth.session.sign_out": "implemented",
      "storage.buckets.create_bucket": "implemented",
    },
  };

  test("leaves out an area that the config does not name", () => {
    expect(sync(input(both)).map((file) => file.capabilityId)).toEqual([
      "auth.session.sign_out",
    ]);
  });

  test("puts each area in its own folder", () => {
    const files = sync(
      input({
        ...both,
        output: { auth: "/sdk/auth/spec", storage: "/sdk/storage/spec" },
      }),
    );
    expect(files.map((file) => file.path)).toEqual([
      "/sdk/auth/spec/session/sign_out.test",
      "/sdk/storage/spec/buckets/create_bucket.test",
    ]);
  });
});

describe("sync, a capability with a test file", () => {
  const grown = capability("auth.session.sign_out", {
    local_no_session: 11,
    answers: { local_404: 25, local_500: 26 },
    global_no_session: 40,
  });

  test("changes nothing when the reader finds every id", () => {
    expect(sync(input({ files: { [PATH]: SIGN_OUT_FILE } }))).toEqual([
      {
        path: PATH,
        capabilityId: "auth.session.sign_out",
        change: "unchanged",
        content: SIGN_OUT_FILE,
        added: [],
        refreshed: [],
        retired: [],
      },
    ]);
  });

  test("adds the stub of a new test above the insertion marker", () => {
    // The owner wrote one body, reordered the tests and indented the marker.
    const owned = `# Spec tests for auth.session.sign_out
import helpers

# ${SPEC_URL}/auth/session/sign_out.md?plain=1#L25
test auth.session.sign_out.local_404 skip no such answer
  fail

# ${SPEC_URL}/auth/session/sign_out.md?plain=1#L11
test auth.session.sign_out.local_no_session
  sign_out()
  expect(session).to_be_none()

  # ${INSERT_MARKER}
end
`;

    const [file] = sync(
      input({ capabilities: [grown], files: { [PATH]: owned } }),
    );

    expect(file?.change).toBe("updated");
    expect(file?.added).toEqual([
      "auth.session.sign_out.local_500",
      "auth.session.sign_out.global_no_session",
    ]);
    expect(file?.content).toBe(
      owned.replace(
        `  # ${INSERT_MARKER}`,
        `# ${SPEC_URL}/auth/session/sign_out.md?plain=1#L26
test auth.session.sign_out.local_500 todo
  fail

# ${SPEC_URL}/auth/session/sign_out.md?plain=1#L40
test auth.session.sign_out.global_no_session todo
  fail

  # ${INSERT_MARKER}`,
      ),
    );
  });

  test("puts the generator's separator below each stub it adds", () => {
    class Spaced extends ExampleGenerator {
      override readonly separator = "\n\n";
    }
    const [file] = sync(
      input({
        capabilities: [grown],
        generator: new Spaced(),
        files: { [PATH]: SIGN_OUT_FILE },
      }),
    );
    expect(file?.content).toEndWith(
      `test auth.session.sign_out.global_no_session todo\n  fail\n\n\n# ${INSERT_MARKER}\n`,
    );
  });

  test("keeps a test whose id the spec no longer has", () => {
    const shrunk = capability("auth.session.sign_out", {
      local_no_session: 11,
    });
    const [file] = sync(
      input({ capabilities: [shrunk], files: { [PATH]: SIGN_OUT_FILE } }),
    );
    expect(file?.change).toBe("unchanged");
  });

  test.each([
    ["no", SIGN_OUT_FILE.replace(`# ${INSERT_MARKER}\n`, "")],
    ["2", `${SIGN_OUT_FILE}# ${INSERT_MARKER}\n`],
  ])("fails when a file that needs a stub has %s markers", (count, text) => {
    expect(
      problemsOf(input({ capabilities: [grown], files: { [PATH]: text } })),
    ).toEqual([
      `${PATH} has ${count} "spec-tests-insert:" lines. It needs one, where the stubs of new tests go: auth.session.sign_out.local_500, auth.session.sign_out.global_no_session`,
    ]);
  });

  test("accepts a file without a marker when it needs no stub", () => {
    const text = SIGN_OUT_FILE.replace(`# ${INSERT_MARKER}\n`, "");
    expect(sync(input({ files: { [PATH]: text } }))[0]?.change).toBe(
      "unchanged",
    );
  });
});

describe("sync, a test whose scenario changed", () => {
  // The file as a sync at an earlier commit left it, with one body written.
  const OLD_URL = SPEC_URL.replace(COMMIT, OLD_COMMIT);
  const synced = `# Spec tests for auth.session.sign_out

# ${OLD_URL}/auth/session/sign_out.md?plain=1#L9
test auth.session.sign_out.local_no_session
  sign_out()

  # ${OLD_URL}/auth/session/sign_out.md?plain=1#L20
test auth.session.sign_out.local_404 todo
  fail

# ${INSERT_MARKER}
`;
  const calls: string[] = [];
  const changed =
    (...ids: string[]): SyncInput["changedSince"] =>
    (commit, path) => {
      calls.push(`${commit} ${path}`);
      return new Set(ids.map((slug) => `auth.session.sign_out.${slug}`));
    };

  test("keeps the link of a test that reads as it did at the link's commit", () => {
    calls.length = 0;
    const [file] = sync(
      input({ changedSince: changed(), files: { [PATH]: synced } }),
    );
    expect(file?.change).toBe("unchanged");
    // The scenario moved from line 9 to line 11, and the link still names 9.
    expect(file?.content).toBe(synced);
    expect(calls).toEqual([
      `${OLD_COMMIT} specs/auth/session/sign_out.md`,
      `${OLD_COMMIT} specs/auth/session/sign_out.md`,
    ]);
  });

  test("moves the link of a changed test to the current commit and line", () => {
    const [file] = sync(
      input({ changedSince: changed("local_404"), files: { [PATH]: synced } }),
    );
    expect(file).toMatchObject({
      change: "updated",
      added: [],
      refreshed: ["auth.session.sign_out.local_404"],
      retired: [],
    });
    // Only the link itself changes: the indent of its line and the body stay.
    expect(file?.content).toBe(
      synced.replace(
        `  # ${OLD_URL}/auth/session/sign_out.md?plain=1#L20`,
        `  # ${SPEC_URL}/auth/session/sign_out.md?plain=1#L25`,
      ),
    );
  });

  test("moves every link whose commit is not in the checkout", () => {
    const [file] = sync(
      input({ changedSince: () => undefined, files: { [PATH]: synced } }),
    );
    expect(file?.refreshed).toEqual([
      "auth.session.sign_out.local_no_session",
      "auth.session.sign_out.local_404",
    ]);
    expect(file?.content).not.toContain(OLD_COMMIT);
  });

  test("does not ask about a link that names the current commit", () => {
    calls.length = 0;
    sync(input({ changedSince: changed(), files: { [PATH]: SIGN_OUT_FILE } }));
    expect(calls).toEqual([]);
  });

  test("leaves a test alone that has no link above it", () => {
    const bare = `test auth.session.sign_out.local_no_session\n  sign_out()\n\ntest auth.session.sign_out.local_404 todo\n  fail\n`;
    const [file] = sync(
      input({ changedSince: () => undefined, files: { [PATH]: bare } }),
    );
    expect(file?.change).toBe("unchanged");
  });

  test("gives a link to the first test below it only", () => {
    // One link, then two tests: the second test has none.
    const shared = `# ${OLD_URL}/auth/session/sign_out.md?plain=1#L9
test auth.session.sign_out.local_no_session todo
  fail

test auth.session.sign_out.local_404 todo
  fail
`;
    const [file] = sync(
      input({
        changedSince: changed("local_404"),
        files: { [PATH]: shared },
      }),
    );
    expect(file?.change).toBe("unchanged");
  });
});

describe("sync, a test whose id is retired", () => {
  const OLD_URL = SPEC_URL.replace(COMMIT, OLD_COMMIT);
  const withOld = `${SIGN_OUT_FILE.replace(`# ${INSERT_MARKER}\n`, "")}  # ${OLD_URL}/auth/session/sign_out.md?plain=1#L30
test auth.session.sign_out.default_scope
  sign_out()

# ${INSERT_MARKER}
`;
  const retired = (replacedBy?: string): SyncInput["retired"] =>
    new Map([
      [
        "auth.session.sign_out.default_scope",
        {
          id: "auth.session.sign_out.default_scope",
          date: "2026-12-08",
          ...(replacedBy ? { replacedBy } : {}),
        },
      ],
    ]);

  test("replaces its link with a line that says so, and keeps the test", () => {
    const [file] = sync(
      input({ retired: retired(), files: { [PATH]: withOld } }),
    );
    expect(file).toMatchObject({
      change: "updated",
      added: [],
      refreshed: [],
      retired: ["auth.session.sign_out.default_scope"],
    });
    expect(file?.content).toBe(
      withOld.replace(
        `${OLD_URL}/auth/session/sign_out.md?plain=1#L30`,
        "spec-test-retired: auth.session.sign_out.default_scope was retired on\n  # 2026-12-08.\n  # Delete this test.",
      ),
    );
  });

  test("names the test that replaces it", () => {
    const [file] = sync(
      input({
        retired: retired("auth.session.sign_out.local_404"),
        files: { [PATH]: withOld },
      }),
    );
    expect(file?.content).toContain(
      [
        "  # spec-test-retired: auth.session.sign_out.default_scope was retired on",
        "  # 2026-12-08 and replaced by auth.session.sign_out.local_404.",
        "  # Delete this test.",
        "",
      ].join("\n"),
    );
  });

  test("keeps every line of the note within 80 columns", () => {
    const [file] = sync(
      input({
        retired: retired("auth.session.sign_out.local_404"),
        files: { [PATH]: withOld },
      }),
    );
    const note = (file?.content ?? "")
      .split("\n")
      .filter((line) => line.startsWith("  # ") && !line.includes("http"));
    expect(note.length).toBeGreaterThan(1);
    expect(note.every((line) => line.length <= 80)).toBe(true);
  });

  test("closes every line of the note when the link is in a block comment", () => {
    const url = `${OLD_URL}/auth/session/sign_out.md?plain=1#L30`;
    const [file] = sync(
      input({
        retired: retired("auth.session.sign_out.local_404"),
        files: { [PATH]: withOld.replace(`# ${url}`, `/* ${url} */`) },
      }),
    );
    const note = (file?.content ?? "")
      .split("\n")
      .filter((line) => line.startsWith("  /* "));
    expect(note.length).toBeGreaterThan(1);
    expect(note.every((line) => line.endsWith(" */"))).toBe(true);
    expect(note.every((line) => line.length <= 80)).toBe(true);
  });

  test("marks it once: a second sync changes nothing", () => {
    const [first] = sync(
      input({ retired: retired(), files: { [PATH]: withOld } }),
    );
    const [second] = sync(
      input({ retired: retired(), files: { [PATH]: first?.content ?? "" } }),
    );
    expect(second?.change).toBe("unchanged");
  });

  test("leaves a test alone whose id the spec does not have and no list retires", () => {
    const [file] = sync(input({ files: { [PATH]: withOld } }));
    expect(file?.change).toBe("unchanged");
  });
});

describe("sync, a generator or a reader that breaks its contract", () => {
  const single = capability("auth.session.sign_out", { local_no_session: 11 });
  const ID = "auth.session.sign_out.local_no_session";

  /** The problems of a sync with one method of the generator replaced. */
  function broken(
    method: "path" | "visitCapability" | "visitTest",
    replacement: (...args: never[]) => unknown,
    reader: SpecTestReader = exampleReader,
  ): readonly string[] {
    const generator = new ExampleGenerator();
    Object.assign(generator, { [method]: replacement });
    return problemsOf(input({ capabilities: [single], generator, reader }));
  }

  test("a stub with no line break at its end", () => {
    expect(
      broken(
        "visitTest",
        (stub: SpecTest) => `# ${stub.link}\ntest ${stub.id} todo`,
      ),
    ).toEqual([`The stub of ${ID} must end with a line break`]);
  });

  test("a stub without its link", () => {
    expect(
      broken("visitTest", (stub: SpecTest) => `test ${stub.id} todo\n`),
    ).toEqual([`The stub of ${ID} must hold its link on one line`]);
  });

  test("a stub that the reader does not find", () => {
    expect(
      broken(
        "visitTest",
        (stub: SpecTest) => `# ${stub.link}\ncase ${stub.id}\n`,
      ),
    ).toEqual([
      `The reader must find the stub of ${ID} once, and finds it 0 times`,
    ]);
  });

  test("a stub that is not marked not implemented", () => {
    expect(
      broken(
        "visitTest",
        (stub: SpecTest) => `# ${stub.link}\ntest ${stub.id}\n`,
      ),
    ).toEqual([
      `The stub of ${ID} must read back as not_implemented, and reads as implemented`,
    ]);
  });

  test("a file that drops its stubs", () => {
    expect(
      broken(
        "visitCapability",
        (_: SpecCapability, body: { insertMarker: string }) =>
          `# ${body.insertMarker}\n`,
      ),
    ).toEqual([
      `The stub of ${ID} must hold its link on one line`,
      `The reader must find the stub of ${ID} once, and finds it 0 times`,
    ]);
  });

  test("a file without the insertion marker", () => {
    expect(
      broken(
        "visitCapability",
        (_: SpecCapability, body: { stubs: string[] }) => body.stubs.join("\n"),
      ),
    ).toEqual([
      "The test file of auth.session.sign_out must hold the insertion marker on one line",
    ]);
  });

  test("a visit that returns no text", () => {
    expect(broken("visitTest", () => undefined)).toEqual([
      `The generator must return the stub of ${ID} as a string`,
    ]);
  });

  test.each(["../sign_out.test", "/tmp/sign_out.test", ""])(
    "a path outside the output folder: %p",
    (path) => {
      expect(broken("path", () => path)).toEqual([
        "The generator's path must be inside the output folder, for auth.session.sign_out",
      ]);
    },
  );

  test("one path for two capabilities", () => {
    const refresh = capability("auth.session.refresh_session", {
      refreshes: 9,
    });
    class OneFile extends ExampleGenerator {
      override path(): string {
        return "session.test";
      }
    }
    expect(
      problemsOf(
        input({
          capabilities: [single, refresh],
          statuses: {
            "auth.session.sign_out": "implemented",
            "auth.session.refresh_session": "implemented",
          },
          generator: new OneFile(),
        }),
      ),
    ).toEqual([
      "The generator gives auth.session.sign_out and auth.session.refresh_session the same file: /sdk/tests/spec/auth/session.test",
    ]);
  });

  test("one name for two tests of a capability", () => {
    const twins = capability("auth.session.sign_out", {
      local_no_session: 11,
      local__no_session: 19,
      global_no_session: 27,
    });
    class Named extends ExampleGenerator {
      override testName(named: SpecTest): string {
        return named.slug.replaceAll(/_+/g, " ");
      }
    }
    expect(
      problemsOf(input({ capabilities: [twins], generator: new Named() })),
    ).toEqual([
      "The generator gives auth.session.sign_out.local_no_session and auth.session.sign_out.local__no_session the same name: local no session",
    ]);
  });

  describe("in an SDK that marks its stubs with the backend", () => {
    const mocked = capability("auth.session.sign_out", {
      local_no_session: 11,
      mock_local_500: 26,
    });
    // `test <id> todo mock` is the stub of a test that answers the request.
    class Marking extends ExampleGenerator {
      override visitTest(stub: SpecTest): string {
        const mark = stub.backend === "mock" ? " mock" : "";
        return `# ${stub.link}\ntest ${stub.id} todo${mark}\n  fail\n`;
      }
    }
    const reading =
      (marker: string): SpecTestReader =>
      (text) =>
        text.split("\n").flatMap((line, at) => {
          const match = /^test (\S+) todo( \w+)?$/.exec(line);
          return match === null
            ? []
            : [
                {
                  id: match[1] ?? "",
                  state: "not_implemented" as const,
                  backend:
                    match[2] === marker
                      ? ("mock" as const)
                      : ("stack" as const),
                  line: at + 1,
                },
              ];
        });

    test("hands the backend of each test to the generator", () => {
      const [file] = sync(
        input({
          capabilities: [mocked],
          generator: new Marking(),
          reader: reading(" mock"),
        }),
      );
      expect(file?.content).toContain(
        "test auth.session.sign_out.local_no_session todo\n",
      );
      expect(file?.content).toContain(
        "test auth.session.sign_out.mock_local_500 todo mock\n",
      );
    });

    test("fails when a stub reads back with another backend", () => {
      expect(
        problemsOf(
          input({
            capabilities: [mocked],
            generator: new Marking(),
            reader: reading(" stubbed"),
          }),
        ),
      ).toEqual([
        "The stub of auth.session.sign_out.mock_local_500 must read back as a mock test, and reads as a stack test",
      ]);
    });
  });

  test("a reader that sees an owner's test differently after a sync", () => {
    // It takes the state of every test from the last one in the file.
    const lastWins: SpecTestReader = (text) => {
      const found = exampleReader(text);
      const state = found.at(-1)?.state ?? "implemented";
      return found.map((each) => ({ ...each, state }));
    };
    const owned = `test ${ID}\n  sign_out()\n\n# ${INSERT_MARKER}\n`;
    const grown = capability("auth.session.sign_out", {
      local_no_session: 11,
      global_no_session: 27,
    });
    expect(
      problemsOf(
        input({
          capabilities: [grown],
          reader: lastWins,
          files: { [PATH]: owned },
        }),
      ),
    ).toEqual([`Syncing ${PATH} changes how the reader sees ${ID}`]);
  });
});
