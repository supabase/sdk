# Contributing to the Supabase SDK Capability Matrix

> [!IMPORTANT]
>
> **Only repository collaborators can open pull requests here.**  
> This repository is public so you can see how we design and build the Supabase
> client SDKs, but the packages in it are internal tooling for the Supabase SDK
> team. We appreciate your interest in contributing. Please direct it at our
> other
> [`supabase`](https://github.com/orgs/supabase/repositories?q=visibility%3Apublic+archived%3Afalse)
> and
> [`supabase-community`](https://github.com/orgs/supabase-community/repositories?q=visibility%3Apublic+archived%3Afalse)
> repositories, which welcome community pull requests.

Thanks for your interest in contributing. This repo is the canonical,
machine-readable record of which features exist across Supabase client SDKs. It
is a **pure feature registry**: it defines what features exist and what they
mean. Per-SDK compliance is declared in each SDK's own repo (see
[README](./README.md#sdk-compliance)).

## Ways to contribute

- **Add or update a capability** in
  `packages/capability-matrix/capabilities/<area>.yaml`
- **Document what the SDK layer adds** to a feature with a spec file under
  `packages/capability-matrix/specs/<area>/<group_namespace>/<method_stem>.md`
- **Improve the validator or site generator** in `packages/capability-matrix/`
- **Report a bug or request a change** via
  [GitHub Issues](https://github.com/supabase/sdk/issues)

For security issues, please follow [SECURITY.md](./SECURITY.md) instead of
filing a public issue.

## Before you start

- Search existing issues and open PRs to avoid duplicating work.
- For non-trivial changes (new product area, schema change, renaming a feature
  ID), open an issue first so we can align on scope. Feature ID renames are
  breaking for any SDK that already references the ID in its
  `sdk-compliance.yaml`.

## Adding or updating a capability

1. Open the YAML for the relevant area under
   `packages/capability-matrix/capabilities/` (or create a new area file
   matching `packages/capability-matrix/schema/capability-matrix.schema.json`).
2. Add or edit a feature entry. Required fields:
   - `id` — `<area>.<group_namespace>.<method_stem>` (e.g.
     `auth.sign_in.sign_in_with_password`). Must be unique and stable.
   - `name` — human-readable title.
   - `description` — one or two sentences explaining what the feature does.
   - `group` (optional) — the group ID this feature belongs to within the area.
3. Keep features SDK-agnostic. Describe observable behavior, not a specific
   language's API shape.
4. If you need a new group, add it under `groups:` at the top of the area file.

### Choosing a feature ID

- Three lowercase snake_case segments, `<area>.<group_namespace>.<method_stem>`:
  `auth.mfa.enroll`, `storage.file_buckets.upload`. The schema rejects anything
  else.
- Prefer the verb-object pattern users will recognize from the docs.
- For admin or scoped variants, namespace explicitly: `auth.admin.delete_user`.
- Once a feature ID ships, treat it as a public contract. Renames require
  coordinated updates in every SDK's `sdk-compliance.yaml`.

## Adding a spec file

Spec files are optional. They are free-form prose for humans and LLMs, and they
are additive: the service's API spec is the source of truth for the wire (paths,
request and response shapes, status codes, and error codes), and a spec file
adds only what an SDK implementer cannot get from it. That means what the SDK
layer does between the app and the wire, and what would surprise someone who has
read the API spec and nothing else.

1. Create
   `packages/capability-matrix/specs/<area>/<group_namespace>/<method_stem>.md`,
   mirroring the three segments of the feature ID: `auth.sign_in.sign_up` →
   `specs/auth/sign_in/sign_up.md`. The validator and the site only see files at
   that depth.
2. Use [`specs/TEMPLATE.md`](./packages/capability-matrix/specs/TEMPLATE.md) as
   the starting point. Remove sections that don't apply.
3. The validator enforces that every spec file maps to a real feature ID.
   Orphaned spec files fail CI.

Write what the SDK adds: defaults it fills in, state it keeps, checks it makes
before the wire, how it reshapes the response, what must happen first, and
server behavior that surprises. Do not restate request or response fields,
status codes, or error codes. Link the API spec instead. Avoid language-specific
function signatures.

A spec is normative. It states what an SDK does, in the present tense, for every
SDK at once, and it never names an SDK or records what any SDK does today. A
snapshot of current behavior rots the day one SDK changes, and it tells an
implementer nothing about what to build. Kinds of SDK are fine, such as "SDKs
that hold a session", but instances are not. When a named SDK diverges from a
spec, open an issue in that SDK's repository that cites the spec as the source
of truth, and leave the spec alone.

Every sentence is precise enough that two implementers would build the same
thing. Name the input, the exact server answer (HTTP status, `error_code`, and
the message when it carries meaning), the form a check accepts, and the body a
response carries. Words like "malformed", "invalid", "clear", "appropriate", and
"handles" usually mark a sentence that names none of those. This sentence, from
an earlier version of a spec in this repository, fails both rules:

> The server answers a malformed path id with 404 rather than 400. The existing
> SDKs validate the id as a UUID before sending, which turns that into a clear
> client-side error.

It names no input, no error, and no form, and what it does say about SDKs is a
snapshot. The same fact as a contract:

> A user id that is not a UUID is rejected before any request is sent, as the
> SDK's own argument error and never as the server error type. The server's
> answer to such an id is HTTP 404 with error code `validation_failed` and the
> message `user_id must be an UUID`, the same status an unknown user gets with
> `user_not_found`, so code that branches on the status would read a typo as a
> missing user. SDKs accept at least the canonical hyphenated form, 32
> hexadecimal digits in groups of 8, 4, 4, 4, and 12, in either case.

A check the SDK makes before the wire is defined under `## Errors`, not
`## Behavior`, in those terms: the input, the form it accepts, the error the SDK
raises, and the server answer it pre-empts.

The service's behavior is not the spec's subject. A sentence about the service
earns its place only as the premise of what the SDK does, in the same sentence
as the obligation: "the body is an empty object, so the SDK returns nothing".
What the service does beyond that is linked, never described: the guide on
[supabase.com/docs](https://supabase.com/docs) when one covers it, otherwise the
handler in the service's source. A spec that explained what a hard delete
removes, what blocks it, and how a soft delete obfuscates the email was
describing the service, and an implementer who needs those facts reads the
guide, which owns them and is maintained by the people who change them.

When the API spec is wrong or incomplete for an operation, the `## API` section
says so in one line, as a fact, and links the handler in the service's source.
The condition that retires that line goes in an HTML comment directly below it,
with the upstream issue URL, never in the prose: "until it is corrected" is
noise to the reader and undermines the sentence it hangs off. When the API spec
is fixed, delete the line and its comment together.

Before opening the PR, apply four tests to every sentence. Removal: delete it if
an implementer could reconstruct it from the linked API spec, and if only the
API section is left, the feature does not need a spec file. Snapshot: delete it
if it names an SDK or describes what SDKs do today. Precision: rewrite it if two
implementers could read it and build different things. Service: delete it if it
describes the service and removing it changes nothing about what the SDK does,
linking the guide or the handler if a reader would still need the fact. Then
search `specs/` for the same wording in sibling files, because specs copy from
each other and a fix to one is a fix to all of them.

## Adding tests to a spec file

A spec file can end with a `## Tests` section. It holds scenarios written in
[Gherkin](https://cucumber.io/docs/gherkin/reference/), and each scenario is one
test that every SDK implements. A scenario template is one test per row of its
`Examples` tables. The section is optional for now. `bun run validate` checks
every section that exists.

````markdown
## Tests

```gherkin
Feature: auth.session.sign_out

  @id:local_no_session
  Scenario: Local sign-out without a stored session
    Given no session is stored
    When the app signs out with scope "local"
    Then the call succeeds
    And no request is sent
    And the sign-out event is emitted once

  @id:global_5xx_keeps_session @mock
  Scenario: Global sign-out keeps the session when logout fails
    Given a stored session with a valid access token
    And the server answers the logout request with 500
    When the app signs out with scope "global"
    Then the call fails with the server's error
    And the session is still stored
    And no sign-out event is emitted
```
````

The validator enforces the format:

- `## Tests` is the last section of the file and holds exactly one fenced
  `gherkin` block. A `gherkin` block anywhere else in a spec file fails.
- The `Feature:` line is the feature ID that the file's path gives.
- One scenario is one test. It has a name, at least one step, and exactly one
  `@id:<slug>` tag. The slug matches `[a-z0-9_]+` and is unique within the file.
- The only other tag is `@mock`.
- `Background`, data tables, and doc strings are allowed. `Rule`, tags on the
  `Feature:` line, and free text under a `Feature:`, `Background:`, `Scenario:`,
  or `Examples:` line are not. A `#` comment line holds a note for other
  authors.
- A `Scenario Template` is allowed, under the rules of
  [Scenario templates](#scenario-templates).

The rest is for the author and the reviewer:

- **Ids are stable.** The feature ID and the slug form the qualified id of a
  test, such as `auth.session.sign_out.local_no_session`. It names the test in
  every SDK and is never written in the spec. An id never changes and is never
  reused within its feature. A wording fix or a clarification keeps the id. A
  change to what a test sets up, does, or asserts is a new scenario with a new
  id. So is adding or removing `@mock`. You make that call and write the new id
  by hand: no tool can tell a clarification from a changed test.
- **The prose defines, the scenario tests.** A scenario restates a sentence or a
  table row of the prose above it. Behavior that only a scenario states goes
  into the prose first.
- **Same voice as the prose.** A scenario names no SDK and is precise enough
  that two implementers write the same test: it names the input, the exact
  server answer, and what the app observes.
- **The local stack is the default.** A scenario with no `@mock` tag runs
  against a local Supabase stack, so the real server checks it in every SDK. Tag
  a scenario `@mock` only when no sequence of public or admin API calls on a
  local stack produces the server answer, such as a `500`. Server config is not
  a reason to mock. A `@mock` scenario is a claim about the server that no
  server checks, so keep the set small. A scenario keeps its backend for as long
  as it keeps its id: one that moves between the local stack and a mock is
  another test, with a new id.
- **A scenario states what it needs.** It may assume a default local stack,
  email sign-up without confirmation, the publishable key, and the secret key.
  Everything else is in a `Given`: the rows the scenario creates, any table with
  its columns, constraints, and policies, and any config setting that differs
  from the default, as in "Given refresh token rotation is disabled". Each SDK
  provides these in its own test stack. There is no shared fixture, so the
  scenario text is the contract and has to be complete.

`bun run validate --require-tests` also fails a spec file that has no `## Tests`
section. CI turns that option on once every spec file has one.

These rules are code too: the parser in
`packages/capability-matrix/src/spec-tests`. An SDK reads the specs with the
copy of that parser that its version of `@supabase/sdk-spec-test-sync` was built
with. So a pull request that changes what the parser accepts, or what it returns
for a test, also needs a new version of that package. Its README says how, under
[Releases](./packages/spec-test-sync/README.md#releases).

### Scenario templates

Tests that share every step and differ only in their values go in one
[`Scenario Template`](https://cucumber.io/docs/gherkin/reference/#scenario-outline).
Each row of an `Examples` table is one test, and its first cell is the test's
slug:

```gherkin
  Scenario Template: Local sign-out stays signed out on <answer>
    Given a stored session with a valid access token
    And the server answers the logout request with <answer>
    When the app signs out with scope "local"
    Then the call fails with the server's error
    And no session is stored

    @mock
    Examples: Answers a local stack cannot produce
      | id                         | answer               |
      | local_400_bad_jwt          | 400 bad_jwt          |
      | local_401_no_authorization | 401 no_authorization |
      | local_404                  | 404                  |
      | local_500                  | 500                  |
```

`Scenario Outline` is Gherkin's other name for the same keyword. The validator
reads both. Write `Scenario Template`.

The validator enforces the format of a template as well:

- The first column of every `Examples` table is `id`. Each of its cells holds
  the slug of that row's test, under the rules of an `@id:<slug>` tag: it
  matches `[a-z0-9_]+` and is unique within the file. The template itself has no
  `@id:` tag.
- Every `<placeholder>` in the template's name and steps is a column of every
  `Examples` table, and every column other than `id` is used by a placeholder.
  In a template, text of the form `<name>` is always a placeholder.
- A template has at least one `Examples` table. Each table has a header and at
  least one row, and no column name twice. The text after `Examples:` is a label
  for readers.
- `@mock` on the template tags every row. `@mock` on one `Examples` table tags
  the rows of that table. Neither takes another tag.

For the author and the reviewer:

- **Only for rows that share every step.** A row that needs a `Given` of its
  own, such as the calls that make a local stack give a certain answer, is its
  own scenario.
- **A row's id is as stable as a scenario's.** A new row is a new id. A change
  to the steps of the template changes the test of every row, so each row gets a
  new id unless the change is a wording fix or a clarification.
- **Every row is written out.** Gherkin does not combine two lists, so each
  combination of values is a row of its own.

### Retiring a test

A test id is never used again once it is gone. So an id that leaves a spec moves
to
[`specs/retired-tests.yaml`](./packages/capability-matrix/specs/retired-tests.yaml),
in the same pull request:

```yaml
retired:
  - id: auth.session.sign_out.default_scope_is_sent
    date: 2026-12-08
    replaced_by: auth.session.sign_out.default_scope_is_local
```

- `id` is the qualified id: the feature id and the slug.
- `date` is the day it was retired.
- `replaced_by` is optional: the id of the test that took its place.

When to retire an id:

- You remove a scenario, or a row of a scenario template.
- You change what a test sets up, does, or asserts. The changed test is a new
  scenario with a new id, and the old id is retired with `replaced_by`.
- You add or remove `@mock` on a scenario, a scenario template or an `Examples`
  table. Each test then runs against another backend, so it is a new test in the
  same way.
- You rename a feature. Every test id under it changes, so each old one is
  retired.

Each SDK then marks its test of that id, and its owner deletes it.

The validator enforces this:

- `bun run validate` fails a spec that uses a retired id, and a `replaced_by`
  that no spec has.
- On a pull request, CI compares the test ids with the base branch
  (`bun run check-spec-test-ids`). An id that was removed without an entry in
  the retired list fails. So does a test that gained or lost `@mock` under the
  same id. A test that reads differently under the same id is only listed, in
  the job summary. Nothing checks whether it needs a new id: that is the
  author's call, and the list shows the reviewer where it was made.

## SDK compliance (not in this repo)

If you're here to update which features your SDK supports, you're in the wrong
place — compliance lives in the SDK repo, not here. See the
[SDK compliance](./README.md#sdk-compliance) section of the README for the
`sdk-compliance.yaml` format and the reusable workflow to opt in to validation.

## Local development

```bash
cd packages/capability-matrix
bun install

bun test                           # test suite for the validator
bun run typecheck                  # tsc --noEmit
bun run validate                   # schema, structural and spec test checks (no network)
bun run validate --require-tests   # + every spec file needs a "## Tests" section
bun run report                     # parity report as JSON
bun run validate-compliance <file> # validate a sdk-compliance.yaml against the canonical spec
bun run aggregate                  # fetch all SDK compliance files → site/compliance.json
bun run build-site                 # render the static site to site/index.html
```

`bun run aggregate` uses `GITHUB_TOKEN` when it is set. Without one it falls
back to anonymous requests, which GitHub limits to 60 per hour per IP address.

Run `bun test`, `bun run format-and-lint`, `bun run knip`, and
`bun run validate` before opening a PR. CI runs the same checks plus spec file
validation.

## Formatting

[`oxfmt`](https://oxc.rs/docs/guide/usage/formatter) formats the whole repo. One
config at the root, [`.oxfmtrc.json`](./.oxfmtrc.json), applies across all
packages. It skips:

- `CHANGELOG.md` files, because release-please writes them.
- YAML and TOML files.
- Code blocks inside Markdown, so hand-aligned samples keep their layout.

Install it once at the repo root:

```bash
bun install
```

To format or check from the repo root:

```bash
bun run format        # rewrite files in place
bun run format:check  # report unformatted files, as CI does
```

In Markdown, prose is wrapped at 80 characters. Links, bare URLs and inline code
are never split, so a line holding one can run past 80. Write a GitHub alert
with an empty `>` line after the marker, or wrapping joins the marker with the
text and GitHub no longer renders the callout:

```markdown
> [!NOTE]
>
> The alert text.
```

The `Format` workflow fails a PR that contains unformatted files. Each package's
`bun run format-and-lint` uses the same root config. `oxfmt` is pinned to the
same exact version at the root and in every JavaScript package, and it is
upgraded in all of them together.

## Pull requests

- Keep PRs focused on one concern. A new capability and its spec belong in the
  same PR and the same `feat` commit. A spec on its own, new or changed, is
  `feat` or `fix`, with a `!` when it is breaking: see
  [Spec changes](#spec-changes). Unrelated capabilities and tooling changes get
  their own PRs.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for commit
  messages and PR titles. The squash commit that merging a pull request into
  `main` creates takes the PR's title, and its type is what release-please turns
  into the next version, as [Releases](./README.md#releases) describes.
- Describe the user-visible change in the PR body. For new features, link the
  relevant Supabase docs or upstream server endpoint when applicable.
- CI must pass before merge. Reviews are routed via [CODEOWNERS](./CODEOWNERS).

### Commit types we use

| Type       | When to use                                                                             |
| ---------- | --------------------------------------------------------------------------------------- |
| `feat`     | A new capability, or a new feature in the validator/site.                               |
| `fix`      | A bug fix in the validator, site, schema, or a correction to capability data.           |
| `docs`     | Documentation-only changes: README, CONTRIBUTING, CLAUDE.md, `docs/`, skills.           |
| `chore`    | Maintenance that doesn't change behavior — deps, tooling config, repo housekeeping.     |
| `refactor` | Code change in a package under `packages/` that neither fixes a bug nor adds a feature. |
| `test`     | Adding or updating tests in `packages/capability-matrix/test/`.                         |
| `ci`       | Changes to GitHub Actions workflows under `.github/workflows/`.                         |

Breaking changes (e.g. renaming a feature ID, changing the schema in an
incompatible way) must be flagged with `!` after the type and scope:
`feat(auth)!: rename auth.sign_in.signup → auth.sign_in.sign_up`.

### Spec changes

A spec change is never `docs`. The tests in a spec are what every SDK
implements, so a change to one changes what an SDK has to do, and it has to
reach the SDKs in a release of the capability matrix. release-please hides
`docs` commits, so a spec change typed `docs` releases nothing. Type it by what
it does to the tests:

- `feat`: the spec asks SDKs for new behavior: a new spec file, or a scenario
  for something the method did not do before.
- `fix`: the spec corrects behavior SDKs already have, or clarifies the spec: a
  scenario or an `Examples` row that pins down a bug, a wrong or ambiguous
  sentence, a typo, a detail that was missing.
- `!` after either type: the change is breaking, which means an SDK that passed
  before can fail now. That is the case when an id goes into
  [`retired-tests.yaml`](./packages/capability-matrix/specs/retired-tests.yaml)
  (see [Retiring a test](#retiring-a-test)), and when a feature is renamed.

Use the area as the scope, as in `fix(auth)` or `feat(realtime)!`.

### Scopes

The scope names the part of the repository a change touches:

- Registry content (`capabilities/<area>.yaml` and `specs/<area>/`): the area,
  as in `feat(auth)` or `fix(storage)`. The changelog is per package, so the
  area is what tells its reader which part of the registry moved.
- A package's own tooling, tests, or documentation: the package directory name,
  as in `fix(postgrest-typegen)` or `docs(capability-matrix)`.
- Anything outside a package (root documentation, workflows): no scope, as in
  `docs:` or `ci:`.

Use one scope, and do not coin sub-package scopes such as `site`, `parsers`, or
`schema`: they drift into synonyms and mean nothing in a changelog. Dependabot's
`chore(deps)` is its own convention and stays.

## Code of conduct

Please be respectful and constructive. We follow the
[Contributor Covenant](https://www.contributor-covenant.org/) in spirit — assume
good faith, keep feedback specific and actionable, and help newcomers find their
footing.

## License

By contributing, you agree that your contributions will be licensed under the
[MIT License](./LICENSE).
