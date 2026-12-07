import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";
import {
  loadCapabilities,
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

describe("loadCapabilities", () => {
  const capabilities = loadCapabilities(fixture("sdk"));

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

  test("stops at a spec file with invalid tests, and names the line", () => {
    let error: unknown;
    try {
      loadCapabilities(fixture("invalid-sdk"));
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
    expect(() => loadCapabilities(fixture("missing"))).toThrow(
      "This package has to run from a checkout of supabase/sdk.",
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
