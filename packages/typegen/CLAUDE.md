# CLAUDE.md -- @supabase/typegen

## What This Package Does

The language registry for `supabase gen types --lang <language>`. It exports
`languages`, a list of `TypegenLanguage` entries mapping a `--lang` name to the
generator that renders it, so new languages need a pull request here and a
dependency bump in the CLI, never CLI code. See SDK-1955 for the decision and
SDK-1956 for the CLI adapter that replaces the CLI's hardcoded switch.

Introspection is NOT implemented here: the consumer calls `introspect()` and
passes the `GeneratorMetadata` in. `introspect`, `Queryable`,
`IntrospectOptions`, `GeneratorMetadata` and `GENERATOR_METADATA_VERSION` are
re-exported from `@supabase/postgrest-typegen` so the CLI depends on this
package alone and cannot end up with two postgrest-typegen versions. The
contract's compatibility rule, how `GENERATOR_METADATA_VERSION` relates to the
package version and who reviews contract changes are in
`packages/postgrest-typegen/README.md` under "Contract compatibility". The
registry sits above `postgrest-typegen` and the future per-SDK generator
packages (SDK-1641) to avoid a dependency cycle once TypeScript's generator
lives in supabase-js.

## Architecture

- `src/contract.ts` -- the public contract with the CLI: `Host` (cwd, env,
  signal, optional `spawn`, optional `format`), `OptionSpec`/`OptionValues`,
  `TypegenLanguage` (with optional `experimental`). Changing these is a
  semver-relevant change for the CLI.
- `src/errors.ts` -- `TypegenError` and its subclasses (`InvalidOptionError`,
  `SpawnUnavailableError`, `ToolNotInstalledError`, `ToolFailedError`,
  `MetadataRejectedError`). The CLI maps these to its actionability model
  generically; keep the fields stable.
- `src/options.ts` -- `resolveOptions`: defaults plus validation, run at the
  start of every `generate`.
- `src/languages/in-process.ts` -- `inProcessLanguage`: wraps a generator
  function; sorts the metadata first.
- `src/languages/external.ts` -- `externalLanguage`: runs a command in the
  host's `cwd` with `serializeGeneratorMetadata(sortGeneratorMetadata(m))` on
  stdin, returns stdout, classifies failures through the entry's `classify`.
- `src/languages/dart.ts` -- the first out-of-process entry:
  `dart run supabase_typegen --output -`. No `--schema` flag: the document on
  stdin already holds the schemas the consumer introspected.
- `src/languages/csharp.ts` -- `dotnet tool run supabase-typegen`, the
  `Supabase.Typegen` local tool from supabase-csharp, pinned by the project's
  tool manifest. `--csharp-namespace` becomes the tool's `--namespace`, passed
  after `--`; without it the tool reads `<RootNamespace>.Database` from the
  project in `cwd`. A tool missing from the manifest is `ToolNotInstalledError`,
  exit `65` is `MetadataRejectedError`.
- `src/languages/swift.ts` -- `supabase-typegen --access-control <level>`. For a
  version (a version pin, a version passed to `swift-typegen-source`, or the
  latest release) it runs the release's verified prebuilt binary
  (`swift-release.ts`, SDK-3304), which must have been built from the pin's
  revision or the tag's commit; a pin needs no `git` lookup. Everything else is
  built from source (SDK-3043): a branch, a commit, a local checkout, a platform
  without a prebuilt archive (only macOS and Linux x86_64 have one), Linux
  without glibc 2.35 (`getconf GNU_LIBC_VERSION`), and a release whose archive
  or attestation of that commit is missing (`ReleaseUnavailableError`). A source
  build of the commit in the cache always runs first, before any release
  download, so it also keeps later runs offline. A failed check is never built
  around. The supabase-swift source is picked in this order (SDK-3045): the
  `swift-typegen-source` option (a local checkout starting with `./`, `../`, `/`
  or `~/`, built in place and never cached; a full SHA; a version, resolved
  through its tag; a branch, resolved on every run, all with `git ls-remote`),
  the supabase-swift pin of the nearest `Package.resolved` that has one (`cwd`
  and parents, then up to two levels down, where the pins must agree), or the
  latest 3.x release with a notice. Each run logs the commit it uses. A
  source-built binary is cached per commit. There is no PATH fallback and no
  `SUPABASE_TYPEGEN`; Windows is refused. Before fetching a commit that did not
  come from upstream's own refs it proves the commit is upstream's (tag for a
  version pin, ancestry of the branch otherwise), since GitHub serves fork
  commits by SHA. The value parsing, `git ls-remote` parsing and semver
  selection are pure exported functions (`parseTypegenSource`, `parseRefs`,
  `compareVersions`, `latestRelease`) with direct tests. The build steps run
  through `host.spawn` with a temporary folder as `cwd`. The only entry that
  touches the network; `createSwift` takes the platform, the architecture, the
  release download (`releases`, `undefined` in tests that only build), the
  temporary directory and the progress `log` so tests stay hermetic.
  `swift-access-control` maps to `--access-control` and accepts only `internal`
  and `public`. Exit `65` is a rejected document.
- `src/languages/swift-release.ts` -- `releaseBinary`, the verified download of
  a prebuilt `supabase-typegen` (SDK-3042), cached in
  `releases/<version>/<commit>/<archive>/`. It hashes the release archive, gets
  its Sigstore bundle (the `<asset>.sigstore.json` release asset, else GitHub's
  attestations API by digest), verifies it with `@sigstore/verify` against the
  public-good trust root from `@sigstore/tuf`, requires `RELEASE_SIGNER`
  (issuer, `typegen-binaries.yml@refs/heads/main`, source repository), a subject
  with the asset name and digest and, last, the expected source commit (a
  mismatch is `ReleaseUnavailableError`, before anything runs), then runs the
  extracted `.partial` binary's `--version`. Only then do the binary and its
  `.sha256` file move into the cache; a cached binary is checked against that
  file before each run. `ReleaseDependencies` injects `fetch`, the trust root
  and the signature check, so tests stay hermetic; `verifyAttestation` is tested
  against the real `v3.0.0-alpha.4` bundle and trust root in
  `test/fixtures/swift-release/`. The sigstore libraries are used directly
  rather than the `sigstore` package, which also bundles the signing client.
- `src/languages/python.ts` -- in-process, but routes on the project's
  supabase-py major: one `python -c` probe of the project's interpreter
  (`$VIRTUAL_ENV`, else the nearest `.venv` in `cwd` or a parent, else `python3`
  on PATH; `Scripts\python.exe` and `python` on Windows) reads the
  `importlib.metadata` versions of `supabase`, `postgrest` and
  `supabase_typegen`. When neither supabase-py package is installed, the major
  comes from the nearest `pyproject.toml` in `cwd` or a parent that declares one
  (parsed with `smol-toml`, which the CLI already bundles; invalid files are
  skipped): the lowest release its `supabase` (else `postgrest`) dependency
  allows in the PEP 621 dependencies or optional dependencies, a PEP 735
  dependency group or a Poetry dependency table (`declaredRequirement` and
  `lowestMajor`, pure and tested directly). Markers are not evaluated, so
  declarations whose majors disagree leave the major unknown. supabase-py 2 gets
  the bundled `generatePython`. With `supabase_typegen` installed it runs
  `python -m supabase_typegen` through a per-run `externalLanguage` (exit `65`
  is a rejected document). supabase-py 3 without `supabase_typegen` throws
  `ToolNotInstalledError` with `uv add --dev supabase_typegen`. An unknown
  supabase-py in a Python project throws `ToolNotInstalledError` for
  `supabase-py`, since guessing v2 would silently write the wrong types into a
  v3 project. Outside a Python project it gets `generatePython` and a notice on
  stderr, which keeps `npx supabase gen types --lang python` working without any
  Python setup. A Python project is a virtual environment that `$VIRTUAL_ENV` or
  a `.venv` provides, or a `pyproject.toml`, `requirements*.txt`, `uv.lock`,
  `poetry.lock`, `Pipfile`, `setup.cfg`, `setup.py` or a `requirements` folder
  in `cwd` or a parent; `python3` on PATH alone is not one. A host without
  `spawn` always gets `generatePython`. `createPython` takes the platform, the
  file check, the file reader, the directory listing and the notice `log` so
  tests stay hermetic. `generatePython` stays bundled until supabase-py v2
  support ends.
- `src/languages/json.ts`: in-process, `serializeGeneratorMetadata` of the
  sorted metadata, so generators outside the registry can read the document
  through a pipe. The only entry with `experimental: true`: its output may
  change in any release, and consumers warn users when it is used. Hosted
  consumers that cannot warn leave it out.
- `src/languages/index.ts` -- the in-process `typescript` and `go` entries and
  the `languages` list. `typescript` has no user options;
  `detect-one-to-one-relationships` (default true; the CLI's deprecated
  `--postgrest-v9-compat` sets it false), `postgrest-version` and
  `default-schema` are consumer options that the CLI and postgres-meta's hosted
  route set from what they know about the target. It honors `host.format`.
- `src/node-host.ts` -- `createNodeHost`, a `Host` on `node:child_process`, plus
  the exported Windows pieces (`resolveWindowsCommand`, `isWindowsScript`,
  `quoteForCmd`, `planSpawn`) the Supabase CLI's own host reuses so both hosts
  start a `.bat` through cmd.exe with the same command line.

## Invariants

- User option `name`s are the CLI flag names verbatim (`swift-access-control`).
  `audience: "user"` options are flags; `"consumer"` options are set by the
  calling program and never rendered. `--postgrest-v9-compat` stopped being a
  registry option on purpose: it targets PostgREST 9 (2022) and only ever worked
  with `--db-url`, so the CLI adapter keeps it as a deprecated alias.
- `generate` always sorts before generating and returns complete file contents
  for every language. The bundled generators end their output with a single
  newline and in-process entries pass it on verbatim, adding a newline only when
  a `Host.format` implementation dropped it; out-of-process entries return the
  tool's stdout verbatim. The CLI writes the result as-is.
- In-process TypeScript formats through `host.format` when given. The CLI passes
  identity to keep `oxfmt` out of its bundle and its output unchanged.
- Out-of-process tools: stdout is code, stderr is diagnostics, exit 0 is
  success. `dart run` keeps stdout clean when it is not a terminal.
- `inProcess` must be accurate: it means the entry generates without `spawn`,
  and hosted consumers (postgres-meta) filter on it.
- Keep the dependency list minimal; everything here lands in the CLI bundle.
- `@supabase/postgrest-typegen` is pinned exactly, not a caret range: the
  registry promises consumers one postgrest-typegen version for introspection
  and generation alike. The `Release postgrest-typegen` workflow opens a typegen
  release pull request that bumps the pin after each release; dependabot ignores
  this dependency.

## Commands

```bash
bun run test                 # bun:test with a fake host; the node-host test spawns a shell script
bun run check-types
bun run check-types:consumer # tsc --project tsconfig.consumer.json
bun run format-and-lint
bun run knip
bun run build                # tsc --project tsconfig.build.json, emits dist/
```

`check-types:consumer` compiles `src/` with `@tsconfig/bun` plus
`customConditions: ["bun"]`, which is how the Supabase CLI type-checks this
package and, through it, `@supabase/postgrest-typegen`: both packages' `bun`
exports conditions hand the CLI `src/*.ts` rather than `dist/*.d.ts`, so the
pinned postgrest-typegen source must also pass stricter flags such as
`noUncheckedIndexedAccess`. A pin bump that fails this check must wait for a
postgrest-typegen fix.

Release pull requests also run `Supabase CLI checks` in `typegen-validate.yml`,
which installs the packed package into supabase/cli `develop` and runs the CLI's
type check, lint, build and `gen types` tests against it.

## Tests

`test/fixtures.ts` holds a deliberately unsorted `GeneratorMetadata` validated
with `parseGeneratorMetadata`. `test/in-process.test.ts` asserts each bundled
language's output equals the direct generator call on sorted input (the
byte-identity acceptance criterion, without Docker). `test/dart.test.ts` and
`test/swift.test.ts` cover the handoff and every error classification with the
fake host from `test/helpers.ts`; `test/python.test.ts` covers every routing
case with it, plus interpreter and `pyproject.toml` resolution through a fake
file check and reader. `test/swift.test.ts` also runs the source build through
`createNodeHost` against fake `git` and `swift` shell scripts on PATH;
`test/node-host.test.ts` runs a fake `dart` shell script on PATH.
