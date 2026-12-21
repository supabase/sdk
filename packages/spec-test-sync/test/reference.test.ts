import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, test } from "bun:test";
import {
  loadSpecs,
  type OpenedSpecs,
  openSpecs,
  SyncError,
} from "../src/index";
import { type Repository, repository } from "./repository";

const SPEC = "packages/capability-matrix/specs/auth/session/sign_out.md";
const ID = "auth.session.sign_out";

const folders: string[] = [];
const opened: OpenedSpecs[] = [];
afterEach(() => {
  for (const specs of opened.splice(0)) {
    specs.close();
  }
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true });
  }
});

/** A repository that stands in for supabase/sdk on GitHub. */
function remote(): Repository & { url: string } {
  const made = repository();
  folders.push(made.root);
  return { ...made, url: pathToFileURL(made.root).href };
}

/** Opens specs that the test closes when it is over. */
function open(reference: string, cwd: string, url?: string): OpenedSpecs {
  const specs = openSpecs(reference, cwd, url);
  opened.push(specs);
  return specs;
}

const messageOf = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    return error instanceof SyncError ? error.message : String(error);
  }
  return "";
};

describe("openSpecs, for a folder", () => {
  test("reads the checkout as it is, from the working directory", () => {
    const { root, git } = remote();
    const specs = open(".", root);

    expect(specs.checkout).toEqual({
      root,
      commit: git("rev-parse", "HEAD"),
      dirty: false,
    });

    // The folder is the checkout of the person running sync. It stays.
    specs.close();
    expect(existsSync(join(root, SPEC))).toBe(true);
  });

  test("sees what is not committed there", () => {
    const { root } = remote();
    writeFileSync(
      join(root, SPEC),
      `${readFileSync(join(root, SPEC), "utf8")}\n`,
    );
    expect(open(root, "/").checkout.dirty).toBe(true);
  });

  test("fails for a folder that is not a git checkout", () => {
    const { root } = remote();
    rmSync(join(root, ".git"), { recursive: true });
    expect(messageOf(() => open(root, "/"))).toStartWith(
      `Cannot read the commit of ${root}. A folder that --specs names has to be a git checkout`,
    );
  });
});

describe("openSpecs, for a commit, a tag or a branch", () => {
  test("fetches each of them, and only the files a run reads", () => {
    const { root, git, url } = remote();
    const first = git("rev-parse", "HEAD");
    git("tag", "capability-matrix/v1.0.0");
    writeFileSync(join(root, "README.md"), "Not a spec\n");
    writeFileSync(
      join(root, "packages/spec-test-sync-package.json"),
      "Not the package\n",
    );
    git("add", ".");
    git("commit", "--quiet", "--no-verify", "-m", "second");
    const second = git("rev-parse", "HEAD");

    for (const [reference, commit] of [
      ["main", second],
      ["capability-matrix/v1.0.0", first],
      // Not the tip of a branch any more.
      [first, first],
    ] as const) {
      const { checkout } = open(reference, root, url);
      expect(checkout.commit).toBe(commit);
      expect(checkout.dirty).toBe(false);
      expect(checkout.root).not.toBe(root);
      expect(existsSync(join(checkout.root, SPEC))).toBe(true);
      expect(existsSync(join(checkout.root, "README.md"))).toBe(false);
    }
  });

  test("leaves nothing behind once it is closed", () => {
    const { root, url } = remote();
    const specs = open("main", root, url);
    expect(existsSync(specs.checkout.root)).toBe(true);
    specs.close();
    expect(existsSync(specs.checkout.root)).toBe(false);
  });

  // A repack that git starts after a fetch, or a file system monitor that the
  // settings of the person running this turn on, would still be writing to
  // the folder when it is removed.
  test("keeps git from working in the background on what it fetched", () => {
    const { root, url } = remote();
    const fetched = open("main", root, url).checkout.root;
    const setting = (name: string): string =>
      execFileSync("git", ["-C", fetched, "config", "--local", "--get", name], {
        encoding: "utf8",
      }).trim();

    expect(setting("maintenance.auto")).toBe("false");
    expect(setting("gc.auto")).toBe("0");
    expect(setting("core.fsmonitor")).toBe("false");
  });

  test("fetches an older commit when a run asks what changed since", () => {
    const { root, git, url } = remote();
    const first = git("rev-parse", "HEAD");
    writeFileSync(
      join(root, SPEC),
      readFileSync(join(root, SPEC), "utf8").replace(
        "Then the call succeeds",
        "Then the call returns no error",
      ),
    );
    git("commit", "--quiet", "--no-verify", "-am", "second");

    const specs = loadSpecs(open("main", root, url).checkout);

    expect(specs.changedSince(first, SPEC)).toEqual(
      new Set([`${ID}.local_no_session`]),
    );
    // A commit that supabase/sdk does not have: asked for once, and unknown.
    expect(specs.changedSince("f".repeat(40), SPEC)).toBeUndefined();
    expect(specs.changedSince("f".repeat(40), SPEC)).toBeUndefined();
  });

  test("fails for a name that supabase/sdk does not have", () => {
    const { root, url } = remote();
    const message = messageOf(() => open("no-such-branch", root, url));
    expect(message).toStartWith(
      `Cannot fetch no-such-branch of supabase/sdk from ${url}: `,
    );
    expect(message).toEndWith(
      ` --specs takes a commit, a tag or a branch of supabase/sdk, or the folder of a checkout, and there is no folder ${join(root, "no-such-branch")}.`,
    );
    expect(message).not.toContain("40 characters");
  });

  test("says that a commit needs all 40 characters", () => {
    const { root, git, url } = remote();
    const short = git("rev-parse", "--short=12", "HEAD");
    expect(messageOf(() => open(short, root, url))).toContain(
      ". A commit has to be named by all 40 characters. --specs takes ",
    );
  });

  test.each([["--upload-pack=touch"], ["+main:main"], ["../no-such-folder"]])(
    "rejects %p, which is no folder and no name",
    (reference) => {
      const { root, url } = remote();
      expect(messageOf(() => open(reference, root, url))).toStartWith(
        `--specs names ${JSON.stringify(reference)}, which is no folder (`,
      );
    },
  );
});
