import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** A git repository in a temporary folder. The test that makes it removes it. */
export interface Repository {
  readonly root: string;
  readonly git: (...args: string[]) => string;
}

/**
 * A copy of a fixture as a git repository with one commit, on the branch
 * `main`. It also serves as a remote: like GitHub, it hands out a commit that
 * is not the tip of a branch.
 */
export function repository(fixture = "sdk"): Repository {
  const root = mkdtempSync(join(tmpdir(), "spec-test-sync-"));
  cpSync(join(here, "fixtures", fixture), root, { recursive: true });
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
  git("init", "--quiet", "--initial-branch=main");
  git("config", "uploadpack.allowAnySHA1InWant", "true");
  git("add", ".");
  git("commit", "--quiet", "--no-verify", "-m", "first");
  return { root, git };
}
