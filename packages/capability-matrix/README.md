# Supabase SDK Capability Matrix

The canonical, machine-readable record of which features exist across Supabase
client SDKs. This package is a **pure feature registry** — it defines what
features exist and what they mean. Each SDK repo is responsible for declaring
which features it implements.

A static site rendered from this data is published at
[https://supabase.github.io/sdk/](https://supabase.github.io/sdk/).

## Package layout

```
capabilities/   # One YAML file per product area (auth, database, storage, realtime, functions)
specs/          # Optional human-readable spec per feature: specs/{area}/{group}/{feature}.md
models/         # Optional Quint model of a stateful spec, mirroring specs/ (see models/README.md)
schema/         # JSON Schema for area files
docs/           # Longer-form documentation (capability-matrix.md)
src/            # TypeScript validator + site generator
test/           # Vitest suite
```

CI workflows live at the repository root under `.github/` (see [CI](#ci)).

## SDKs tracked

`javascript` · `flutter` · `python` · `swift` · `csharp` · `go` · `kotlin`

## Status values

| Status                  | Meaning                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `implemented`           | Feature is fully implemented in the SDK.                                           |
| `partially_implemented` | Feature is partially implemented. A `note` explaining what is missing is required. |
| `not_implemented`       | Feature is in scope but not yet shipped (default for unlisted features).           |
| `not_applicable`        | Feature does not apply to this SDK (e.g. browser-only APIs in a server SDK).       |

## Adding or updating a capability

1. Open the YAML for the relevant area under `capabilities/` (or create a new
   file matching the schema).
2. Add or edit a feature entry. Each feature needs `id`
   (`<area>.<group_namespace>.<method_stem>`), `name`, `description`, and an
   optional `group`.
3. Optionally add a spec file at `specs/<area>/<group>/<method>.md` covering
   what the SDK layer adds beyond the service's API spec, as a contract for
   every SDK rather than a description of any one of them (see
   `specs/TEMPLATE.md`, and "Adding a spec file" in the repository's
   `CONTRIBUTING.md`). The validator enforces that every spec file has a
   matching feature ID.
4. Optionally end the spec file with a `## Tests` section: Gherkin scenarios
   that every SDK implements as tests (see "Adding tests to a spec file" in the
   repository's `CONTRIBUTING.md`). The validator checks every section that
   exists.
5. Validate locally and open a PR. CI runs structural checks (including spec
   file and spec test validation) on every PR.

The full schema lives in `schema/capability-matrix.schema.json`.

## SDK compliance

SDK compliance is **declared in each SDK repo**, not here. To report which
features your SDK implements, add a `sdk-compliance.yaml` file to the root of
your SDK repo:

```yaml
sdk: javascript   # one of: javascript, flutter, python, swift, csharp, go, kotlin
api_coverage: additions # optional: additions (default) or full

features:
  auth.sign_in.sign_up:                implemented
  auth.sign_in.sign_in_with_password:  implemented

  auth.mfa.enroll:
    status: partially_implemented
    note: "TOTP only — phone factor not yet supported"
    symbols:
      - GoTrueClient.mfaEnroll   # public symbol names that implement this feature

  # Unlisted features default to not_implemented
```

The file is **sparse** — only list features that differ from `not_implemented`.
Unknown feature IDs and invalid status values fail CI. The matrix site leaves
such an entry out, and the sync workflow removes IDs the registry no longer has.

The optional `symbols` field maps a compliance entry to the public API symbols
in your SDK. CI uses this to detect when a PR adds a new public symbol that is
not yet registered — see [Opt-in to validation](#opt-in-to-validation) below.

### API coverage modes

`api_coverage` controls how the blocking public API check interprets the
extracted SDK surface:

- `additions` is the backward-compatible default. On pull requests, CI compares
  the current API with the target branch and requires only newly added symbols
  to be registered. Existing unregistered symbols remain grandfathered.
- `full` audits the current checkout by itself. Every extracted public symbol
  must be registered under `symbols` or `supporting_symbols`, and every
  registered symbol must still exist. It does not need a target-branch checkout,
  so the same check works on pull requests, pushes, and manual runs.

New SDKs should prefer `full`. Existing SDKs can remain on `additions` until
their current public surface has been catalogued, then switch modes in the same
change that completes that catalogue.

### Opt-in to validation

Add `.github/workflows/validate-capabilities.yml` to your SDK repo:

```yaml
on: [pull_request]
jobs:
  validate:
    uses: supabase/sdk/.github/workflows/validate-sdk-compliance-swift.yml@main
```

JavaScript / TypeScript SDKs use the `validate-sdk-compliance-javascript.yml`
workflow, which requires a `typedoc-packages` input:

```yaml
on: [pull_request]
jobs:
  validate:
    uses: supabase/sdk/.github/workflows/validate-sdk-compliance-javascript.yml@main
    with:
      typedoc-packages: packages/core/auth-js,packages/core/storage-js
```

There is one reusable workflow per language — pick the one matching your SDK:

| Language                | Workflow                                 |
| ----------------------- | ---------------------------------------- |
| Swift                   | `validate-sdk-compliance-swift.yml`      |
| JavaScript / TypeScript | `validate-sdk-compliance-javascript.yml` |
| Python                  | `validate-sdk-compliance-python.yml`     |
| Dart                    | `validate-sdk-compliance-dart.yml`       |

The JavaScript workflow requires a `typedoc-packages` input — comma-separated
package dirs (relative to the SDK root), each defining a `docs:json` script that
owns its TypeDoc entrypoints; the JS path installs with pnpm and merges all
packages. The Python workflow takes no extra inputs: it discovers the packages
to read from every `pyproject.toml` in the repository, see
[`packages/python-symbol-extractor`](../python-symbol-extractor/README.md).

This checks out the canonical feature list from this repo and runs two checks on
every PR:

1. **Compliance validation** — verifies your `sdk-compliance.yaml` against the
   canonical feature list.
2. **Public API check** — parses the SDK's public symbols and applies the
   `api_coverage` mode declared in `sdk-compliance.yaml`.

For a repository using `api_coverage: full`, invoke the reusable workflow from
every event that should enforce complete coverage:

```yaml
on:
  pull_request:
  push:
    branches: [main]
  workflow_dispatch:
```

An `additions`-mode API check is skipped outside pull requests because it needs
a target branch for comparison. Compliance-file validation still runs.

### Pinning

The compliance workflows are released as `capability-matrix/vX.Y.Z` tags (for
example `capability-matrix/v1.13.0`) via
[release-please](../../.github/workflows/release.yml). Dependabot only
understands tags in the `package/vX.Y.Z` form, so older
`capability-matrix-vX.Y.Z` and `vX.Y.Z` tags are not picked up by it. Pin
`uses:` references to a release tag's commit SHA, with the tag as a comment, the
same way this repo pins its own third-party actions:

```yaml
uses: supabase/sdk/.github/workflows/validate-sdk-compliance-swift.yml@<sha> # capability-matrix/v1.13.0
```

Dependabot picks up new tags automatically and opens a PR to bump the pin — see
each SDK repo's `dependabot.yml` (`package-ecosystem: github-actions`). Avoid
pinning to `@main`: it floats, so every consumer would pick up a change the
moment it lands on this repo, without going through that consumer's own review.

## Local development

```bash
cd packages/capability-matrix
bun install

bun test                           # test suite for the validator
bun run typecheck                  # tsc --noEmit
bun run validate                   # schema, structural and spec test checks (no network)
bun run validate --require-tests   # + every spec file needs a "## Tests" section
bun run check-spec-test-ids <dir>  # compare the test ids with the specs directory of a base checkout
bun run validate:online            # + reference checks against GitHub (needs GITHUB_TOKEN)
bun run check-models               # run the Quint model checks under models/
bun run report                     # parity report as JSON (overall, per-area, per-language)
bun run validate-compliance <file> # validate a sdk-compliance.yaml against the canonical spec
bun run aggregate                  # fetch all SDK compliance files → site/compliance.json
bun run build-site                 # render the static site to site/index.html
bun run build-site compliance.json # render the site with compliance data
```

`bun run aggregate` uses `GITHUB_TOKEN` when it is set. Without one it falls
back to anonymous requests, which GitHub limits to 60 per hour per IP address.

### History

The History page (`site/history.html`) charts the matrix over time from the
`matrix_history` schema in the repo's shared
[Supabase project](../../README.md#supabase-project). With `--local` the scripts
use the local stack (`supabase start` at the repo root):

```bash
bun run history:backfill --local       # rebuild every past day from git (clones the SDK repos into .cache/)
bun run history:record --local         # record today from site/compliance.json
bun run history:export --local         # write site/history.json
bun run history:export --from-deployed # copy the deployed history.json instead
bun run preview-site                   # serve site/ on http://localhost:4173
```

Without `--local` they use `SDK_MATRIX_SUPABASE_URL` and
`SDK_MATRIX_SECRET_KEY`. To run them against the hosted project, put both in
`.env.history` (git-ignored) and pass the file explicitly, so a plain `bun run`
never writes to it:

```bash
bun --env-file=.env.history run history:export
```

### Pull requests

The Pull requests page (`site/pulls.html`) lists the open, non-draft pull
requests of supabase/sdk that need attention: reviewed ones with unresolved
review threads or with changes requested by a reviewer who has not been asked to
review again, ones nobody but the author has reviewed, and, for a member of the
team in `team.yaml`, their own pull requests that need them and the ones waiting
on their review. A review request to the `githubTeam` of `team.yaml` goes to
every member, listed below the requests that name them. A review by a bot counts
as a review, but only a human approval counts as an approval. The GitHub GraphQL
API needs a token:

```bash
GITHUB_TOKEN=$(gh auth token) bun run pulls # write site/pulls.json
```

## CI

| Workflow                                 | Trigger                                            | What it does                                                                                                                                                                                                      |
| ---------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `capability-matrix-validate.yml`         | push to `main`, PRs touching matrix files, nightly | Tier 1: schema, tests, typecheck, structural checks. Tier 2 (PRs + nightly): reference checks against GitHub.                                                                                                     |
| `capability-matrix-models.yml`           | push to `main`, PRs touching matrix files          | Quint model checks and generated spec diagrams (`bun run check-models`). Kept out of `Validate Capabilities` so it cannot block a release.                                                                        |
| `validate-sdk-compliance-<language>.yml` | `workflow_call` from SDK repos                     | One reusable workflow per language (`swift`, `javascript`, `python`, `dart`). Validates an SDK's `sdk-compliance.yaml`; checks either newly added symbols or the complete public API according to `api_coverage`. |
| `capability-matrix-deploy-pages.yml`     | push to `main`, hourly cron, `workflow_dispatch`   | Fetches all SDK compliance files, records the day in the history database, exports `history.json`, fetches `pulls.json`, builds the site, deploys to GitHub Pages.                                                |
