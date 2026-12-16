# @supabase/typegen

The language registry behind `supabase gen types --lang <language>`. It maps
each language name to the generator that renders PostgREST types for it, so that
adding a language is a pull request in this repository plus a dependency bump in
the Supabase CLI, with no per-language code in the CLI itself.

> **Status:** alpha. The `Host`, `TypegenLanguage`, option and error types are
> the contract with the CLI and follow semver from `1.0.0` on; before that,
> minor versions may change them.

## Where it sits

```
Supabase CLI          connects to the database, introspects it with the
                      introspect() re-exported here, looks --lang up here
      |
@supabase/typegen     this package: language name to generator
      |
      +-- in-process entry      imports a generator function and calls it
      |                         with the GeneratorMetadata object
      |
      +-- out-of-process entry  runs the language's own tool in the user's
                                project with the GeneratorMetadata JSON
                                document on stdin, reads the code from stdout
```

Introspection is not part of this package's logic. The consumer runs
`introspect()` and hands the resulting `GeneratorMetadata` to the language it
looked up here. `introspect`, `Queryable`, `IntrospectOptions`,
`GeneratorMetadata` and `GENERATOR_METADATA_VERSION` are re-exported from
`@supabase/postgrest-typegen`, so a consumer depends on this package alone: one
dependency to bump, and the document is always produced by the same
`postgrest-typegen` version the in-process generators were built against. That
is why the dependency is pinned to an exact version rather than a range. As soon
as each release is on npm, the `Release postgrest-typegen` workflow opens a
typegen release pull request that bumps the pin. Depending on both packages
directly would let a lockfile resolve two versions, introspecting with one and
generating with the other.

The two kinds of generator relate to `postgrest-typegen` differently:

- In-process generators import its types, so they depend on it. Today those are
  the three generators bundled inside `postgrest-typegen`; permanently it will
  be the TypeScript generator once it lives in supabase-js and is published to
  npm.
- Out-of-process generators depend on nothing here. They read the JSON document,
  whose shape is published as `generatorMetadataJsonSchema` and versioned by
  `GENERATOR_METADATA_VERSION`, and can be written in any language.
  `supabase_typegen` for Dart was the first; `supabase-typegen` for Swift is the
  second.

This is why the registry is its own package rather than part of
`postgrest-typegen`: once the TypeScript generator is imported from supabase-js,
which itself imports `postgrest-typegen`'s types, a registry inside
`postgrest-typegen` would close a dependency cycle. A registry above both does
not.

## Languages

| `--lang`     | Runs           | How                                                              | Flags                                                                              |
| ------------ | -------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `typescript` | in-process     | `generateTypescript` from `@supabase/postgrest-typegen`          | consumer: `detect-one-to-one-relationships`, `postgrest-version`, `default-schema` |
| `go`         | in-process     | `generateGo` from `@supabase/postgrest-typegen`                  |                                                                                    |
| `python`     | in-process     | `python -m supabase_typegen` or `generatePython`                 |                                                                                    |
| `swift`      | out-of-process | `supabase-typegen --access-control <level>`, downloaded or built | `--swift-access-control internal\|public`, `--swift-typegen-source <source>`       |
| `dart`       | out-of-process | `dart run supabase_typegen --output -` in the project            |                                                                                    |
| `csharp`     | out-of-process | `dotnet tool run supabase-typegen` in the project                | `--csharp-namespace <namespace>`                                                   |
| `json`       | in-process     | `serializeGeneratorMetadata`, experimental                       |                                                                                    |

`json` outputs the sorted `GeneratorMetadata` document itself, the same one
out-of-process generators read on stdin, so a generator that is not in this
registry can read it through a pipe:

```bash
supabase gen types --lang json --local | my-generator
```

Its shape is `generatorMetadataJsonSchema` and it carries
`GENERATOR_METADATA_VERSION`, both from `@supabase/postgrest-typegen`. The entry
is experimental: the document may change in any release, without a major
version, and the compatibility rules in postgrest-typegen's "Contract
compatibility" section give no stability promise for this output.

The `typescript`, `go` and `python` entries are a transition: as each generator
relocates to its SDK repository (SDK-1641), its entry here changes to an
out-of-process command, or for TypeScript to an import of the new npm package,
and consumers notice nothing but a dependency bump.

Swift moved first. `supabase-typegen` is an executable in supabase-swift's
`tools/supabase-typegen`, not a package dependency: as a SwiftPM product its
swift-format dependency would pin every app's swift-syntax, and an Xcode project
without a `Package.swift` has nothing to `swift run` from.

The output targets one commit's `@Table` macro, so the generator must match the
project's supabase-swift. The entry picks the supabase-swift source in the order
below. For a version, it runs the release's prebuilt binary after it verifies it
("Verifying a prebuilt `supabase-typegen`" below), so most runs need no Swift
toolchain. For a branch, a commit or a local checkout, it builds the generator
from source. The source build also stands in for a version on a platform without
a prebuilt binary (anything but macOS and Linux x86_64), on Linux without glibc
2.35 or newer (per `getconf GNU_LIBC_VERSION`; musl has none), and for a release
without the archive, without an attestation (releases up to `3.0.0-alpha.3`), or
whose attestation was made from another commit than the pin's or the tag's. When
it does, a line on stderr says why the prebuilt binary is not used and that the
build needs git and Swift and takes a few minutes. Releases cannot change, so
once that source build exists, the entry records the decision in
`releases/<version>/<commit>/<archive>/unavailable` in the cache, and later runs
use the cached source build with no download. It never stands in for a failed
check, which fails the run. The order:

1. `--swift-typegen-source`, when given. The value is read in a fixed order,
   without guessing:
   - A value that starts with `./`, `../`, `/` or `~/` is a local checkout.
     Relative paths must start with `./` or `../`, so a folder named `3.0.0` is
     never read as a version, and `~` means the home folder. The entry checks
     that the checkout has `tools/supabase-typegen`, runs
     `swift build -c release --package-path <checkout>/tools/supabase-typegen`
     in the checkout's own `.build` folder, so later builds are incremental, and
     runs the binary from there. It never caches it, since the working tree can
     hold uncommitted changes. This is the form for working on the generator, or
     for a fork.
   - 40 hex characters are a commit SHA. An abbreviated SHA is refused.
   - A semantic version, with or without a leading `v`, is the commit its tag
     `v<version>` (or `<version>`) points at, per `git ls-remote`; an annotated
     tag's commit wins. That release's prebuilt binary must have been built from
     that commit. Releases are published under `v<version>`, so a version found
     only through a tag without the `v` is built from source. A version below 3
     is refused, since supabase-swift 2.x has no generator.
   - Anything else is a branch, resolved to its commit with `git ls-remote` on
     every run, so new commits are picked up. A branch name that starts with `-`
     or holds whitespace, `..`, control characters or anything else git could
     read as an option or a refspec is refused before git runs.

   A lookup that finds nothing names what it looked for, and for a branch name
   that is also a folder in `cwd`, the `./` form to build it.

2. The supabase-swift pin of the nearest `Package.resolved` that has one: in
   `cwd` or a parent, SwiftPM's or Xcode's inside the `.xcodeproj` or
   `.xcworkspace`. Lockfiles without a supabase-swift pin are skipped. For a
   monorepo run from its root, when no parent has a pin, the entry also looks up
   to two levels below `cwd`, skipping `.git`, `.build`, `node_modules`, `Pods`
   and `DerivedData`; the pins found there must agree on the revision, or the
   run fails and asks for `--swift-typegen-source`. A version pin gets that
   version's prebuilt binary, which must have been built from the pinned
   `revision`, and needs no `git` to find it. A branch or revision pin builds
   its `revision`.
3. The latest supabase-swift 3.x release from `git ls-remote --tags`: the
   highest stable 3.x once there is one, the highest 3.x prerelease before that
   (with semantic version precedence, so `alpha.10` follows `alpha.9`), and
   never another major version. A notice on stderr says so and asks to run from
   the app's directory, or to pass `--swift-typegen-source`, to match the pinned
   version.

Every run prints the commit it uses to stderr, for example
``Using branch `main` at `4f2a9c1…`.``, and says when it downloads or builds.
Except for a local checkout, the source build goes:

1. Only a 40-character lowercase hex SHA reaches `git` as a revision, a version
   must be a semantic version and a branch a plain branch name. Only regular
   files the user owns count as `Package.resolved`, so another user's file in a
   shared parent such as `/tmp` cannot pick the commit, and a malformed one
   counts as no pin.
2. A binary already in `$XDG_CACHE_HOME/supabase/typegen/<revision>/` (default
   `~/Library/Caches` on macOS, `~/.cache` elsewhere; an empty or relative
   `XDG_CACHE_HOME` is ignored) runs with no build.
3. Otherwise it checks that `git` and `swift` (Swift 6.2 / Xcode 26 or newer)
   are on PATH and, for a commit that did not come from upstream's own tags or
   branches, that it is upstream's. GitHub serves every commit of the fork
   network through the upstream URL, pull request heads included, so a version
   pin's tag (`<version>` or `v<version>`, per `git ls-remote`) must point at
   the revision, and a branch pin's revision must be an ancestor of that
   upstream branch (a bare revision pin, or a SHA passed to
   `--swift-typegen-source`: the default branch), checked in a commits-only
   clone (`--filter=tree:0`, about 1.5 MB and a second). It then fetches the
   single commit into a temporary folder, checks that `HEAD` is the revision,
   and runs
   `swift build -c release --package-path tools/supabase-typegen --disable-automatic-resolution`.
   The flag builds the generator's committed `Package.resolved` exactly and
   fails rather than resolve other dependency versions. Linux adds
   `--static-swift-stdlib`, so the cached binary keeps working after the
   toolchain that built it is removed or upgraded. Git's repository variables
   (`GIT_DIR`, `GIT_INDEX_FILE` and the rest of
   `git rev-parse --local-env-vars`) are removed from these steps, so running
   inside a git hook cannot touch the user's repository.
4. For a version, from the pin, the flag or the latest release,
   `supabase-typegen --version` must print that version.
5. The binary is copied beside its cache path and renamed into place, so
   concurrent runs are safe. The temporary folder is removed in every case.

The first build prints a line to stderr and takes a few minutes, mostly
compiling swift-syntax: about 5.5 minutes on an Apple M3 with Swift 6.4, and
about the same on Linux aarch64 with Swift 6.2 in Docker on that machine. A
pinned build trusts nothing the app does not already run: the supabase-swift
source at the pinned commit, the generator's pinned dependencies and the user's
toolchain. A version or the latest release trusts the tag at the time of the
run, and a branch anyone who can push to it, which is why a branch is never a
default. supabase-swift 2.x has no `tools/supabase-typegen` and fails with a
request to update to 3.0.0-alpha.1 or newer. The entry never runs a
`supabase-typegen` from PATH, and `SUPABASE_TYPEGEN` is gone: a stale binary
could generate code for the wrong version without a warning, and a local
checkout covers the development loop. Windows is not supported.

`--swift-access-control` lost `private` and `package`, which the new generator
does not accept.

### Verifying a prebuilt `supabase-typegen` (SDK-3042)

`src/languages/swift-release.ts` downloads, verifies and caches the prebuilt
binary of a supabase-swift release, in
`$XDG_CACHE_HOME/supabase/typegen/releases/<version>/<commit>/<archive>/` (the
asset name without `.tar.gz`, so a cache shared by macOS and Linux keeps each
binary with its own digest), so projects that pin one version at different
commits never share a binary. The Sigstore TUF metadata is cached in
`supabase/typegen/sigstore/` there. The check applies only to this download. The
entry runs no `supabase-typegen` from PATH or from `SUPABASE_TYPEGEN`, and a
binary built from source is not checked this way.

`releaseBinary` takes the version, the commit the release must come from (the
pin's revision, or the commit the tag points at), the release asset for the
platform and the cache path. When nothing is cached, it does these steps in
order, and stops at the first failure:

1. It downloads
   `https://github.com/supabase/supabase-swift/releases/download/v<version>/<asset>`
   and computes the SHA-256 of the archive.
2. It gets the Sigstore bundle: the `<asset>.sigstore.json` release asset, or,
   when that is missing (releases up to `v3.0.0-alpha.4`), every attestation
   that
   `GET https://api.github.com/repos/supabase/supabase-swift/attestations/sha256:<digest>`
   returns. It sends `GITHUB_TOKEN` to the API when the variable is set. Neither
   source needs trust, because a bundle that the release workflow did not sign
   fails the next step. Only a 404 or an empty list means there is no
   attestation; an API response without a list, or with an entry that has no
   inline bundle, fails the run.
3. It verifies the bundle with `@sigstore/verify` against the Sigstore
   public-good trust root, which `@sigstore/tuf` gets from the Sigstore TUF
   repository. The signature, the certificate chain and the transparency log
   entries must verify. Then the certificate must name the issuer
   `https://token.actions.githubusercontent.com`, the signer workflow
   `https://github.com/supabase/supabase-swift/.github/workflows/typegen-binaries.yml@refs/heads/main`
   and the source repository `https://github.com/supabase/supabase-swift`. The
   in-toto statement must be SLSA provenance, and one of its subjects must have
   the asset name and the archive's digest. The ref is `main`, not the tag,
   because `release.yml` runs on `workflow_run` and calls the reusable
   `typegen-binaries.yml`. Last, the certificate's source commit (Fulcio's
   Source Repository Digest) must be the expected commit. Since the attestation
   is genuine by then, another commit only means another build, so it is
   `ReleaseUnavailableError` and the source build stands in. This binds the
   binary to the commit before it runs: a binary built from another commit is
   never launched. A binary from the expected commit is a build of the same
   source that the source build would compile and run, so its `--version` run in
   step 4 trusts nothing more than the source build does.
4. It extracts `supabase-typegen`, writes it to a `.partial` file beside the
   cache path and runs `<partial> --version`, which must print the version, as a
   second check of the commit binding.
5. It writes the SHA-256 of the binary to `supabase-typegen.sha256` beside the
   cache path, then renames the binary into place. On any failure it removes the
   partial files and throws a `TypegenError` that names the URL and the expected
   and actual values. A release without the asset, without an attestation, or
   with an attestation of another commit is a `ReleaseUnavailableError`.

Before each later run, the cached binary must still match the stored digest. A
changed binary, or one without a stored digest, fails with a request to delete
its cache folder.

Limits:

- The digest check on the cache finds a binary that changed after it was
  installed, for example a corrupt file. It does not stop someone who can write
  to the cache folder, since that person can change the digest file too.
- The check proves that the release workflow on supabase-swift's `main` built
  the archive. Anyone who can run that workflow on `main` can make a valid
  attestation, so the protection depends on the `main` ruleset (a required pull
  request, no force-pushes).
- The macOS binary is not codesigned or notarized. A binary that a user
  downloads with a browser is not checked.
- The first download needs the network for the trust root, the release and,
  until bundles are release assets, the GitHub API, which limits anonymous calls
  to 60 an hour.

Python routes on the project's supabase-py major version, since
`python -m supabase_typegen` generates the typed API of supabase-py 3 and
supabase-py 2 still needs the output of `generatePython`. The entry runs the
project's interpreter, `$VIRTUAL_ENV`'s, else the nearest `.venv` in `cwd` or a
parent, else `python3` on PATH (`Scripts\python.exe` and `python` on Windows),
once to read the installed versions of `supabase`, `postgrest` and
`supabase_typegen` through `importlib.metadata`. When neither `supabase` nor
`postgrest` is installed there, for example in an environment that is not synced
yet or one outside the project that is not active, the major version is the
lowest release allowed by the nearest `pyproject.toml` in `cwd` or a parent that
declares either. The entry reads the `[project]` dependencies and optional
dependencies, `[dependency-groups]` and Poetry's dependency tables, and skips
files that are not valid TOML. Environment markers are not evaluated, so
declarations whose majors disagree leave the version unknown. Then:

| The project's supabase-py                         | Result                                                                     |
| ------------------------------------------------- | -------------------------------------------------------------------------- |
| 2.x                                               | the bundled `generatePython` (v2 output)                                   |
| 3.x or unknown, with `supabase_typegen` installed | `python -m supabase_typegen` with the document on stdin (v3 output)        |
| 3.x without `supabase_typegen`                    | `ToolNotInstalledError` with the hint `uv add --dev supabase_typegen`      |
| unknown in a Python project                       | `ToolNotInstalledError` asking to generate from the Python project         |
| unknown outside a Python project                  | the bundled `generatePython` (v2 output) and a notice on stderr            |
| any, on a host without `spawn`                    | the bundled `generatePython`, so postgres-meta's hosted route is unchanged |

A Python project is the active virtual environment, a `.venv` in `cwd` or a
parent, or a `pyproject.toml`, `requirements*.txt`, `uv.lock`, `poetry.lock`,
`Pipfile`, `setup.cfg`, `setup.py` or a `requirements` folder there. `python3`
on PATH alone is not one, so `npx supabase gen types --lang python` keeps
working without any Python setup. `supabase` decides over `postgrest`, and an
installed version over a declared one. Since the entry always works without
`spawn`, it stays `inProcess`. Exit `65` from `supabase_typegen` is a rejected
document.

## Using the registry

```ts
import {
  createNodeHost,
  findLanguage,
  introspect,
  TypegenError,
} from "@supabase/typegen";

const language = findLanguage(lang);
if (!language) {
  throw new Error(`unknown language ${lang}`);
}

const metadata = await introspect(pool, { includedSchemas: ["public"] });
const host = createNodeHost({ cwd: process.cwd() });
const code = await language.generate(metadata, { "swift-access-control": "public" }, host);
process.stdout.write(code);
```

`languages` is the full list in display order, and each entry's `options`
describes its flags declaratively (`name`, `audience`, `kind`, `default`,
`help`, `choices`), so a consumer can render every language's flags without
knowing the languages. Option names are the flag names without dashes and are
also the keys of the values passed to `generate`. Missing values take the
defaults; unknown names and values outside a choice raise an
`InvalidOptionError`.

`audience` says who sets an option. `user` options are the CLI flags; render
`options.filter((option) => option.audience === "user")`. `consumer` options are
set by the calling program from what it knows about the target and never shown
to users. TypeScript has three: `detect-one-to-one-relationships` (default on;
the consumer turns it off for PostgREST 9 and below, where one-to-one joins come
back as arrays), `postgrest-version` (emitted as
`__InternalSupabase.PostgrestVersion`) and `default-schema` (default `public`).
postgres-meta's hosted route sets them from its
`detect_one_to_one_relationships` query parameter, `POSTGREST_VERSION` and
`GENERATE_TYPES_DEFAULT_SCHEMA`. The Supabase CLI already sniffs the local
stack's PostgREST version and used to expose the first one inverted as
`--postgrest-v9-compat`, usable only with `--db-url`; its adapter keeps that
flag as a deprecated alias that sets the option to `false`.

`generate` sorts the metadata with `sortGeneratorMetadata` itself, so callers
may pass `introspect()`'s output directly. It returns the complete contents of
the generated file for every language, so the consumer writes the result as-is
with no per-language handling. The in-process entries return the generator's
output verbatim: every bundled generator ends its file with a single newline,
and the registry adds one only when a `Host.format` implementation dropped it.
Python with `supabase_typegen` gets the same newline treatment. For Dart it is
the tool's stdout verbatim, which is what makes `supabase gen types --lang dart`
match `dart run supabase_typegen` byte for byte.

An entry with `experimental: true` produces output that may change in any
release, without a major version. A consumer tells its users so whenever such a
language is used, for example with a warning on stderr, which keeps stdout clean
for piping, and handles the field before it bumps to a registry version that
adds such a language. A consumer with no way to show the warning, such as an
HTTP route, leaves experimental languages out. Today only `json` is
experimental.

Hosted consumers that cannot spawn processes, such as postgres-meta's
`/generators/*` routes, filter on `language.inProcess`, which means the entry
generates without `spawn`, and on `!language.experimental`. Python is in-process
yet runs the project's interpreter when the host can spawn.

### The `Host`

A `Host` is what the consumer knows and the registry does not:

- `cwd`: the user's project directory. Out-of-process tools run there so they
  pick up the project's own toolchain and dependencies.
- `env`: environment for spawned tools, usually `process.env`.
- `signal`: optional `AbortSignal`; aborting cancels the generation and kills a
  spawned tool.
- `spawn(request)`: optional. Runs a command to completion and resolves with its
  exit code, stdout and stderr. It must reject with an error whose `code` is
  `"ENOENT"` when the executable is not found, as Node's `child_process` does. A
  host that cannot run processes leaves it out; an out-of-process language then
  fails with `SpawnUnavailableError`, so hosted consumers offer only `inProcess`
  languages.
- `format(code, fileName)`: optional. Replaces the formatter of in-process
  generators that format their own output. Only TypeScript does today, through
  `oxfmt`, with the file name `output.ts`. The CLI passes an identity function
  so its output stays byte-identical to what it emits today and `oxfmt` stays
  out of its bundle. Leave it out to get each generator's default, which for
  TypeScript needs `oxfmt` installed: it is an optional peer dependency, loaded
  only when the default formatter runs, so hosts that always pass `format` never
  need it.

`createNodeHost({ cwd, env, signal, format })` is a ready-made `Host` on
`node:child_process` for consumers without their own process runner. On Windows
it resolves the command through `PATH` and `PATHEXT` and runs `.bat` and `.cmd`
scripts through the command interpreter, since Flutter ships `dart` as
`dart.bat` there and `spawn` cannot start those directly; a command it cannot
find is reported as `ENOENT` like everywhere else. A host built on another
process runner needs the same treatment; `planSpawn` is exported so it starts
the same `cmd.exe` line, and the pieces it is built from
(`resolveWindowsCommand`, `isWindowsScript`, `quoteForCmd`) are exported for a
host that has to assemble the line itself. A token holding a double quote or a
line break is refused, since cmd.exe toggles quoting on every `"` and nothing
can escape it; a path holding `%` cannot be passed reliably either, since
`%VAR%` expands even inside quotes.

### Errors

Every failure the registry raises extends `TypegenError` and carries the
`language`, so a consumer maps them to its own error model once:

- `InvalidOptionError` (`option`): a value the language's option spec rejects.
- `SpawnUnavailableError` (`tool`): an out-of-process language was asked to
  generate through a host without `spawn`.
- `ToolNotInstalledError` (`tool`, `installHint`): the executable or package an
  out-of-process generator needs is missing in `cwd`. For Dart that is either
  the Dart SDK or the `supabase_typegen` dev dependency of the project. Python
  raises it for a missing `supabase_typegen` in a supabase-py 3 project, and
  with `tool: "supabase-py"` when the supabase-py version of a Python project
  cannot be found.
- `ToolFailedError` (`command`, `exitCode`, `stderr`): the tool exited
  unsuccessfully; the message includes its stderr.
- `MetadataRejectedError` (extends `ToolFailedError`, adds `version`): the tool
  refused the `GeneratorMetadata` document, usually because it does not
  understand this `GENERATOR_METADATA_VERSION`. The fix is updating the tool or
  the CLI so both agree.

Anything a generator throws itself, or a `spawn` rejection other than a missing
executable, passes through unchanged.

## Adding a language

Add an entry to `src/languages/` and list it in `languages`. Two shapes exist:

**In-process** (`inProcessLanguage`): wraps a generator function called in this
process. Every dependency of that generator lands in the CLI bundle, so this is
reserved for the transitional entries and, permanently, for TypeScript imported
from supabase-js.

**Out-of-process** (`externalLanguage`): describes a command line. The registry
runs it in the host's `cwd` with the sorted document from
`serializeGeneratorMetadata` on stdin and returns its stdout as the generated
code. The tool's contract:

- Read the JSON document from stdin; its `version` is
  `GENERATOR_METADATA_VERSION` and its schema is `generatorMetadataJsonSchema`,
  both from `@supabase/postgrest-typegen`.
- Write only the generated code to stdout; diagnostics and summaries go to
  stderr.
- Exit `0` on success. The entry's `classify` maps the tool's other exits to the
  typed failures, for example Dart's exit `65` (data error) to
  `MetadataRejectedError` and its "could not find package" stderr to
  `ToolNotInstalledError` with a `dart pub add` hint.

Language flags are declared as `OptionSpec`s on the entry and reach `generate`
as validated values. Keep names identical to the flags users already know, and
mark settings that only a calling program supplies as `audience: "consumer"`.

Testing splits by ownership: this package unit-tests each entry against a fake
host (arguments, working directory, stdin document, error classification), the
CLI keeps its end-to-end matrix for in-process languages plus a fake external
tool for the handoff, and each SDK repository owns the end-to-end test of its
tool against the CLI (`supabase gen types --lang dart --local` must produce the
same file as `dart run supabase_typegen --local`).

## Development

```bash
bun install
bun run test                 # bun:test, no Docker needed
bun run check-types          # tsc --noEmit
bun run check-types:consumer # type-check the way the CLI does, through @tsconfig/bun
bun run format-and-lint      # oxfmt + oxlint check
bun run knip                 # unused code and dependencies
bun run build                # emits dist/
```

## Releases

Released with release-please as its own component, tagged `typegen/vX.Y.Z`, and
published to npm as `@supabase/typegen` through OIDC trusted publishing. A
change to the `--lang` list or to the `Host`, option or error types is a change
to the CLI's public surface: describe it in the pull request so it reaches the
release notes the CLI reads before bumping.
