# Supabase SDK

Shared tooling and specifications for the Supabase client SDKs. This repository
is a lightweight monorepo: each project lives as a flat sibling under
`packages/`, with a single toolchain per package and no monorepo build tooling
on top.

> [!IMPORTANT]
>
> **Only repository collaborators can open pull requests here.**  
> See the full notice at the top of [CONTRIBUTING.md](./CONTRIBUTING.md).

## Packages

| Package                                                                  | Toolchain  | What it is                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`packages/capability-matrix`](./packages/capability-matrix)             | TypeScript | The canonical feature registry for all Supabase client SDKs: capability YAML data, per-feature specs, JSON Schema, validator, and site generator. Renders [supabase.github.io/sdk](https://supabase.github.io/sdk/).                                                                                               |
| [`packages/dart-symbol-extractor`](./packages/dart-symbol-extractor)     | Dart       | Public API symbol extractor for Dart SDKs, used by the Dart compliance workflow.                                                                                                                                                                                                                                   |
| [`packages/go-symbol-extractor`](./packages/go-symbol-extractor)         | Go         | Public API symbol extractor for Go SDKs, used by the Go compliance workflow.                                                                                                                                                                                                                                       |
| [`packages/python-symbol-extractor`](./packages/python-symbol-extractor) | Python     | Public API symbol extractor for Python SDKs, used by the Python compliance workflow.                                                                                                                                                                                                                               |
| [`packages/postgrest-typegen`](./packages/postgrest-typegen)             | TypeScript | Introspects a PostgreSQL schema into the `GeneratorMetadata` contract and generates PostgREST types for TypeScript, Go, and Python.                                                                                                                                                                                |
| [`packages/typegen`](./packages/typegen)                                 | TypeScript | Language registry for `supabase gen types --lang`: maps each language to its generator (in-process or an external tool) so new languages need no CLI change.                                                                                                                                                       |
| [`packages/spec-test-sync`](./packages/spec-test-sync)                   | TypeScript | Keeps the spec tests of an SDK in line with the `## Tests` sections of the capability specs: creates the test files and adds the stubs of new tests. Each SDK supplies its own generator and its own reader, in JavaScript or as programs in its own language. Published to npm as `@supabase/sdk-spec-test-sync`. |

## Repository layout

```
packages/       # One directory per project (flat siblings, one toolchain each)
supabase/       # Supabase project for storing historic data
.github/        # CI workflows and composite actions, including the reusable
                # SDK compliance workflows consumed by the SDK repos
```

The workflow and action paths under `.github/` are a public interface: SDK repos
reference
`supabase/sdk/.github/workflows/validate-sdk-compliance-<language>.yml`,
`sync-sdk-compliance.yml`, and the `sdk-compliance-*` composite actions. Those
file names and locations are stable.

## SDK compliance

If you are here to opt an SDK into compliance validation, or to update which
features your SDK supports, see the
[capability-matrix README](./packages/capability-matrix/README.md#sdk-compliance).

## Releases

Four packages are released from this repository,
[`capability-matrix`](./packages/capability-matrix),
[`postgrest-typegen`](./packages/postgrest-typegen),
[`typegen`](./packages/typegen) and
[`spec-test-sync`](./packages/spec-test-sync), each with its own version,
changelog and `<package>/vX.Y.Z` tags.

A release is a pull request that automation opens and a maintainer merges. A
GitHub Actions workflow in [`.github/workflows/`](./.github/workflows) runs
[release-please](https://github.com/googleapis/release-please), which reads the
titles of the
[conventional commits](https://www.conventionalcommits.org/en/v1.0.0/) on `main`
since the package's last git tag, takes the next version from their types (`fix`
is a patch, `feat` a minor and `!` a major, or a minor while the package is
below 1.0) and opens `chore(main): release <package> X.Y.Z`, which bumps the
version and adds the changelog entry. Each later run rebuilds that pull request
from the commits merged since, with a force push, so its version and title can
change while it is open. The edit history of its description shows what each run
added. A maintainer merges it when the release should exist, and that merge is
what creates the tag and the GitHub release. Nobody edits a changelog or a
version by hand, so the commit types in
[CONTRIBUTING.md](./CONTRIBUTING.md#commit-types-we-use) are the only input a
release has.

When the release pull request opens, and what merging it does, differs by
package:

| Package                                             | The release pull request opens                                                                                                                   | Merging it                                                                                                                                                                                                                |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`capability-matrix`](./packages/capability-matrix) | **Automatically**, by [`release.yml`](./.github/workflows/release.yml), on the first green push to `main` after a `feat` or `fix` in the package | Tags the commit and publishes nothing. The tag is what the SDK repositories pin the reusable compliance workflows at, and dependabot offers them the bump (see [Pinning](./packages/capability-matrix/README.md#pinning)) |
| [`postgrest-typegen`](./packages/postgrest-typegen) | When a maintainer dispatches [`release-postgrest-typegen.yml`](./.github/workflows/release-postgrest-typegen.yml)                                | Tags the commit and publishes `@supabase/postgrest-typegen` to npm, then opens the `typegen` release pull request, since `typegen` pins it to an exact version                                                            |
| [`typegen`](./packages/typegen)                     | When a maintainer dispatches [`release-typegen.yml`](./.github/workflows/release-typegen.yml), or when a `postgrest-typegen` release opens it    | Tags the commit and publishes `@supabase/typegen` to npm                                                                                                                                                                  |
| [`spec-test-sync`](./packages/spec-test-sync)       | When a maintainer dispatches [`release-spec-test-sync.yml`](./.github/workflows/release-spec-test-sync.yml)                                      | Tags the commit and publishes `@supabase/sdk-spec-test-sync` to npm                                                                                                                                                       |

A release pull request needs a review like any other with the maintainer who
wants the release usually approving and merging it themselves.

The three symbol extractors,
[`dart-symbol-extractor`](./packages/dart-symbol-extractor),
[`go-symbol-extractor`](./packages/go-symbol-extractor) and
[`python-symbol-extractor`](./packages/python-symbol-extractor), are not
published or tagged anywhere. The compliance workflows run them from a checkout
of this repository at the commit an SDK pins the workflow at, so each pin
carries the extractors as they were at that commit. A caller can set the
workflow's `sdk-ref` input to run them from another commit, which is for testing
a change before it merges.

## Supabase project

Packages that store data share one Supabase project, `interfaces-metrics`
(`vxkleeakxdhcblzofcvq` in the `supabase` organization). Its configuration and
migrations live in [`supabase/`](./supabase).

| Schema           | Package                                                      | What it holds                                                                               |
| ---------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `matrix_history` | [`packages/capability-matrix`](./packages/capability-matrix) | One snapshot of the capability matrix per day, read by the History page on the matrix site. |

When a package adds data to the project:

- It owns one schema and keeps its tables there. The Data API doesn't expose
  that schema.
- Its migration file names include that schema, for example
  `20261127101947_matrix_history.sql`, so the history shows which package owns
  each migration.
- Functions it calls through the Data API go in `public`, the only exposed
  schema. They are `security definer`, executable by `service_role` only, and
  named so they can't clash with another package's (`record_matrix_day`).
- It gets its own secret key, so the key can be revoked without breaking the
  other packages. Every secret key can still read and write everything, so
  separate keys don't keep the packages' data apart.
- In CI, the project URL is a repository variable and the key a secret, both
  named after the package: `SDK_MATRIX_SUPABASE_URL` and `SDK_MATRIX_SECRET_KEY`
  for the capability matrix.

Run the Supabase CLI from the repository root. The local stack uses ports
55320–55329 so it can run next to other local stacks, with Studio on
http://127.0.0.1:55323:

```bash
supabase start                              # local stack with every migration applied
supabase migration new <schema>_<change>    # new file in supabase/migrations
supabase db reset                           # re-apply all migrations locally
```

Apply migrations to the hosted project by hand once their pull request has
merged:

```bash
supabase link --project-ref vxkleeakxdhcblzofcvq
supabase db push --remote --dry-run         # without --remote, db push targets the local stack
supabase db push --remote
```

Linking records the hosted project's service versions in `supabase/.temp`, and
`supabase start` then runs the same versions locally. If one has no public image
(PostgREST v17.1 at the moment), delete its file, here
`supabase/.temp/rest-version`, to fall back to the CLI's default.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md). Run each package's own toolchain from
its directory:

```bash
cd packages/capability-matrix && bun install && bun test
cd packages/spec-test-sync && bun install && bun test
cd packages/dart-symbol-extractor && dart pub get && dart test
cd packages/go-symbol-extractor && go test ./...
cd packages/python-symbol-extractor && uv sync --frozen && uv run --frozen pytest
```
