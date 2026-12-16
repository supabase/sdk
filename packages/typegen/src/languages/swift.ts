import type { Dirent } from "node:fs";
import {
  access,
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import type {
  ChoiceOptionSpec,
  Host,
  SpawnResult,
  StringOptionSpec,
  TypegenLanguage,
} from "../contract.ts";
import {
  InvalidOptionError,
  ToolNotInstalledError,
  TypegenError,
} from "../errors.ts";
import { externalLanguage, spawnTool, toolFailed } from "./external.ts";
import {
  type ReleaseDependencies,
  releaseAsset,
  releaseBinary,
  releaseDependencies,
  ReleaseUnavailableError,
} from "./swift-release.ts";

const SWIFT_ACCESS_CONTROL = "swift-access-control";
const SWIFT_TYPEGEN_SOURCE = "swift-typegen-source";
const BINARY = "supabase-typegen";
const SOURCE = "https://github.com/supabase/supabase-swift";
const REPOSITORY = /github\.com[/:]supabase\/supabase-swift(\.git)?\/?$/i;
const PACKAGE_PATH = "tools/supabase-typegen";
const TOOLCHAIN = "Swift 6.2 / Xcode 26";
const FIRST_RELEASE = "3.0.0-alpha.1";
/** The major version whose latest release is the default without a pin. */
const MAJOR = 3;
/** The only revision form ever passed to git, so a pin cannot smuggle in an option. */
const COMMIT = /^[0-9a-f]{40}$/;
/** Lowercase hex that could be an abbreviated commit; git abbreviates to 7 characters by default. */
const SHORT_COMMIT = /^[0-9a-f]{7,39}$/;
/** Branch names git accepts, minus anything that could read as an option or a refspec. */
const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]+$/;
/** How far below `cwd` a monorepo's lockfiles are searched when no parent has one. */
const SEARCH_DEPTH = 2;
/** Folders that hold dependencies, build output or history, never an app's lockfile. */
const SKIPPED_FOLDERS = new Set([
  ".git",
  ".build",
  "node_modules",
  "Pods",
  "DerivedData",
]);

/**
 * The flag `supabase gen types` already exposes, narrowed to the two levels
 * `supabase-typegen` accepts. The in-process generator it replaces also took
 * `private` and `package`; those now fail validation before anything runs.
 */
const swiftAccessControl = {
  name: SWIFT_ACCESS_CONTROL,
  audience: "user",
  kind: "choice",
  choices: ["internal", "public"],
  default: "internal",
  help: "Access control for Swift generated types.",
} satisfies ChoiceOptionSpec;

/** Which supabase-swift source `supabase-typegen` is built from. */
const swiftTypegenSource = {
  name: SWIFT_TYPEGEN_SOURCE,
  audience: "user",
  kind: "string",
  help: "Which supabase-typegen to run: a supabase-swift version (3.0.0-alpha.1), whose verified prebuilt binary is downloaded, or a branch (main), a full commit SHA, or a local checkout (./supabase-swift), built from source. Default: the supabase-swift pin in the nearest Package.resolved, else the latest 3.x release.",
} satisfies StringOptionSpec;

const installHint = `Install git and ${TOOLCHAIN} or newer, which build \`${BINARY}\` from supabase-swift's source when no verified prebuilt binary is available: for a branch, a commit or a local checkout, a platform without a prebuilt binary, or a release without one. Pass --${SWIFT_TYPEGEN_SOURCE} to choose that source: a version, a branch, a full commit SHA or a local checkout.`;

const swiftError = (message: string) =>
  new TypegenError({ language: "swift", message });

const sourceError = (message: string) =>
  new InvalidOptionError({
    language: "swift",
    option: SWIFT_TYPEGEN_SOURCE,
    message,
  });

export interface SwiftDependencies {
  /** `process.platform`. Windows is not supported. */
  readonly platform: string;
  /** `process.arch`, which picks the prebuilt release archive. */
  readonly arch: string;
  /**
   * How the prebuilt binary of a release is downloaded and verified, given
   * the cache directory. `undefined` always builds from source.
   */
  readonly releases: ((cache: string) => ReleaseDependencies) | undefined;
  /** Where the source build makes its scratch checkout and runs its lookups. */
  readonly temporaryDirectory: () => string;
  /** Progress the user should see while the generator is chosen and built. */
  readonly log: (message: string) => void;
  /**
   * `process.getuid()`. A `Package.resolved` owned by anyone else is ignored,
   * so another user's file in a shared parent such as `/tmp` cannot pick the
   * commit that gets built. `undefined` skips the check.
   */
  readonly userId: () => number | undefined;
}

/**
 * Swift runs `supabase-typegen` from supabase-swift, which reads the document
 * on stdin and writes one file of `@Table` structs to stdout. The source is
 * what `swift-typegen-source` names (`parseTypegenSource`), else the nearest
 * `Package.resolved` pin (`findPin`), else the latest 3.x release. For a
 * version, the release's prebuilt binary is downloaded, verified and cached
 * (`releaseBinary`). A branch, a commit, a platform without a prebuilt binary
 * and a release without one or without an attestation are built from source
 * with the user's own `git` and `swift` and cached per commit; `build` shows
 * the commit is upstream's before fetching it. No `--schema` is
 * passed: the document already holds the schemas the consumer introspected.
 */
export function createSwift(
  dependencies: SwiftDependencies = {
    platform: process.platform,
    arch: process.arch,
    releases: (cache) => releaseDependencies(join(cache, "sigstore")),
    temporaryDirectory: tmpdir,
    log: (message) => process.stderr.write(`${message}\n`),
    userId: () => process.getuid?.(),
  },
): TypegenLanguage {
  return externalLanguage("swift", [swiftAccessControl, swiftTypegenSource], {
    command: BINARY,
    resolveCommand: (resolvedOptions, host, spawn) =>
      resolveBinary(
        host,
        spawn,
        dependencies,
        resolvedOptions[SWIFT_TYPEGEN_SOURCE] as string | undefined,
      ),
    args: (_metadata, resolvedOptions) => [
      "--access-control",
      resolvedOptions[SWIFT_ACCESS_CONTROL] as string,
    ],
    installHint,
    classify: (result) =>
      result.exitCode === 65 ? { kind: "metadata-rejected" } : undefined,
  });
}

export const swift = createSwift();

/** A value of `swift-typegen-source`, parsed without looking anything up. */
type TypegenSource =
  | { readonly kind: "path"; readonly path: string }
  | { readonly kind: "commit"; readonly revision: string }
  | { readonly kind: "version"; readonly version: string }
  | { readonly kind: "branch"; readonly branch: string };

/**
 * Reads a `swift-typegen-source` value in a fixed order, without guessing: a
 * path starts with `./`, `../`, `/` or `~/` (so a folder named `3.0.0` is
 * never read as a version), a commit is 40 hex characters, a version is a
 * semantic version with or without a leading `v`, and anything else that is a
 * plain branch name is a branch. Throws an `InvalidOptionError` for an
 * abbreviated SHA, any other path form and anything git could read as an
 * option or a refspec.
 */
export function parseTypegenSource(
  value: string,
  base: { readonly cwd: string; readonly home: string },
): TypegenSource {
  const invalid = (reason: string) =>
    sourceError(`--${SWIFT_TYPEGEN_SOURCE} ${printable(value)} ${reason}`);
  if (/^[./~]/.test(value)) {
    if (value === "~" || value.startsWith("~/")) {
      return { kind: "path", path: join(base.home, value.slice(1)) };
    }
    if (
      value.startsWith("/") ||
      value === "." ||
      value === ".." ||
      value.startsWith("./") ||
      value.startsWith("../")
    ) {
      return { kind: "path", path: resolve(base.cwd, value) };
    }
    throw invalid(
      "is not a path this option reads. Start a relative path with ./ or ../, and a path in your home folder with ~/.",
    );
  }
  const lowercase = value.toLowerCase();
  if (COMMIT.test(lowercase)) {
    return { kind: "commit", revision: lowercase };
  }
  if (SHORT_COMMIT.test(lowercase)) {
    throw invalid(
      "looks like an abbreviated commit SHA. Pass the full 40-character SHA.",
    );
  }
  const version = withoutV(value);
  if (isVersion(version)) {
    return { kind: "version", version };
  }
  if (!BRANCH.test(value)) {
    throw invalid(
      "is not a version, a full commit SHA, a path starting with ./, ../, / or ~/, or a valid branch name.",
    );
  }
  return { kind: "branch", branch: value };
}

/**
 * `git ls-remote` output as ref name to commit. An annotated tag lists its
 * own object and, as `<ref>^{}`, the commit it points at; the commit wins.
 * Lines whose object is not a full SHA are dropped.
 */
export function parseRefs(listing: string): Map<string, string> {
  const refs = new Map<string, string>();
  const peeled = new Map<string, string>();
  for (const line of listing.split("\n")) {
    const [sha, ref] = line.split("\t").map((field) => field.trim());
    if (sha === undefined || ref === undefined || !COMMIT.test(sha)) {
      continue;
    }
    if (ref.endsWith("^{}")) {
      peeled.set(ref.slice(0, -3), sha);
    } else {
      refs.set(ref, sha);
    }
  }
  for (const [ref, sha] of peeled) {
    refs.set(ref, sha);
  }
  return refs;
}

interface SemanticVersion {
  readonly core: readonly [number, number, number];
  readonly prerelease: readonly string[];
}

/** Semantic versions only: a version reaches git as a tag name and the terminal as text. */
const parseVersion = (version: string): SemanticVersion | undefined => {
  const match =
    /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
      version,
    );
  if (!match) {
    return undefined;
  }
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4]?.split(".") ?? [],
  };
};

const isVersion = (value: string) => parseVersion(value) !== undefined;

/** A tag name without its leading `v`, when a digit follows it. */
const withoutV = (tag: string) => tag.replace(/^v(?=\d)/, "");

const compareIdentifiers = (a: string, b: string): number => {
  const numeric = /^\d+$/;
  if (numeric.test(a) && numeric.test(b)) {
    return Number(a) - Number(b);
  }
  if (numeric.test(a) !== numeric.test(b)) {
    return numeric.test(a) ? -1 : 1;
  }
  return a < b ? -1 : a > b ? 1 : 0;
};

/**
 * Semantic version precedence: negative when `a` comes before `b`. A
 * prerelease comes before its release, and prerelease identifiers compare
 * numerically when both are numbers, so `alpha.10` follows `alpha.9`. Build
 * metadata is ignored.
 */
function compareParsed(left: SemanticVersion, right: SemanticVersion): number {
  for (const index of [0, 1, 2] as const) {
    const difference = left.core[index] - right.core[index];
    if (difference !== 0) {
      return difference;
    }
  }
  if (left.prerelease.length === 0 || right.prerelease.length === 0) {
    return right.prerelease.length - left.prerelease.length;
  }
  const shared = Math.min(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < shared; index++) {
    const difference = compareIdentifiers(
      left.prerelease[index] ?? "",
      right.prerelease[index] ?? "",
    );
    if (difference !== 0) {
      return difference;
    }
  }
  return left.prerelease.length - right.prerelease.length;
}

/** `compareParsed` for two strings, which must be semantic versions. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) {
    throw new RangeError(`Not semantic versions: ${a}, ${b}`);
  }
  return compareParsed(left, right);
}

/**
 * The tag of the highest `major`.x release among `tags` (names with or
 * without a leading `v`): the highest stable release once there is one, the
 * highest prerelease before that. Never another major version.
 */
export function latestRelease(
  tags: readonly string[],
  major: number,
): { readonly tag: string; readonly version: string } | undefined {
  const releases = tags.flatMap((tag) => {
    const version = withoutV(tag);
    const parsed = parseVersion(version);
    return parsed?.core[0] === major ? [{ tag, version, parsed }] : [];
  });
  const stable = releases.filter(
    (release) => release.parsed.prerelease.length === 0,
  );
  const candidates = stable.length > 0 ? stable : releases;
  let latest: (typeof candidates)[number] | undefined;
  for (const candidate of candidates) {
    if (
      latest === undefined ||
      compareParsed(candidate.parsed, latest.parsed) > 0
    ) {
      latest = candidate;
    }
  }
  return latest && { tag: latest.tag, version: latest.version };
}

/** The supabase-swift commit to build, already a 40-character lowercase hex SHA. */
interface Target {
  readonly revision: string;
  /** Set when a version was asked for; the built binary must report it. */
  readonly version?: string;
  /**
   * The tag the version was resolved through, `v3.0.0` or `3.0.0`, when it
   * came from upstream's refs rather than a lockfile pin.
   */
  readonly tag?: string;
  /**
   * How to show the revision is upstream's before fetching it: the version
   * tag must point at it, or it must be on the branch (`undefined`: the
   * default branch). Absent when the revision came from upstream's own refs.
   */
  readonly provenance?:
    | { readonly kind: "tag" }
    | { readonly kind: "branch"; readonly branch?: string };
}

type Run = (
  command: string,
  args: readonly string[],
  cwd: string,
) => Promise<SpawnResult>;

/** The `git` and `swift` steps, which name the step and its tool when they fail. */
interface Runner {
  exec(
    command: string,
    args: readonly string[],
    cwd: string,
    step: string,
  ): Promise<SpawnResult>;
  /** Like `exec`, but a non-zero exit is a `ToolFailedError` with the tool's output. */
  run(
    command: string,
    args: readonly string[],
    cwd: string,
    step: string,
  ): Promise<SpawnResult>;
}

function createRunner(
  host: Host,
  spawn: NonNullable<Host["spawn"]>,
  dependencies: SwiftDependencies,
): Runner {
  const env = buildEnvironment(host.env, dependencies.temporaryDirectory());
  const exec: Runner["exec"] = (command, args, cwd, step) =>
    spawnTool(
      spawn,
      { command, args, cwd, env, stdin: "", signal: host.signal },
      { language: "swift", step, installHint },
    );
  return {
    exec,
    async run(command, args, cwd, step) {
      const result = await exec(command, args, cwd, step);
      if (result.exitCode !== 0) {
        throw toolFailed("swift", [command, ...args], result, step);
      }
      return result;
    },
  };
}

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

async function resolveBinary(
  host: Host,
  spawn: NonNullable<Host["spawn"]>,
  dependencies: SwiftDependencies,
  source: string | undefined,
): Promise<string> {
  if (dependencies.platform === "win32") {
    throw swiftError(
      `supabase-swift neither ships nor builds \`${BINARY}\` for Windows. Run supabase gen types --lang swift on macOS or Linux.`,
    );
  }
  const runner = createRunner(host, spawn, dependencies);
  const cache = cacheDirectory(host.env, dependencies.platform);
  let target: Target;
  if (source === undefined) {
    target = await defaultTarget(host, dependencies, runner);
  } else {
    const parsed = parseTypegenSource(source, {
      cwd: host.cwd,
      home: absolute(host.env.HOME) ?? homedir(),
    });
    if (parsed.kind === "path") {
      return await buildCheckout(parsed.path, dependencies, runner);
    }
    target = await chosenTarget(parsed, host, dependencies, runner);
  }
  // Releases are published under `v<version>`; a version resolved through a
  // tag without the `v` is another tag than the release's, so it is built.
  const prebuilt =
    target.version === undefined ||
    (target.tag !== undefined && target.tag !== `v${target.version}`)
      ? undefined
      : await prebuiltBinary({
          host,
          spawn,
          dependencies,
          runner,
          cache,
          version: target.version,
          commit: target.revision,
        });
  if (typeof prebuilt === "string") {
    return prebuilt;
  }
  const path = join(cache, target.revision, BINARY);
  if (!(await exists(path))) {
    await build({ host, dependencies, runner, target, path });
  }
  await prebuilt?.();
  return path;
}

/** The oldest glibc the Linux release binary loads with (`GLIBC_2.35` in `v3.0.0-alpha.4`). */
const MINIMUM_GLIBC = "2.35";

/**
 * The glibc version from `getconf GNU_LIBC_VERSION`, or `undefined` when it
 * cannot tell, for example on musl, where the release binary does not load.
 */
async function glibcVersion(
  host: Host,
  runner: Runner,
): Promise<string | undefined> {
  try {
    const result = await runner.exec(
      "getconf",
      ["GNU_LIBC_VERSION"],
      host.cwd,
      "Reading the glibc version",
    );
    const match = /^glibc (\d+\.\d+)/.exec(result.stdout.trim());
    return result.exitCode === 0 ? match?.[1] : undefined;
  } catch {
    return undefined;
  }
}

const olderThan = (version: string, minimum: string) =>
  compareVersions(`${version}.0`, `${minimum}.0`) < 0;

interface Prebuilt {
  readonly host: Host;
  readonly spawn: NonNullable<Host["spawn"]>;
  readonly dependencies: SwiftDependencies;
  readonly runner: Runner;
  readonly cache: string;
  readonly version: string;
  /** The commit the release must have been built from. */
  readonly commit: string;
}

/**
 * The verified prebuilt binary of supabase-swift `version` at `commit`,
 * cached in `<cache>/releases/<version>/<commit>/`. Otherwise the source
 * build stands in: on a platform without a prebuilt binary, a Linux whose
 * glibc is too old for it, or a release without the archive or an
 * attestation of `commit`. Then this returns either `undefined` or a function
 * to call once the source build exists, which records that the release has
 * nothing to verify, so later runs skip the download. A failed check is
 * never a reason to build instead; it fails the run.
 */
async function prebuiltBinary({
  host,
  spawn,
  dependencies,
  runner,
  cache,
  version,
  commit,
}: Prebuilt): Promise<string | (() => Promise<void>) | undefined> {
  const { platform, arch, releases, log } = dependencies;
  if (releases === undefined) {
    return undefined;
  }
  const asset = releaseAsset(platform, arch);
  if (asset === undefined) {
    log(
      `supabase-swift releases have no prebuilt ${BINARY} for ${platform} ${arch}, so ${version} is built from source.`,
    );
    return undefined;
  }
  if (platform === "linux") {
    const glibc = await glibcVersion(host, runner);
    if (glibc === undefined || olderThan(glibc, MINIMUM_GLIBC)) {
      log(
        `The prebuilt ${BINARY} needs glibc ${MINIMUM_GLIBC} or newer, and this system has ${glibc === undefined ? "no glibc that getconf reports" : `glibc ${glibc}`}, so ${version} is built from source.`,
      );
      return undefined;
    }
  }
  // One folder per archive, so a cache shared by macOS and Linux never pairs
  // one platform's binary with the other's digest.
  const path = join(
    cache,
    "releases",
    version,
    commit,
    asset.replace(/\.tar\.gz$/, ""),
    BINARY,
  );
  // Releases cannot change, so a release found without the archive or an
  // attestation of this commit is never asked again; its source build is
  // cached per commit.
  const unavailable = join(dirname(path), "unavailable");
  const cached = await exists(path);
  if (!cached && (await exists(unavailable))) {
    log(
      `Using the source build of ${BINARY} ${version}: an earlier run found no verified prebuilt binary of ${abbreviated(commit)} in its release. Delete ${shown(unavailable)} to check the release again.`,
    );
    return undefined;
  }
  if (!cached) {
    log(
      `Downloading the prebuilt ${BINARY} ${version} from supabase-swift's release and verifying its attestation.`,
    );
  }
  try {
    return await releaseBinary({
      host,
      spawn,
      version,
      asset,
      commit,
      path,
      dependencies: releases(cache),
    });
  } catch (error) {
    if (!(error instanceof ReleaseUnavailableError)) {
      throw error;
    }
    log(
      `Not using the prebuilt ${BINARY} ${version}: ${error.message} Building it from source instead, which needs git and ${TOOLCHAIN} or newer and takes a few minutes the first time.`,
    );
    return async () => {
      try {
        await mkdir(dirname(unavailable), { recursive: true });
        await writeFile(unavailable, `${error.message}\n`);
      } catch (cause) {
        log(
          `Could not record in ${shown(unavailable)} that the release has no verified prebuilt ${BINARY} (${cause instanceof Error ? cause.message : String(cause)}), so the next run checks the release again.`,
        );
      }
    };
  }
}

/** supabase-swift 2.x has no `supabase-typegen`; refused before any lookup. */
function requireTypegen(version: string): void {
  if ((parseVersion(version)?.core[0] ?? 0) < MAJOR) {
    throw sourceError(
      `supabase-swift ${version} has no ${BINARY}; pass ${FIRST_RELEASE} or newer to --${SWIFT_TYPEGEN_SOURCE}.`,
    );
  }
}

const abbreviated = (revision: string) => `\`${revision.slice(0, 7)}…\``;

/**
 * Runs `body` in a new folder that only this user can write, inside the
 * temporary directory, and removes it afterwards. git reads the config of the
 * repository its working directory is in, and another user can make the
 * shared temporary directory one (`/tmp/.git`); `GIT_CEILING_DIRECTORIES`
 * (`buildEnvironment`) stops git from looking above this folder.
 */
async function inPrivateFolder<T>(
  dependencies: SwiftDependencies,
  body: (folder: string) => Promise<T>,
): Promise<T> {
  const folder = await mkdtemp(
    join(dependencies.temporaryDirectory(), `${BINARY}-`),
  );
  try {
    return await body(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * Lists `refs/tags/v<version>` and `refs/tags/<version>`, in that order, in
 * one `git ls-remote`, each with the commit it points at (an annotated tag's
 * commit, which git lists as `<tag>^{}`, over the tag object).
 */
async function tagRevisions(
  run: Run,
  version: string,
  cwd: string,
): Promise<{ readonly tag: string; readonly revision?: string }[]> {
  const tags = [`v${version}`, version].map((name) => `refs/tags/${name}`);
  const listed = await run(
    "git",
    ["ls-remote", SOURCE, ...tags.flatMap((tag) => [tag, `${tag}^{}`])],
    cwd,
  );
  const refs = parseRefs(listed.stdout);
  return tags.map((tag) => ({ tag, revision: refs.get(tag) }));
}

/** Resolves a version, branch or commit from `swift-typegen-source` to a commit. */
async function chosenTarget(
  source: Exclude<TypegenSource, { readonly kind: "path" }>,
  host: Host,
  dependencies: SwiftDependencies,
  runner: Runner,
): Promise<Target> {
  switch (source.kind) {
    case "commit":
      dependencies.log(`Using commit ${abbreviated(source.revision)}.`);
      return {
        revision: source.revision,
        provenance: { kind: "branch" },
      };
    case "version": {
      const { version } = source;
      requireTypegen(version);
      const tags = await inPrivateFolder(dependencies, (folder) =>
        tagRevisions(
          (command, args, cwd) =>
            runner.run(
              command,
              args,
              cwd,
              `Looking up supabase-swift's tag v${version}`,
            ),
          version,
          folder,
        ),
      );
      const found = tags.find((tag) => tag.revision !== undefined);
      const revision = found?.revision;
      if (found === undefined || revision === undefined) {
        throw swiftError(
          `No tag named \`v${version}\` in supabase/supabase-swift (looked for ${tags.map((tag) => tag.tag).join(" and ")}).`,
        );
      }
      dependencies.log(
        `Using version \`${version}\` at ${abbreviated(revision)}.`,
      );
      return {
        revision,
        version,
        tag: found.tag.slice("refs/tags/".length),
      };
    }
    case "branch": {
      const { branch } = source;
      const ref = `refs/heads/${branch}`;
      const listed = await inPrivateFolder(dependencies, (folder) =>
        runner.run(
          "git",
          ["ls-remote", SOURCE, ref],
          folder,
          `Looking up supabase-swift's branch ${branch}`,
        ),
      );
      const revision = parseRefs(listed.stdout).get(ref);
      if (revision === undefined) {
        const folder = resolve(host.cwd, branch);
        const hint = (await exists(folder))
          ? ` To build the local checkout at ${shown(folder)}, pass ./${branch}.`
          : "";
        throw swiftError(
          `No branch named \`${branch}\` in supabase/supabase-swift.${hint}`,
        );
      }
      dependencies.log(
        `Using branch \`${branch}\` at ${abbreviated(revision)}.`,
      );
      return { revision };
    }
  }
}

/** The lockfile pin, or else the latest 3.x release. */
async function defaultTarget(
  host: Host,
  dependencies: SwiftDependencies,
  runner: Runner,
): Promise<Target> {
  const pin = await findPin(host.cwd, dependencies.userId());
  if (pin === undefined) {
    return await latestTarget(host, dependencies, runner);
  }
  const { revision, version, branch, file } = pin;
  const where = shown(relative(host.cwd, file) || file);
  const invalid = (field: string, value: string, expected: string) =>
    swiftError(
      `The supabase-swift pin in ${where} has ${field} ${printable(value)}, which is not ${expected}. Resolve the package again, or pass --${SWIFT_TYPEGEN_SOURCE}.`,
    );
  if (!COMMIT.test(revision)) {
    throw invalid(
      "revision",
      revision,
      "a 40-character lowercase hex commit SHA",
    );
  }
  if (version !== undefined && !isVersion(version)) {
    throw invalid("version", version, "a semantic version");
  }
  if (version === undefined && branch !== undefined && !BRANCH.test(branch)) {
    throw invalid("branch", branch, "a plain branch name");
  }
  if (version !== undefined) {
    dependencies.log(
      `Using version \`${version}\` at ${abbreviated(revision)}, pinned in ${where}.`,
    );
    return { revision, version, provenance: { kind: "tag" } };
  }
  dependencies.log(
    branch === undefined
      ? `Using commit ${abbreviated(revision)}, pinned in ${where}.`
      : `Using branch \`${branch}\` at ${abbreviated(revision)}, pinned in ${where}.`,
  );
  return { revision, provenance: { kind: "branch", branch } };
}

/** The latest 3.x release, with a notice that no pin was found. */
async function latestTarget(
  host: Host,
  dependencies: SwiftDependencies,
  runner: Runner,
): Promise<Target> {
  const listed = await inPrivateFolder(dependencies, (folder) =>
    runner.run(
      "git",
      ["ls-remote", "--tags", SOURCE],
      folder,
      "Looking up supabase-swift's releases",
    ),
  );
  const refs = parseRefs(listed.stdout);
  const prefix = "refs/tags/";
  const latest = latestRelease(
    [...refs.keys()]
      .filter((ref) => ref.startsWith(prefix))
      .map((ref) => ref.slice(prefix.length)),
    MAJOR,
  );
  const revision = latest && refs.get(`${prefix}${latest.tag}`);
  if (latest === undefined || revision === undefined) {
    throw swiftError(
      `No supabase-swift pin found from \`${shown(host.cwd)}\`, and supabase/supabase-swift has no ${MAJOR}.x release yet. Run from your app directory, or pass --${SWIFT_TYPEGEN_SOURCE}.`,
    );
  }
  dependencies.log(
    `No supabase-swift pin found from \`${shown(host.cwd)}\`. Using ${latest.version} (latest) at ${abbreviated(revision)}. Run from your app directory, or pass --${SWIFT_TYPEGEN_SOURCE}, to match your pinned version.`,
  );
  return { revision, version: latest.version, tag: latest.tag };
}

/**
 * Builds the generator in a local supabase-swift checkout, in its own
 * `.build` folder so later builds are incremental, and returns the binary
 * there. Never cached: the working tree can hold uncommitted changes.
 */
async function buildCheckout(
  checkout: string,
  dependencies: SwiftDependencies,
  runner: Runner,
): Promise<string> {
  const packagePath = join(checkout, PACKAGE_PATH);
  if (!(await exists(join(packagePath, "Package.swift")))) {
    throw sourceError(
      `${shown(checkout)} has no ${PACKAGE_PATH}. Pass --${SWIFT_TYPEGEN_SOURCE} a checkout of supabase-swift ${FIRST_RELEASE} or newer.`,
    );
  }
  dependencies.log(
    `Using the local checkout ${shown(checkout)}, with any uncommitted changes. Building ${BINARY} there; the first build takes a few minutes, later ones rebuild only what changed.`,
  );
  await runner.run(
    "swift",
    ["build", "-c", "release", "--package-path", packagePath],
    checkout,
    `Building \`${BINARY}\` in ${shown(checkout)}`,
  );
  return join(packagePath, ".build", "release", BINARY);
}

interface Build {
  readonly host: Host;
  readonly dependencies: SwiftDependencies;
  readonly runner: Runner;
  readonly target: Target;
  /** Where the finished binary goes in the cache. */
  readonly path: string;
}

/**
 * Checks that `target.revision` is upstream's when it did not come from
 * upstream's refs (`verifyUpstream`), checks it out into a scratch folder,
 * builds the generator with its committed dependency versions and moves the
 * binary to `path`. The scratch folder is removed whatever happens, and the
 * cache only ever receives a binary that built and, for a version, reports
 * that version. A pinned build trusts nothing beyond what the app already
 * runs: the supabase-swift source at the pinned commit, the generator's
 * committed `Package.resolved`, and the user's toolchain. It is a separate
 * executable, not a package dependency, because its swift-format dependency
 * would pin every app's swift-syntax, and because an Xcode project without a
 * `Package.swift` has nothing to `swift run` from.
 */
async function build({
  host,
  dependencies,
  runner,
  target,
  path,
}: Build): Promise<void> {
  const { revision, version } = target;
  const step = `Building \`${BINARY}\` ${version ?? revision} from source`;
  const run: Run = (command, args, cwd) => runner.run(command, args, cwd, step);

  await run("git", ["--version"], host.cwd);
  await run("swift", ["--version"], host.cwd);
  dependencies.log(
    `Building ${BINARY} ${version ?? revision} from source (supabase-swift ${revision}). This takes a few minutes; later runs use the cached build.`,
  );
  const scratch = await mkdtemp(
    join(dependencies.temporaryDirectory(), `${BINARY}-`),
  );
  // Named after the scratch folder, which is unique, so concurrent runs never share one.
  const partial = `${path}.${process.pid}.${basename(scratch)}.partial`;
  const checkout = join(scratch, "src");
  try {
    await verifyUpstream(target, scratch, runner, step);
    await mkdir(checkout);
    await run("git", ["init"], checkout);
    await run("git", ["fetch", "--depth", "1", SOURCE, revision], checkout);
    await run("git", ["checkout", "--detach", "FETCH_HEAD"], checkout);
    const head = (await run("git", ["rev-parse", "HEAD"], checkout)).stdout;
    if (head.trim() !== revision) {
      throw swiftError(
        `Fetching supabase-swift ${revision} checked out ${head.trim()} instead.`,
      );
    }
    if (!(await exists(join(checkout, PACKAGE_PATH, "Package.swift")))) {
      throw new ToolNotInstalledError({
        language: "swift",
        tool: BINARY,
        installHint: `Update supabase-swift to ${FIRST_RELEASE} or newer.`,
        message: `supabase-swift ${version ?? revision} has no ${BINARY}; update to ${FIRST_RELEASE} or newer.`,
      });
    }
    // --disable-automatic-resolution builds the committed Package.resolved exactly, or fails.
    // On Linux the binary would otherwise load the Swift runtime from the toolchain that
    // built it, and break for good once that toolchain is removed or upgraded.
    await run(
      "swift",
      [
        "build",
        "-c",
        "release",
        "--package-path",
        PACKAGE_PATH,
        "--disable-automatic-resolution",
        ...(dependencies.platform === "linux" ? ["--static-swift-stdlib"] : []),
      ],
      checkout,
    );
    const built = join(checkout, PACKAGE_PATH, ".build", "release", BINARY);
    if (version !== undefined) {
      const reported = (
        await run(built, ["--version"], checkout)
      ).stdout.trim();
      if (reported !== version) {
        throw swiftError(
          `The \`${BINARY}\` built from supabase-swift ${revision} reports version ${printable(reported)}, not ${version}.`,
        );
      }
    }
    // Copied beside the target and renamed, so a concurrent run never sees a partial file.
    await mkdir(dirname(path), { recursive: true });
    await copyFile(built, partial);
    await chmod(partial, 0o755);
    await rename(partial, path);
  } finally {
    await rm(partial, { force: true });
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * Shows that `target.revision` is upstream's before it is fetched, unless it
 * came from upstream's own refs. GitHub serves every commit of the fork
 * network, pull request heads included, through the upstream URL, so a
 * version pin's tag must point at the revision, and any other pin, or a SHA
 * passed to `swift-typegen-source`, must be on its upstream branch.
 */
async function verifyUpstream(
  { revision, version, provenance }: Target,
  scratch: string,
  runner: Runner,
  step: string,
): Promise<void> {
  const run: Run = (command, args, cwd) => runner.run(command, args, cwd, step);
  if (provenance?.kind === "tag") {
    // A tag can only come from upstream's maintainers.
    const tags =
      version === undefined ? [] : await tagRevisions(run, version, scratch);
    if (!tags.some((tag) => tag.revision === revision)) {
      throw swiftError(
        `supabase-swift's ${version} tag does not point at ${revision}, the revision Package.resolved pins. Resolve the package again; a revision from a fork or a pull request is not built.`,
      );
    }
  } else if (provenance?.kind === "branch") {
    const { branch } = provenance;
    // Only the commits of one branch, about 1.5 MB, to show the revision is on it.
    const branchArgs = branch === undefined ? [] : ["--branch", branch];
    await run(
      "git",
      [
        "clone",
        "--bare",
        "--filter=tree:0",
        "--no-tags",
        "--single-branch",
        ...branchArgs,
        SOURCE,
        "history.git",
      ],
      scratch,
    );
    const ancestry = await runner.exec(
      "git",
      ["merge-base", "--is-ancestor", revision, "HEAD"],
      join(scratch, "history.git"),
      step,
    );
    if (ancestry.exitCode !== 0) {
      throw swiftError(
        `${revision} is not on supabase-swift's ${branch ?? "default"} branch, and a revision from a fork or a pull request is not built. Resolve the package again if the branch moved, or pass a local checkout to --${SWIFT_TYPEGEN_SOURCE}.`,
      );
    }
  }
}

/**
 * What git exports to hooks, from `git rev-parse --local-env-vars`. Inherited,
 * they would point the scratch checkout, and SwiftPM's own git calls, at the
 * user's repository. `undefined` removes a variable even from a host that
 * merges `process.env` in, since Node and Bun skip undefined values.
 */
const GIT_REPOSITORY_VARIABLES = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_CONFIG",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE",
];

function buildEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  temporaryDirectory: string,
): Record<string, string | undefined> {
  return {
    ...env,
    ...Object.fromEntries(
      GIT_REPOSITORY_VARIABLES.map((name) => [name, undefined]),
    ),
    // git never looks for a repository in the shared temporary directory itself (`inPrivateFolder`).
    GIT_CEILING_DIRECTORIES: [temporaryDirectory, env.GIT_CEILING_DIRECTORIES]
      .filter(Boolean)
      .join(delimiter),
    // A credential prompt would hang the CLI; the repository is public.
    GIT_TERMINAL_PROMPT: "0",
  };
}

const absolute = (path: string | undefined) =>
  path && isAbsolute(path) ? path : undefined;

/** Relative or empty values are ignored, as the XDG base directory spec asks. */
function cacheDirectory(
  env: Readonly<Record<string, string | undefined>>,
  platform: string,
): string {
  const base =
    absolute(env.XDG_CACHE_HOME) ??
    join(
      absolute(env.HOME) ?? homedir(),
      platform === "darwin" ? "Library/Caches" : ".cache",
    );
  return join(base, "supabase", "typegen");
}

/** A path for the terminal, with control characters escaped. */
const shown = (path: string): string =>
  path.replace(
    /\p{Cc}/gu,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/** A value for the terminal: quoted, with control characters escaped. */
const printable = (value: string): string => shown(JSON.stringify(value));

interface Pin {
  readonly revision: string;
  readonly version?: string;
  readonly branch?: string;
  /** The `Package.resolved` it came from. */
  readonly file: string;
}

/** A folder and its entries; `entries` is empty when it cannot be read. */
interface Listing {
  readonly directory: string;
  readonly entries: readonly Dirent[];
}

const list = async (directory: string): Promise<Listing> => ({
  directory,
  entries: await readdir(directory, { withFileTypes: true }).catch(() => []),
});

/**
 * The supabase-swift pin of the nearest `Package.resolved` that has one,
 * looking in `cwd` and then each parent. Without one there, a monorepo's
 * apps may sit below `cwd`, so it looks up to `SEARCH_DEPTH` levels down and
 * accepts what it finds only when every pin there agrees on the revision.
 * Only regular files that `userId` owns count.
 */
async function findPin(
  cwd: string,
  userId: number | undefined,
): Promise<Pin | undefined> {
  const here = await list(cwd);
  for (let listing = here; ; listing = await list(dirname(listing.directory))) {
    const [pin] = await pinsIn(listing, userId);
    if (pin) {
      return pin;
    }
    if (dirname(listing.directory) === listing.directory) {
      break;
    }
  }
  const folders = await foldersBelow(here);
  const pins = (
    await Promise.all(folders.map((folder) => pinsIn(folder, userId)))
  ).flat();
  const revisions = new Set(pins.map((pin) => pin.revision));
  if (revisions.size > 1) {
    throw swiftError(
      `No supabase-swift pin found in \`${shown(cwd)}\` or its parents, and the Package.resolved files below it pin different supabase-swift revisions:\n${pins
        .map(
          (pin) =>
            `  ${shown(relative(cwd, pin.file))}: ${printable(pin.revision)}`,
        )
        .join(
          "\n",
        )}\nRun from your app directory, or pass --${SWIFT_TYPEGEN_SOURCE} to choose the source.`,
    );
  }
  return pins[0];
}

/**
 * The folders up to `SEARCH_DEPTH` levels below `top`, listed, in a stable
 * order, without following links. Each level is listed concurrently.
 */
async function foldersBelow(top: Listing): Promise<Listing[]> {
  const found: Listing[] = [];
  let level = [top];
  for (let depth = 0; depth < SEARCH_DEPTH; depth++) {
    const next = level
      .flatMap(({ directory, entries }) =>
        entries
          // Xcode's copies inside these bundles are read with their parent folder.
          .filter(
            (entry) =>
              entry.isDirectory() &&
              !SKIPPED_FOLDERS.has(entry.name) &&
              !/\.(xcodeproj|xcworkspace)$/.test(entry.name),
          )
          .map((entry) => join(directory, entry.name)),
      )
      .sort();
    level = await Promise.all(next.map((directory) => list(directory)));
    found.push(...level);
  }
  return found;
}

async function pinsIn(
  listing: Listing,
  userId: number | undefined,
): Promise<Pin[]> {
  const pins: Pin[] = [];
  for (const file of await resolvedFiles(listing, userId)) {
    const state = stateIn(await readFile(file, "utf8"));
    if (state) {
      pins.push({ ...state, file });
    }
  }
  return pins;
}

/** Where Xcode keeps its `Package.resolved` inside a bundle with this suffix. */
const XCODE_RESOLVED = [
  [".xcworkspace", "xcshareddata/swiftpm/Package.resolved"],
  [".xcodeproj", "project.xcworkspace/xcshareddata/swiftpm/Package.resolved"],
] as const;

async function resolvedFiles(
  { directory, entries }: Listing,
  userId: number | undefined,
): Promise<string[]> {
  const candidates = [
    join(directory, "Package.resolved"),
    ...XCODE_RESOLVED.flatMap(([suffix, inner]) =>
      entries
        .filter((entry) => entry.name.endsWith(suffix))
        .map((entry) => join(directory, entry.name, inner)),
    ),
  ];
  const usable = await Promise.all(
    candidates.map(async (file) => {
      const status = await stat(file).catch(() => undefined);
      // A FIFO would block the read forever; a file of another user is not the project's.
      return (
        status?.isFile() === true &&
        (userId === undefined || status.uid === userId)
      );
    }),
  );
  return candidates.filter((_file, index) => usable[index]);
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const text = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/**
 * Reads every `Package.resolved` format (version 1 nests the pins under
 * `object`). Anything that is not the expected shape, including a
 * supabase-swift pin without a revision, counts as no pin.
 */
function stateIn(contents: string): Omit<Pin, "file"> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    return undefined;
  }
  const root = record(parsed);
  const pins = root?.pins ?? record(root?.object)?.pins;
  if (!Array.isArray(pins)) {
    return undefined;
  }
  for (const entry of pins) {
    const pin = record(entry);
    const location = text(pin?.location) ?? text(pin?.repositoryURL) ?? "";
    if (REPOSITORY.test(location)) {
      const state = record(pin?.state);
      const revision = text(state?.revision);
      return revision === undefined
        ? undefined
        : {
            revision,
            version: text(state?.version),
            branch: text(state?.branch),
          };
    }
  }
  return undefined;
}
