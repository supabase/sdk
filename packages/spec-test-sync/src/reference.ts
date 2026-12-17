import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { SyncError } from "./errors.ts";
import {
  PACKAGE_JSON,
  readCheckout,
  type SpecCheckout,
  SPECS,
} from "./spec.ts";

/** Where a commit, a tag or a branch of supabase/sdk is fetched from. */
export const SDK_REMOTE = "https://github.com/supabase/sdk.git";

/** How long one fetch may take. */
const FETCH_TIMEOUT_MS = 120_000;

/**
 * What a commit, a tag or a branch may be named. It keeps an option of git,
 * and a refspec, out of the fetch.
 */
const REF_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** A commit that is cut short. git only fetches one by all 40 characters. */
const SHORT_COMMIT = /^[0-9a-f]{7,39}$/;

/**
 * The settings of the folder that specs are fetched into. They keep git from
 * working on it in the background: a repack after a fetch, which is git's
 * default, and a file system monitor, which the person running this may have
 * turned on. The folder is removed when the run is over, and such a process
 * can still be writing to it then, so that the removal fails.
 */
const NOTHING_IN_THE_BACKGROUND: readonly (readonly [string, string])[] = [
  ["maintenance.auto", "false"],
  ["gc.auto", "0"],
  ["core.fsmonitor", "false"],
];

/** The specs that one run reads. */
export interface OpenedSpecs {
  readonly checkout: SpecCheckout;
  /** Removes what opening the specs left behind. */
  readonly close: () => void;
}

/** Opens the specs that a reference names, for a run in `cwd`. */
export type OpenSpecs = (reference: string, cwd: string) => OpenedSpecs;

const isFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** What git said last when it failed, or why it could not run. */
function gitFailure(error: unknown): string {
  const { code, stderr } = error as { code?: string; stderr?: string };
  if (code === "ENOENT") {
    return "git is not installed";
  }
  if (code === "ETIMEDOUT") {
    return `git did not finish within ${FETCH_TIMEOUT_MS / 1000} seconds`;
  }
  const lines = (stderr ?? "").trim().split("\n");
  return (
    lines.at(-1) || (error instanceof Error ? error.message : "git failed")
  );
}

/**
 * Fetches one commit of supabase/sdk into a temporary folder, and checks out
 * the spec files and the `package.json` of this package there. The history
 * stays behind: a run that needs an older commit fetches it then.
 */
function fetchSpecs(
  reference: string,
  remote: string,
  folder: string,
): OpenedSpecs {
  if (!REF_NAME.test(reference)) {
    throw new SyncError(
      `--specs names ${JSON.stringify(reference)}, which is no folder (${folder}) and not the name of a commit, a tag or a branch of supabase/sdk.`,
    );
  }
  const root = mkdtempSync(join(tmpdir(), "spec-tests-sdk-"));
  const close = (): void => rmSync(root, { recursive: true, force: true });
  const git = (...args: string[]): void => {
    execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: FETCH_TIMEOUT_MS,
      // A fetch that needs a password fails. It must not wait for one.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  };
  const fetch = (name: string): void =>
    git("fetch", "--quiet", "--depth", "1", remote, name);

  try {
    git("init", "--quiet");
    for (const [setting, value] of NOTHING_IN_THE_BACKGROUND) {
      git("config", setting, value);
    }
    fetch(reference);
    git(
      "sparse-checkout",
      "set",
      "--no-cone",
      `/${SPECS}/`,
      `/${PACKAGE_JSON}`,
    );
    git(
      "-c",
      "advice.detachedHead=false",
      "checkout",
      "--quiet",
      "--detach",
      "FETCH_HEAD",
    );
  } catch (error) {
    close();
    const hint = SHORT_COMMIT.test(reference)
      ? " A commit has to be named by all 40 characters."
      : "";
    throw new SyncError(
      `Cannot fetch ${reference} of supabase/sdk from ${remote}: ${gitFailure(error)}.${hint} --specs takes a commit, a tag or a branch of supabase/sdk, or the folder of a checkout, and there is no folder ${folder}.`,
    );
  }

  const fetched = new Map<string, boolean>();
  try {
    return {
      checkout: {
        ...readCheckout(root),
        fetch: (commit) => {
          let found = fetched.get(commit);
          if (found === undefined) {
            try {
              fetch(commit);
              found = true;
            } catch {
              found = false;
            }
            fetched.set(commit, found);
          }
          return found;
        },
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}

/**
 * Opens the specs that `--specs` names. A folder is a checkout of
 * supabase/sdk and is read as it is, with what is not committed there.
 * Anything else is a commit, a tag or a branch of supabase/sdk, which is
 * fetched from `remote` with git. A folder wins over a branch of its name.
 */
export function openSpecs(
  reference: string,
  cwd: string,
  remote: string = SDK_REMOTE,
): OpenedSpecs {
  const folder = resolve(cwd, reference);
  return isFolder(folder)
    ? { checkout: readCheckout(folder), close: () => {} }
    : fetchSpecs(reference, remote, folder);
}
