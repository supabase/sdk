import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { describe, it, expect } from "bun:test";
import { checkStructural, checkSpecs, listSpecFiles } from "../src/structural";
import type { LoadedArea } from "../src/types";

function area(file: string, areaName: string, features: unknown[]): LoadedArea {
  return {
    file,
    area: {
      area: areaName,
      title: "T",
      description: "d",
      features: features as never,
    },
  };
}

describe("checkStructural", () => {
  it("passes a clean single file", () => {
    const a = area("/x/auth.yaml", "auth", [
      { id: "auth.f", name: "F", description: "d" },
    ]);
    expect(checkStructural([a])).toEqual([]);
  });

  it("flags area not matching filename", () => {
    const a = area("/x/storage.yaml", "auth", [
      { id: "auth.f", name: "F", description: "d" },
    ]);
    expect(
      checkStructural([a]).some((f) =>
        f.message.includes("does not match filename"),
      ),
    ).toBe(true);
  });

  it("flags id without the area prefix", () => {
    const a = area("/x/auth.yaml", "auth", [
      { id: "storage.f", name: "F", description: "d" },
    ]);
    expect(
      checkStructural([a]).some((f) => f.message.includes("must start with")),
    ).toBe(true);
  });

  it("flags a duplicate id across files", () => {
    const a = area("/x/auth.yaml", "auth", [
      { id: "auth.f", name: "F", description: "d" },
    ]);
    const b = area("/x/auth.yaml", "auth", [
      { id: "auth.f", name: "F2", description: "d" },
    ]);
    expect(
      checkStructural([a, b]).some((f) =>
        f.message.includes("duplicate feature id"),
      ),
    ).toBe(true);
  });
});

describe("checkSpecs", () => {
  // Specs live at specs/<area>/<namespace>/<method>.md and resolve to a
  // three-segment feature id `area.namespace.method`.
  function makeSpecsDir(files: Record<string, string>): string {
    const tmp = mkdtempSync(join(tmpdir(), "specs-"));
    for (const [rel, content] of Object.entries(files)) {
      const parts = rel.split("/");
      // Ensure all parent dirs exist.
      if (parts.length > 1)
        mkdirSync(join(tmp, ...parts.slice(0, -1)), { recursive: true });
      writeFileSync(join(tmp, rel), content);
    }
    return tmp;
  }

  it("passes when every spec has a matching feature id", () => {
    const dir = makeSpecsDir({ "auth/sign_in/sign_up.md": "# Sign Up" });
    expect(checkSpecs(dir, new Set(["auth.sign_in.sign_up"]))).toEqual([]);
  });

  it("errors on a spec with no matching feature id", () => {
    const dir = makeSpecsDir({ "auth/sign_in/orphan.md": "# Orphan" });
    const findings = checkSpecs(dir, new Set(["auth.sign_in.sign_up"]));
    expect(findings).toHaveLength(1);
    expect(findings[0].level).toBe("error");
    expect(findings[0].message).toContain("auth.sign_in.orphan");
  });

  it("passes for a known spec and errors for an orphan in the same dir", () => {
    const dir = makeSpecsDir({
      "auth/sign_in/sign_up.md": "# Sign Up",
      "auth/sign_in/ghost.md": "# Ghost",
    });
    const findings = checkSpecs(dir, new Set(["auth.sign_in.sign_up"]));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain("auth.sign_in.ghost");
  });

  it("ignores non-.md files in subdirectories", () => {
    const dir = makeSpecsDir({
      "auth/sign_in/sign_up.md": "ok",
      "auth/sign_in/draft.txt": "skip",
    });
    expect(checkSpecs(dir, new Set(["auth.sign_in.sign_up"]))).toEqual([]);
  });

  it("returns empty when the specs directory does not exist", () => {
    expect(checkSpecs("/nonexistent/specs-dir-xyzzy", new Set())).toEqual([]);
  });

  it("lists the spec files at the expected depth, sorted, with their ids", () => {
    const dir = makeSpecsDir({
      "storage/file_buckets/upload.md": "# Upload",
      "auth/sign_in/sign_up.md": "# Sign Up",
      "auth/NOTES.md": "wrong depth",
      "TEMPLATE.md": "wrong depth",
    });
    expect(listSpecFiles(dir)).toEqual([
      {
        id: "auth.sign_in.sign_up",
        file: join(dir, "auth", "sign_in", "sign_up.md"),
      },
      {
        id: "storage.file_buckets.upload",
        file: join(dir, "storage", "file_buckets", "upload.md"),
      },
    ]);
  });
});
