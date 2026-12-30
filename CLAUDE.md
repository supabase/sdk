# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with
code in this repository.

## What This Repo Is

This is a lightweight monorepo of shared tooling for the Supabase client SDKs.
Projects live as flat siblings under `packages/`, each with a single toolchain
and no monorepo build tooling on top:

- `packages/capability-matrix/` — the **canonical feature registry** for all
  Supabase client SDKs — not the SDKs themselves. It defines what features exist
  (name, description, grouping) across 7 client SDKs (JavaScript, Flutter,
  Python, Swift, C#, Go, Kotlin). SDKs declare compliance separately in their
  own repos via `sdk-compliance.yaml` files. The output is a static capability
  matrix website at https://supabase.github.io/sdk/ showing which features each
  SDK implements.
- `packages/dart-symbol-extractor/` — Dart public API symbol extractor used by
  the Dart compliance workflow.
- `packages/go-symbol-extractor/` — Go public API symbol extractor used by the
  Go compliance workflow.
- `packages/python-symbol-extractor/`: Python public API symbol extractor used
  by the Python compliance workflow. Built on griffe; discovers packages from
  `pyproject.toml` files and follows `__all__` re-exports out of `_`-prefixed
  modules.
- `packages/postgrest-typegen/` — introspects a PostgreSQL schema into the
  `GeneratorMetadata` contract and generates PostgREST types for TypeScript, Go,
  and Python. See its own `CLAUDE.md` for architecture and how postgres-meta and
  the CLI consume it.
- `packages/typegen/`: the language registry for `supabase gen types --lang`.
  `languages` maps each name to a generator, either in-process (the four bundled
  in postgrest-typegen) or an external tool run in the user's project (Dart via
  `dart run supabase_typegen`). The CLI dispatches through it, so adding a
  language is a pull request here plus a CLI dependency bump. See its own
  `CLAUDE.md`.
- `packages/spec-test-sync/`: keeps the spec tests of an SDK in line with the
  `## Tests` sections of the capability specs. It decides which tests an SDK
  lacks, and creates and edits its test files. Generating is part of that sync,
  so the package also holds `SpecTestGenerator`, a visitor over the entries of a
  spec. What a test looks like in a language is not here: each SDK repo holds
  its own generator, which only returns text, and its own reader, which finds
  the tests in a file. Each is JavaScript (a class that extends that base class,
  a function) or a program in the SDK's language that gets JSON or file paths
  and prints JSON (`src/command-generator.ts` and `src/test-file-reader.ts`,
  both through `src/program.ts`). A config is a module, or a YAML or JSON file
  that names the two programs, so an SDK needs no JavaScript of its own and runs
  the package with `npx`. It links the parser and the compliance loader from
  capability-matrix (`link:`), so run `bun install` there first, and its build
  bundles them into `dist/` for Node. It is published to npm as
  `@supabase/sdk-spec-test-sync` and holds no specs: `--specs` tells each run
  which to read, a commit, a tag or a branch of supabase/sdk that it fetches
  with git (`src/reference.ts`), or the folder of a checkout. So a spec change
  needs no release of it, and a change to what it bundles from capability-matrix
  does. See its `README.md`.

Outside `packages/`, `docs/` holds the SDK engineering docs. Start at
`docs/README.md`. `docs/principles.md` holds the principles that every SDK
change, and every capability or spec in this repo, follows.

`supabase/` holds the Supabase project the packages share (`interfaces-metrics`,
ref `vxkleeakxdhcblzofcvq`): its config and migrations. Each package owns one
schema in it (`matrix_history` for the capability matrix). Run the Supabase CLI
from the repo root, and pass `--remote` to `supabase db push` to target the
hosted project. "Supabase project" in `README.md` has the conventions.

## Commands

Formatting runs from the repo root:

```bash
bun install                     # Install oxfmt
bun run format                  # Format the whole repo in place
bun run format:check            # What CI runs
```

The capability-matrix scripts live under `packages/capability-matrix/`. Run them
from that directory:

```bash
cd packages/capability-matrix
bun install                     # Install deps (first time / after changes)
bun test                        # Run full test suite
bun run typecheck               # TypeScript check (strict, noEmit)
bun run format-and-lint         # oxfmt --check + oxlint
bun run knip                    # Unused files, exports, and dependencies
bun run validate                # Schema, structural and spec test checks (offline)
bun run validate --require-tests  # + every spec file needs a "## Tests" section
bun run validate:online         # + reference checks against GitHub (needs GITHUB_TOKEN)
bun run check-models            # Quint model checks under models/
bun run report                  # Generate JSON parity report
bun run validate-compliance <file>  # Validate a single SDK compliance file
bun run aggregate               # Fetch all SDK compliance files via GitHub API
bun run build-site              # Build HTML site (uses cached compliance data)
bun run build-site <compliance.json>  # Build with specific compliance data
```

`bun run aggregate` uses `GITHUB_TOKEN` when it is set. Without one it falls
back to anonymous requests, which GitHub limits to 60 per hour per IP address.

To run a single test file:

```bash
bun test test/schema.test.ts
```

## Architecture

### Data Flow

```
capabilities/*.yaml  →  validate (AJV schema)  →  aggregate (GitHub API fetches SDK compliance)
                                                          ↓
                                               generate-site.ts  →  static HTML (GitHub Pages)
```

### Key Directories (under `packages/capability-matrix/`)

- `capabilities/` — YAML files, one per product area (auth, database, storage,
  realtime, functions, client). These are the source of truth for feature IDs
  and definitions.
- `schema/capability-matrix.schema.json` — JSON Schema that validates capability
  YAML files. Feature IDs must follow three-segment format:
  `area.group_namespace.feature`.
- `specs/` — Optional Markdown specs for individual features, at
  `specs/{area}/{group}/{method}.md`. A spec is additive: it covers only what
  the SDK layer adds on top of the service's API spec, never the wire itself. A
  spec can end with a `## Tests` section: one fenced `gherkin` block whose
  scenarios are the tests every SDK implements, each with a stable `@id:<slug>`
  tag. A scenario template (`Scenario Template`, which Gherkin also calls
  `Scenario Outline`) is one test per `Examples` row, with the slug in the row's
  `id` cell. The section is optional until `validate` runs with
  `--require-tests`.
- `models/` — Optional Quint models of stateful specs, at
  `models/{area}/{group}/{method}.qnt`. `src/model-checks.ts` lists each check,
  including variants that must violate their invariant; `bun run check-models`
  runs them. A spec's state diagram between `<!-- BEGIN quint-diagram … -->`
  markers is generated from its model: edit the model and run
  `bun run check-models --write`, never the diagram. The Quint CLI has its own
  `package.json` and `bun.lock` in `models/`, so the package install that SDK
  compliance workflows run does not pull it in. See `models/README.md`.
- `src/` — TypeScript source for validation, aggregation, and site generation.
- `test/` — `bun:test` suite with fixtures in `test/fixtures/`.

### Key Source Files

- `normalize-typedoc-cli.ts` — merge form: `--out <out.json> <in.json>…`
  concatenates several TypeDoc JSONs (for monorepos)
- `swift-parser.ts` — line-by-line scanner (not AST); extracts `public`/`open`
  symbols from classes, structs, actors, enums, extensions
- `packages/dart-symbol-extractor/` — sibling Dart package (Dart package name
  `dart_symbol_extractor`); `dart run bin/extract.dart <sdk-root>`; parses
  without `pub get`
- `packages/python-symbol-extractor/`: sibling Python package managed with uv;
  `uv run --frozen --no-dev python -m python_symbol_extractor <sdk-root>`; loads
  the target statically through griffe, so it needs no installation of the SDK
- `parse-ignore.ts` — `.sdk-parse-ignore` (gitignore syntax) excludes paths from
  Swift parsing; TypeScript uses TypeDoc entrypoints instead
- `api-check.ts` / `check-api-symbols.ts` — blocking public API coverage logic +
  CLI; `additions` mode diffs a PR against its base, while `full` mode
  statically audits one checkout
- `spec-tests/`: the test checker that `bun run validate` runs on every spec
  file. `markdown.ts` finds the `## Tests` section and its `gherkin` block,
  `gherkin.ts` wraps the `@cucumber/gherkin` parser, `parse.ts` applies the
  rules and returns the test model of `model.ts` or the problems with their
  lines, and `check.ts` turns those into findings and counts. The model holds
  one test per id: `parse.ts` turns each `Examples` row of a scenario template
  into a test with the row's values filled in. Docs and messages say "scenario
  template"; the code keeps the parser's name for it, outline. The rules are in
  "Adding tests to a spec file" in `CONTRIBUTING.md`; change both together.
  `retired.ts` reads `specs/retired-tests.yaml`, the test ids that are never
  used again, and `validate` fails a spec that uses one. `compare.ts` says
  whether a test reads the same in two versions of a spec. `diff.ts` and
  `src/spec-tests-diff-cli.ts` (`bun run check-spec-test-ids <base specs>`)
  compare the test ids of a pull request with its base: a removed id needs an
  entry in the retired list, and a test that gained or lost `@mock` needs a new
  id. `spec-test-sync` uses `retired.ts` and `compare.ts` too. The published
  `@supabase/sdk-spec-test-sync` is built with a copy of this folder, of
  `structural.ts` and of `compliance.ts`, and an SDK reads the specs with the
  copy of its version. So a pull request that changes what one of them accepts
  or returns also changes `packages/spec-test-sync` (at least a test of the
  change through a sync), because release-please only counts commits that touch
  that folder, and is followed by a release of that package. Until the release,
  a sync to the new specs fails with an error that says the package is behind

### CI Workflows

- `format.yml` (`Format`): runs `bun run format:check` at the root on every pull
  request and every push to main, with no path filter, because the root config
  covers every file in the repo
- `capability-matrix-validate.yml` — Runs on push to main, PRs, and nightly;
  Tier 1: schema/tests/typecheck/structural; Tier 2 (PRs + nightly): reference
  checks against GitHub. Its display name (`Validate Capabilities`) is
  referenced by `release.yml`'s `workflow_run` trigger — keep them in sync
- `capability-matrix-models.yml` (`Capability Models`): runs
  `bun run check-models` on push to main and on PRs that touch the package. It
  is a workflow of its own, not a job in `Validate Capabilities`, so a failed
  download of the Quint Rust evaluator (cached in `~/.quint`) never skips a
  capability-matrix release
- `validate-sdk-compliance-<language>.yml` — One **reusable workflow** per
  language (`swift`, `javascript`, `python`, `dart`), called by SDK repos;
  validates `sdk-compliance.yaml` and applies its `api_coverage` policy.
  `additions` (the default) checks PR-only API changes against the base branch,
  while `full` checks the complete current surface on PR, push, or dispatch
  events without a base checkout. Splitting per language avoids gating every
  step on a `language` input. For `javascript` (the supabase-js pnpm monorepo)
  pass `typedoc-packages` — comma-separated package dirs, each with a
  `docs:json` script that owns its TypeDoc entrypoints; the JS path installs
  with pnpm and merges all packages. The `python` wrapper takes no package
  inputs: the extractor discovers packages from `pyproject.toml` files. Shared
  steps live in composite actions under
  `packages/capability-matrix/actions/sdk-compliance-*` (`-validate`,
  `-check-setup`, `-check-symbols`, `-check-drift`), referenced through the
  `_sdk-spec` checkout (`./_sdk-spec/packages/capability-matrix/actions/...`)
  that the wrappers pin to `job.workflow_sha`, so wrapper and action code always
  come from the same commit. The wrappers themselves must stay in
  `.github/workflows/` (a GitHub requirement for `workflow_call`); keep them
  thin shims, since wrapper-only commits do not bump the capability-matrix
  component — force a release with a `Release-As: x.y.z` commit footer if one
  ever needs to ship alone. The Swift wrapper's check job is slow because
  `swift package dump-symbol-graph` cold-builds the whole package, so it takes a
  `runner` input (macOS label, default `macos-latest`), skips pull requests that
  touch none of `public-api-paths` or the compliance file (the `api-paths` input
  of the setup action), and caches compiled dependencies and base-commit
  symbols. Pull requests can read caches only from their own ref and the base
  branch, so a push to the default branch in additions mode (`warm-cache`)
  extracts once and saves them; pull requests only restore the build cache
- `sync-sdk-compliance.yml`: a **reusable workflow** that SDK repos run on a
  schedule. It adds the capability ids that an SDK's `sdk-compliance.yaml`
  lacks, as `not_implemented`, removes the ids that the registry no longer has,
  and opens a pull request. With the `spec-tests-config` input, the path of the
  SDK's spec test config, it also runs
  `npx @supabase/sdk-spec-test-sync@<spec-tests-version> sync --specs _sdk-spec`
  from the root of the SDK repo, so ids and test changes share one pull request.
  The package comes from npm, at the exact version the caller names in
  `spec-tests-version`. The specs are always those of the `_sdk-spec` checkout
  (at `job.workflow_sha`, with full history). So the caller pins two things: the
  workflow, which is the specs, and the package. The config is read from the
  base branch, so the run fails when it is not there. Before the sync it uses
  the SDK's own action at `.github/actions/spec-tests-setup`, when the SDK has
  one: that is where an SDK whose generator or reader is a program installs the
  toolchain and what the program depends on. The job commits every change in the
  SDK repo (`git add --all`), so anything the run itself writes there must be in
  `.git/info/exclude`, and anything that action writes there must be ignored by
  git
- `postgrest-typegen-validate.yml`: type check, lint, build and tests for
  postgrest-typegen, plus `postgrest-js type tests`, which starts the
  postgrest-js fixture database from supabase-js `master`, generates its types
  with the pull request's generator and runs postgrest-js's own type tests
  against them (SDK-1736), and `Lowest oxfmt in the peer range` and
  `Newest oxfmt in the peer range`, which rerun the tests with the lowest and
  the highest `oxfmt` the optional peer range allows, while the first job covers
  the version pinned in devDependencies. `postgrest-js type tests` is a required
  check on `main`, which is why `pull_request` triggers the workflow without a
  path filter: a `changes` job asks the API which files the pull request touches
  and the real jobs run only when `packages/postgrest-typegen` or the workflow
  changed, since a skipped job satisfies a required check while a workflow that
  never ran does not
- `Dependency release age` (composite action
  `.github/actions/dependency-release-age`, a job in both typegen workflows):
  resolves the package's runtime dependencies with pnpm and a 7-day
  `minimumReleaseAge`, the setting the Supabase CLI installs with, so a range
  that only a newer release satisfies fails on the pull request instead of in
  the CLI. `@supabase/*` packages are excluded, since the release workflows
  publish and pin them on the same day
- `typegen-validate.yml`: type check, lint, knip, build and tests for typegen,
  `Dependency release age`, plus `Supabase CLI checks` on typegen release pull
  requests only. It packs the pull request's typegen, installs the tarball into
  a supabase/cli `develop` checkout and runs the CLI checks a typegen bump can
  break: type check, lint and unit, integration and end-to-end tests of
  `src/commands/gen/types`, and the CLI build. A failure there means the CLI
  bump pull request needs a CLI change too
- `capability-matrix-deploy-pages.yml` — Fetches all SDK compliance data,
  rebuilds the site, and deploys to GitHub Pages (main push, hourly cron, manual
  dispatch). In between it records the day's matrix in the history database
  (Supabase project `vxkleeakxdhcblzofcvq`, variable `SDK_MATRIX_SUPABASE_URL`,
  secret `SDK_MATRIX_SECRET_KEY`), which upserts per day so the hourly runs are
  safe, and exports `history.json` for the History page. It also writes
  `pulls.json` for the Pull requests page (`bun run pulls`, `src/pulls/`): the
  open supabase/sdk pull requests that need their author or a requested
  reviewer, with the dropdown's people and the GitHub team whose review requests
  go to all of them in `team.yaml`. The history and pull request steps warn
  instead of failing, so the matrix deploys even when Supabase or GitHub is
  down. Every page shares the menu bar of `generate-site.ts`
- `release.yml` — release-please for capability-matrix; postgrest-typegen,
  typegen and spec-test-sync run release-please from their own workflows, so
  four components are released in total. The repo root is deliberately not
  versioned anymore (the historical root `vX.Y.Z` tags remain for consumers
  pinned to them). Both configs set `tag-separator: "/"` because dependabot only
  recognizes `package/vX.Y.Z` tags; releases before the switch used a `-`
  separator (`capability-matrix-vX.Y.Z`), which release-please still finds since
  it matches previous releases by component and version, not by separator.
  `packages/capability-matrix` (`node`, tags `capability-matrix/vX.Y.Z`) gets a
  changelog and version bump only, nothing is published; its tags are what SDK
  repos pin the reusable compliance workflows at, since the compliance logic
  lives in the package. release-please hides `docs` commits, so a spec change
  typed `docs` never opens a release pull request: spec changes are `feat`,
  `fix` or breaking (see "Commit Style"). The symbol extractors are not
  release-managed at all. `packages/postgrest-typegen` (`node`, tags
  `postgrest-typegen/vX.Y.Z`) additionally publishes: when its release is
  created, the `publish-postgrest-typegen` job builds with bun and publishes
  `@supabase/postgrest-typegen` to npm via OIDC trusted publishing (no npm
  token; the trusted publisher must be configured on npmjs.com), and the
  `release-typegen` job then waits for npm to serve the version (it can lag the
  publish by a few minutes) and opens the typegen release pull request with the
  exact pin in `packages/typegen` bumped and its `oxfmt` peer range copied, so
  one pull request both bumps the pin and releases typegen. release-please only
  builds a release pull request from commits already on its target branch, so
  the job commits the `fix(typegen):` pin bump to a staging branch, runs
  release-please against that branch, retargets the resulting pull request to
  `main`, deletes the staging branch and closes any other open typegen release
  pull request it supersedes. release-please tags it on merge because it matches
  merged release pull requests by label, title and the component in the head
  branch name, not by the branch they were opened against. `packages/typegen`
  (`node`, tags `typegen/vX.Y.Z`, config `release-please-config.typegen.json`,
  workflow `release-typegen.yml`) follows the same on-demand pattern and
  publishes `@supabase/typegen`. On-demand means both workflows run
  release-please only on `workflow_dispatch` or on a push that changes their
  manifest file, which happens only when a release PR merges; merging ordinary
  `fix:`/`feat:` commits into the package opens no release PR until someone
  dispatches the workflow. `packages/spec-test-sync` (`node`, tags
  `spec-test-sync/vX.Y.Z`, config `release-please-config.spec-test-sync.json`,
  workflow `release-spec-test-sync.yml`) is on demand in the same way and
  publishes `@supabase/sdk-spec-test-sync`: the component and the files are
  named after the folder, as for capability-matrix, and the npm name differs.
  Its publish needs `release-spec-test-sync.yml` set as the trusted publisher of
  the package on npmjs.com, with `npm publish` allowed
- bun installs through `oven-sh/setup-bun` (SHA-pinned, `bun-version: latest`),
  the same convention supabase-js uses. The runtime version deliberately floats;
  only the action itself is pinned, and dependabot's `github-actions` group
  keeps that SHA current. uv installs the same way through `astral-sh/setup-uv`;
  the Python version is pinned in the extractor's `.python-version`, since
  griffe parses with the running interpreter and a floating version would change
  what parses
- `dependabot.yml` — every JavaScript package commits a `bun.lock`, so a single
  `bun` entry globs `/packages/*`, plus `/packages/capability-matrix/models`,
  which has its own install for the Quint CLI; the Dart, Go and Python
  extractors have their own `pub`, `gomod` and `uv` entries. Do not move them
  back to the `npm` ecosystem: it rewrites `package.json` without touching
  `bun.lock`, which leaves the lockfile stale and fails every
  `bun install --frozen-lockfile` step. `oxfmt` is ignored there on purpose:
  postgrest-typegen formats its generated output with it, so a bump changes
  generated code and must be done manually in all JavaScript packages and the
  root `package.json` together. The root is not a dependabot directory, since
  `oxfmt` is its only dependency. `@supabase/postgrest-typegen` is ignored too,
  since the postgrest-typegen release workflow bumps it in the typegen release
  pull request. Every entry sets a 7-day `cooldown`, so dependabot only proposes
  versions that have been published for at least a week.

## Feature IDs

Feature IDs use three segments: `{area}.{group}.{method}` (e.g.,
`auth.sign_in.sign_in_with_password`,
`storage.file_buckets.create_file_bucket`). The area must match the file's
`area` field. IDs must be globally unique across all capability files.

## SDK Compliance Format

Each SDK repo hosts a `sdk-compliance.yaml` at a known path. Format:

```yaml
sdk: javascript
features:
  auth.sign_in.sign_in_with_password: implemented
  auth.mfa.enroll:
    status: partially_implemented
    note: "TOTP only"
    symbols:
      - GoTrueClient.mfaEnroll   # optional: public symbol names implementing this feature
  storage.file_buckets.upload: not_implemented
```

Valid status values: `implemented`, `partially_implemented`, `not_implemented`,
`not_applicable`.

The `symbols` field is optional but enables the public API check in CI: when a
PR adds a new public symbol not listed under any `symbols` entry, the check
fails and prompts the author to register it.

## Adding a Feature

1. Pick or create a YAML file in `packages/capability-matrix/capabilities/` for
   the relevant area.
2. Add the feature entry; ID must be `{area}.{group}.{feature}` and globally
   unique.
3. Run `bun run validate` — catches schema errors and duplicate IDs.
4. Optionally add a spec at
   `packages/capability-matrix/specs/{area}/{group}/{feature}.md`, following
   `specs/TEMPLATE.md`: only what an SDK implementer cannot get from the API
   spec, written as a contract that names no SDK and is precise enough that two
   implementers would build the same thing. See "Adding a spec file" in
   `CONTRIBUTING.md` for the three tests every sentence passes before a PR.
5. Optionally end the spec with a `## Tests` section, following "Adding tests to
   a spec file" in `CONTRIBUTING.md`. `bun run validate` checks it.

## Commit Style

Conventional commits: `feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`,
`ci:`. Scope is the registry area for capability and spec changes (`feat(auth)`,
`fix(storage)`), the package directory name for a package's own tooling or docs
(`fix(postgrest-typegen)`), and absent for anything outside a package. A new
capability and its spec go in one `feat` commit. A spec on its own is never
`docs`, because the tests in it are what every SDK implements and a change has
to be released: it is `feat` when it asks SDKs for new behavior, and `fix` when
it corrects behavior SDKs already have or clarifies the spec, including a new
test that pins down a bug. Use `feat(<area>)!:` or `fix(<area>)!:` for breaking
changes, meaning an SDK that passed before can fail now: a test id goes into
`specs/retired-tests.yaml`, or a feature ID is renamed (which also affects all
SDK compliance files referencing it). See "Spec changes" in `CONTRIBUTING.md`.
