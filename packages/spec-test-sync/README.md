# @supabase/sdk-spec-test-sync

Keeps the spec tests of a Supabase SDK in line with the capability specs, and
checks that they are.

A capability spec in
[`packages/capability-matrix/specs`](../capability-matrix/specs) can end with a
`## Tests` section: scenarios that every SDK tests. A spec test is the test of
one scenario in one SDK. This package creates the test files and adds the stub
of each new test. The owner of the SDK writes the bodies.

Generating is part of a sync: sync decides which tests an SDK lacks, and writes
their code. What that code looks like is the one thing it does not know.

- **Here:** reading the specs, deciding which capabilities need tests, and
  creating and editing the test files, the same way for every SDK. Also
  `SpecTestGenerator`, the base class of a generator.
- **In each SDK, its generator:** what a test file and a stub look like in the
  SDK's language. A class in JavaScript that extends `SpecTestGenerator`, or a
  program in any language. It only returns text.
- **In each SDK, its reader:** which spec tests a test file holds. A function in
  JavaScript, or a program in any language, such as one that uses the parser of
  the SDK's own language.

This package holds no code for any language, and no specs: each run is told
which specs to read. See [The specs](#the-specs).

## How an SDK uses it

An SDK holds a config, a generator and a reader, in one of two forms, and can
add a formatter. Both forms need Node and git, and no other package.

### With programs in the SDK's language

The generator and the reader are programs in the SDK's own language, and the
config is a YAML or a JSON file. The SDK holds no JavaScript and no
`package.json`:

```
packages/spec_test/
  spec_tests.yaml                 paths, and the commands of the two programs
  bin/generate_spec_tests.dart    the SDK's generator
  bin/read_spec_tests.dart        the SDK's reader
```

It runs the package with `npx`, from anywhere in its repository:

```bash
npx @supabase/sdk-spec-test-sync@<version> sync --specs main --config packages/spec_test/spec_tests.yaml
npx @supabase/sdk-spec-test-sync@<version> check --specs main --config packages/spec_test/spec_tests.yaml
```

Name the version, so that a run is the same on every machine. The package is
called `@supabase/sdk-spec-test-sync` and its command `spec-tests`, so `npx`
needs the name of the package.

### With a Node project

The generator is a class in JavaScript, and the reader a function in JavaScript
or a program. The SDK holds a project such as `tools/spec-tests/`:

```
tools/spec-tests/
  package.json             depends on this package
  spec-tests.config.mjs    paths, the generator and the reader
  generator.mjs            the SDK's generator
  reader.mjs               the SDK's reader, when it is a function
```

`package.json`:

```json
{
  "private": true,
  "type": "module",
  "scripts": {
    "sync": "spec-tests sync --specs main",
    "check": "spec-tests check --specs main"
  },
  "devDependencies": {
    "@supabase/sdk-spec-test-sync": "<version>"
  }
}
```

To use a version that is not released, link the package from a checkout of
supabase/sdk next to the SDK's repository, after building it there:

```json
"@supabase/sdk-spec-test-sync": "file:../../../sdk/packages/spec-test-sync"
```

```bash
(cd packages/capability-matrix && bun install)
(cd packages/spec-test-sync && bun install && bun run build)
```

## Config

A module, `spec-tests.config.mjs` in the working directory unless `--config`
names another, or a file of data: one that ends in `.yaml`, `.yml` or `.json`.
Paths are relative to the file.

A module:

```js
import { defineConfig } from "@supabase/sdk-spec-test-sync";
import { SwiftGenerator } from "./generator.mjs";
import { readSpecTests } from "./reader.mjs";

export default defineConfig({
  compliance: "../../sdk-compliance.yaml",
  generator: new SwiftGenerator(),
  reader: readSpecTests,
  output: {
    auth: "../../Tests/IntegrationTests/Spec",
  },
});
```

A file of data, here `spec_tests.yaml`:

```yaml
compliance: ../../sdk-compliance.yaml
generator:
  command: [dart, run, "spec_test:generate_spec_tests"]
reader:
  command: [dart, run, "spec_test:read_spec_tests"]
formatter:
  command: [dart, run, "spec_test:format_spec_tests"]
output:
  auth: ../supabase_auth/test/spec
```

| Option       | Meaning                                                                                                          |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| `compliance` | The SDK's `sdk-compliance.yaml`                                                                                  |
| `generator`  | The SDK's generator: an instance of a class that extends `SpecTestGenerator`, or `{ command }` for a program     |
| `reader`     | The SDK's reader: a function from the text of a test file to the tests it holds, or `{ command }` for a program  |
| `formatter`  | Optional. The SDK's formatter: `{ command }` for a program that sync runs on the files it wrote                  |
| `output`     | Capability area to the folder of its test files. An area left out is out of scope: the SDK has no spec tests yet |

A file of data holds no class and no function, so its generator and its reader
are programs.

A key that is not known is an error. The config names no commit of the specs:
that is the `--specs` of each run.

## The specs

`--specs <reference>` tells a run which specs to read. So one version of the
package syncs an SDK to any commit of the specs, and a change to a spec needs no
new version. A sync writes the commit it read into the link above each test it
adds or moves.

| Reference                            | What a run reads                                                        |
| ------------------------------------ | ----------------------------------------------------------------------- |
| A commit, by all 40 characters       | supabase/sdk at that commit                                             |
| A tag, as `capability-matrix/vX.Y.Z` | supabase/sdk at that release                                            |
| A branch, as `main`                  | supabase/sdk at the tip of that branch                                  |
| A folder                             | The checkout of supabase/sdk in that folder, with what is not committed |

- **A commit, a tag or a branch** is fetched from supabase/sdk on GitHub with
  git, into a temporary folder that the run removes. Only that one commit is
  fetched. A run that needs an older commit fetches that one too.
- **A folder** is read as it is, and is never changed. Its path is relative to
  the working directory. A run that needs an older commit has to find it there,
  so the checkout needs its history. A folder wins over a branch of its name.

A run needs an older commit to tell whether a scenario changed since the commit
that the link of its test names.

### Specs that are newer than the package

The parser of the spec files is part of the package: the one it was built with.
Specs that are newer than the package can need a newer parser. A run that cannot
read the specs fails, and compares its own version with the version the package
has at the commit of the specs:

```
spec-tests: Cannot read the specs of supabase/sdk at <commit>. This is
@supabase/sdk-spec-test-sync <version> and that commit has <newer version>, so its specs are
probably written for a newer parser. Update @supabase/sdk-spec-test-sync to
<newer version> or newer and run again.
  - packages/capability-matrix/specs/auth/session/sign_out.md:212: ...
```

When the commit has no newer version, the error names both causes instead: a
spec that is invalid at that commit, or a parser change that is not released
yet. A change that an older parser still accepts, and reads differently, is not
caught.

## `sync`

```bash
spec-tests sync --specs <reference> [--config <file>]
```

A capability needs spec tests when all of this holds:

- Its spec file has a `## Tests` section.
- Its status in the compliance file is `implemented` or `partially_implemented`.
- Its area is in `output`.

For each such capability, sync asks the generator for the path of its test file.
Then:

- **No test file yet:** sync writes the file as the generator returns it, with
  one stub for each test.
- **A test file:** sync asks the reader which tests it holds. Then it changes
  only the lines it owns:
  - **A new test.** It adds the stub of each id the file does not hold, above
    the insertion marker.
  - **A reworded scenario.** The text of a scenario changed under the same id.
    It moves the link of the test to the current commit and line, and names the
    test in its report. Only a wording fix or a clarification keeps an id: a
    change to what a scenario tests is a new id
    ([Retiring a test](../../CONTRIBUTING.md#retiring-a-test)). So the body
    should still fit. Its owner checks that once: a clarification can show that
    a body followed another reading.
  - **A retired id.** It replaces the link of the test with a line that says so.
    The owner deletes the test.

  The bodies stay as their owner wrote them.

One scenario is one test. A `Scenario Template` is one test for each `Examples`
row.

The text of a scenario has changed when its name or its steps differ from the
spec at the commit the link names. Its `@mock` tag is not part of that: a
scenario that gains or loses the tag gets a new id, and the id check of
capability-matrix fails a pull request that changes the tag under the same id.
For a row of a scenario template, the name and the steps have the row's values
filled in. A scenario that only moved in its file has not changed, so its link
stays: a link names a commit and does not drift. Sync reads the old version with
git, at the commit the link names: see [The specs](#the-specs). A link whose
commit it cannot read is moved.

Before it writes, sync reads its own result back through the reader. Each stub
it added has to be there once, with its link, as not implemented, and the tests
that were there have to read as before. So a generator and a reader that
disagree fail the run, and no file is written.

After it writes, sync runs the formatter on the files it wrote, when the config
names one: see [The formatter](#the-formatter).

`sync` prints the commit of supabase/sdk it read, and what it created, added,
moved and marked. It warns when a spec file in a folder differs from that
commit: the links in the test files name the commit, so their lines would be
off.

## `check`

```bash
spec-tests check --specs <reference> [--config <file>] [--json] [--baseline <file>]
```

Compares the tests of an SDK with the specs, for the same capabilities as
`sync`, and writes nothing.

**Broken.** Always a failure:

| Finding                   | What is wrong                                                                 |
| ------------------------- | ----------------------------------------------------------------------------- |
| `unknown_id`              | A test has an id that its capability's spec does not have and no list retires |
| `duplicate_id`            | An id has a second test                                                       |
| `test_without_link`       | A test has no link above it                                                   |
| `link_without_test`       | A link has no test below it                                                   |
| `missing_reason`          | A not-applicable test gives no reason                                         |
| `missing_issue`           | A pending test names no issue                                                 |
| `pending_without_partial` | A test is pending and its capability is not `partially_implemented`           |

**Behind.** The spec moved and the tests have not followed. Reported, and what a
`sync` closes:

| Finding            | What is behind                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `missing_file`     | A capability that needs tests has no test file                                               |
| `missing_id`       | A test of the spec has no test in the file                                                   |
| `changed_scenario` | The text of a scenario changed under the same id since the commit the link of its test names |
| `retired_id`       | A test has a retired id. It stays behind until its owner deletes it                          |

A test that is not implemented, not applicable or pending is not a finding: its
id is there. The first line of the report counts the tests by state.

`--baseline <file>` names the `--json` output of a check of another checkout of
the SDK, such as the base branch of a pull request. A behind finding that the
baseline does not have then fails the check: the change under review caused it.
So a pull request that deletes a spec test fails, and one that only moves to a
newer commit of the specs does not.

`--json` prints the report: the commit, one row per required test with its state
(`implemented`, `not_implemented`, `not_applicable`, `pending` or `missing`),
and the findings. Paths are relative to the working directory.

Exit codes of both commands: 0, 1 when a sync cannot be done or a check fails, 2
when the command line is not known or a check cannot run.

## In CI

The reusable workflow
[`sync-sdk-compliance.yml`](../../.github/workflows/sync-sdk-compliance.yml)
brings the capability ids of an SDK's compliance file in line with the registry
and opens a pull request. It also runs `sync` when its caller names the SDK's
config and a version of this package:

```yaml
jobs:
  sync:
    uses: supabase/sdk/.github/workflows/sync-sdk-compliance.yml@<commit>
    with:
      spec-tests-config: packages/spec_test/spec_tests.yaml
      spec-tests-version: <version>
```

- The run reads the specs of the commit the caller pins the workflow at: it
  passes its own checkout of supabase/sdk as `--specs`. So the pin of the
  workflow is the pin of the specs.
- It gets this package from npm, at the exact version in `spec-tests-version`,
  and runs
  `npx @supabase/sdk-spec-test-sync@<version> sync --specs <its checkout> --config <spec-tests-config>`
  from the root of the SDK repo.
- So the caller pins two things, and moves them together: specs that are newer
  than the package can need a newer parser. See
  [Specs that are newer than the package](#specs-that-are-newer-than-the-package).
- Changes to the capability ids and test changes go into one pull request. Its
  description holds the report of the sync.
- Every run replaces the branch of that pull request with one fresh commit. So
  an owner writes the bodies in later pull requests, not on that branch.
- The run syncs the files of the base branch, `main` unless the caller passes
  `base-branch`. So the config has to be on that branch: a run fails when it is
  not.
- A generator, a reader or a formatter that is a program needs its toolchain on
  the runner. The run has Node and Bun and nothing else. An SDK that needs more
  holds an action at `.github/actions/spec-tests-setup/action.yml`, on the base
  branch. When that file is there, the run uses the action before the sync. The
  action installs the toolchain and what the programs depend on. An SDK whose
  config is a module installs its Node project there.
- The pull request holds every change in the SDK repo after the run. So what
  that action or a program writes there has to be ignored by git.

## The test file

Sync and check know three kinds of lines in a test file, in any language:

| Line                 | What it is                                                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The link             | A comment line above each test, with a permalink to the scenario on GitHub and nothing else                                                                                                                                           |
| The retired line     | What sync makes of the link of a retired test: `spec-test-retired: <id> was retired on <date>. Delete this test.` The facts wrap at 80 columns and `Delete this test.` is a line of its own, each with the comment prefix of the link |
| The insertion marker | A comment line that contains `spec-tests-insert:`. The stubs of new tests go above it                                                                                                                                                 |

A link belongs to the first test below it. Everything else they learn from the
reader.

A test file repeats nothing from the spec. The id is in the native marker of the
test, and the scenario is behind the link:

```
https://github.com/supabase/sdk/blob/<commit>/packages/capability-matrix/specs/auth/session/sign_out.md?plain=1#L388
```

The line is the `Scenario:` line, or the `Examples` row of a scenario template.

The retired tests are those of
[`specs/retired-tests.yaml`](../capability-matrix/specs/retired-tests.yaml).

## The generator

An SDK's generator says what the spec tests look like as code in its language: a
capability becomes a test file, and a scenario or a row of a scenario template
becomes a stub.

It comes in two forms. An SDK picks one in its config. [The rules](#the-rules)
and [the entries](#the-entries) are the same for both.

### A class

A class in JavaScript that extends `SpecTestGenerator`: a visitor over the
entries of a capability spec. Sync walks the entries and calls it.

```js
import { SpecTestGenerator } from "@supabase/sdk-spec-test-sync";

export class DartGenerator extends SpecTestGenerator {
  path(capability) {
    return `${capability.group}/${capability.method}_test.dart`;
  }

  visitCapability(capability, { stubs, insertMarker }) {
    return `// Spec tests for ${capability.id}.\n...${stubs.join("\n")}\n  // ${insertMarker}\n}\n`;
  }

  visitTest(test) {
    return `  // ${test.link}\n  specTest('${test.id}', notImplemented: true, ...);\n`;
  }
}
```

| Member                  | What it returns                                                                                                               | Default                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `path`                  | The path of the capability's test file, relative to the folder of its area                                                    | None: implement it             |
| `visitCapability`       | The whole text of a new test file. It places `stubs` and puts `insertMarker` alone on a comment line below them               | None: implement it             |
| `visitTest`             | The stub of one test: the link line, the native id marker, the not-implemented marker and a body of one failing line          | None: implement it             |
| `visitScenario`         | The stub of a `Scenario:`                                                                                                     | `visitTest` of its test        |
| `visitScenarioTemplate` | The stubs of a `Scenario Template:`, one per `Examples` row                                                                   | `visitExample` of each row     |
| `visitExample`          | The stub of one row                                                                                                           | `visitTest` of the row         |
| `testName`              | The name the stub gives the test, where the language wants one that is unique in a file. Two tests with one name are an error | `undefined`: no such name      |
| `separator`             | What goes below a stub that is added to a file that exists                                                                    | One line break: one empty line |

So a generator that implements `path`, `visitCapability` and `visitTest` gets
one test per scenario and per row.

### A program

A program in any language, for an SDK that writes its generator in its own
language and so holds no JavaScript.

```yaml
generator:
  command: [dart, run, "spec_test:generate_spec_tests"]
```

A run starts the command once, in the folder of the config file, with no shell.
The program gets one JSON document on its standard input: the text of the
insertion marker, and the capabilities that need spec tests, each with
[its entries](#the-entries):

```json
{
  "insertMarker": "spec-tests-insert: new stubs go above this line",
  "capabilities": [
    {
      "id": "auth.session.sign_out",
      "area": "auth",
      "group": "session",
      "method": "sign_out",
      "entries": [
        {
          "kind": "scenario",
          "test": {
            "id": "auth.session.sign_out.local_no_session",
            "slug": "local_no_session",
            "link": "https://github.com/supabase/sdk/blob/<commit>/packages/capability-matrix/specs/auth/session/sign_out.md?plain=1#L388",
            "backend": "stack"
          }
        }
      ]
    }
  ]
}
```

It prints one JSON document to its standard output, with one entry for each
capability it got:

```json
{
  "separator": "\n",
  "files": [
    {
      "capability": "auth.session.sign_out",
      "path": "session/sign_out_test.dart",
      "text": "// Spec tests for auth.session.sign_out.\n...",
      "stubs": {
        "auth.session.sign_out.local_no_session": "  // https://github.com/...\n  specTest(...);\n"
      },
      "testNames": {}
    }
  ]
}
```

| Field        | What it holds                                                               | As a class                  |
| ------------ | --------------------------------------------------------------------------- | --------------------------- |
| `capability` | The id of the capability the entry is for                                   |                             |
| `path`       | The path of its test file, relative to the folder of its area               | `path`                      |
| `text`       | The whole text of a new test file, with every stub and the insertion marker | `visitCapability`           |
| `stubs`      | Test id to the stub of that test, for every test of the capability          | `visitTest`                 |
| `testNames`  | Test id to the name its stub gives the test. Can be left out                | `testName`                  |
| `separator`  | What goes below a stub that is added to a file that exists. Can be left out | `separator`: one line break |

- **Every test, every time:** the program does not know which test files exist.
  It returns the file and the stub of every test. Sync writes `text` when there
  is no file yet, and otherwise adds `stubs[id]` for each test the file lacks.
- **The capabilities:** those that need spec tests, as [`sync`](#sync) defines
  it. With none, the program is not run.
- **`check` runs it too:** it needs the paths of the test files.
- **A failure:** the program exits with 0. Any other exit code fails the run,
  and what the program wrote to its standard error is shown as the reason. So
  does output that breaks this contract: a capability that is missing, there
  twice or not asked for, or a test without a stub.
- **What it needs:** the run needs the program and what it depends on. See
  [In CI](#in-ci) for the weekly workflow.

### The rules

- **A generator is pure.** It returns text. It reads no test file and writes
  none. Sync does all the file work.
- **One stub per test.** A scenario template gets one stub per row. The stub of
  a row that is added to the spec later is added on its own, so a row cannot
  depend on its neighbours.
- **A stub ends with a line break** and holds its link once, alone on a comment
  line.
- **A test file repeats nothing from the spec.** An entry holds the id, the
  slug, the link and the backend of a test, and no name and no steps. The
  scenario is behind the link.
- **The backend is the one thing a stub may mark.** `mock` means the scenario is
  tagged `@mock`: the test answers the request itself. A generator may mark such
  a stub in its language. Its reader then reports the mark, and sync checks it
  when it reads a new stub back. The mark never goes stale: the backend of a
  test does not change under its id.
- **Nothing formats the output.** What a generator returns has to pass the SDK's
  formatter and linter as it is.

### The entries

What a generator gets for each capability:

```ts
interface SpecCapability {
  id: string; // auth.session.sign_out
  area: string; // auth
  group: string; // session
  method: string; // sign_out
  entries: (SpecScenario | SpecScenarioTemplate)[];
}

interface SpecScenario {
  kind: "scenario";
  test: SpecTest;
}

interface SpecScenarioTemplate {
  kind: "template";
  examples: SpecTest[]; // one per Examples row
}

interface SpecTest {
  id: string; // auth.session.sign_out.local_no_session
  slug: string; // local_no_session
  link: string; // permalink to the scenario on GitHub
  backend: "stack" | "mock"; // mock: the scenario is tagged @mock
}
```

## The reader

The reader says which spec tests a test file holds:

```ts
interface FoundTest {
  id: string; // the qualified id in the native id marker
  state: "implemented" | "not_implemented" | "not_applicable" | "pending";
  detail?: string; // the reason of not applicable, the issue of pending
  backend?: "stack" | "mock"; // only where the SDK marks its stubs with it
  line: number; // 1-based line of the id marker
}
```

- A test with no state marker is `implemented`: it runs.
- A not-implemented marker on the test class or the file counts for every test
  in it.
- Sync sees the tests of an SDK only through the reader. A test it misses does
  not exist for sync, which then adds a second stub for it.

It comes in two forms. An SDK picks one in its config.

### A function

A function in JavaScript, from the text of one test file to the tests in it:

```ts
type SpecTestReader = (text: string) => FoundTest[];
```

```js
import { readSpecTests } from "./reader.mjs";

export default defineConfig({
  reader: readSpecTests,
});
```

### A program

A program in any language, for an SDK that reads its test files with the parser
of its own language: the Dart analyzer, Python's `ast`, SwiftSyntax.

```yaml
reader:
  command: [dart, run, "spec_test:read_spec_tests"]
```

Sync runs the command in the folder of the config file, with no shell, and adds
the paths of the test files to read as further arguments:

```bash
dart run spec_test:read_spec_tests /repo/test/spec/session/sign_out_test.dart /repo/test/spec/…
```

The program reads each file and prints one JSON document to its standard output,
with one entry for each path it got, and each test as a `FoundTest`:

```json
{
  "files": [
    {
      "path": "/repo/test/spec/session/sign_out_test.dart",
      "tests": [
        {
          "id": "auth.session.sign_out.local_no_session",
          "state": "not_implemented",
          "line": 14
        }
      ]
    }
  ]
}
```

- **The paths:** absolute, and as many as there are test files. All the test
  files that exist go to one run of the program, so a program that is slow to
  start is slow once.
- **A file that is not written yet:** sync reads its result back before it
  writes it. The program then gets the path of a copy in a temporary folder,
  with the name of the test file. So it must read a file as text, and must not
  depend on where the file is.
- **`path` in the output:** the path as the program got it.
- **A failure:** the program exits with 0 when it has read every file. Any other
  exit code fails the run, and what the program wrote to its standard error is
  shown as the reason. A file that does not parse is such a failure: a test the
  program leaves out does not exist for sync.
- **What it needs:** the run needs the program and what it depends on. See
  [In CI](#in-ci) for the weekly workflow.

## The formatter

Sync writes the lines it owns in one way for every SDK: a link, a line that
marks a retired test, the stub of a new test. Each SDK has its own formatter and
lint, with its own line length, which sync does not know. A program of the SDK
brings the files in line with them. It is optional: without one, the files stay
as sync wrote them.

```yaml
formatter:
  command: [dart, run, "spec_test:format_spec_tests"]
```

After it has written the files of a run, sync starts the command with no shell,
and adds the path of each file it wrote as one more argument. A run that created
`subscribe_auth_events_test.dart` and added stubs to `sign_out_test.dart` starts
this:

```bash
dart run spec_test:format_spec_tests \
  /repo/packages/supabase_auth/test/spec/session/sign_out_test.dart \
  /repo/packages/supabase_auth/test/spec/session/subscribe_auth_events_test.dart
```

- **The arguments:** the program and the arguments that `command` lists, then
  one absolute path for each file, each its own argument. Nothing else: no flag,
  no `--`, nothing on the standard input. With no shell, a path with a space in
  it is still one argument.
- **The files:** the files the run created or changed, and no other. A run that
  writes nothing does not start the program.
- **The runs:** one, unless the paths make the command line longer than Windows
  takes. Then sync splits the paths over runs, one after the other.
- **The folder:** the program runs in the folder of the config file.
- **The output:** sync does not read the standard output. The program exits
  with 0. Any other exit code fails the run, and what it wrote to its standard
  error is shown as the reason.

A tool that takes its own options before the paths can be the command as it is:
`[swift-format, format, --in-place]` starts
`swift-format format --in-place <path> <path>`.

The formatter may change any line, as long as sync reads each file as before.
Sync reads every file back through the reader, and fails the run when it does
not:

- The reader finds the same tests, in the same states.
- Each link stays whole, on one line above its test. A link is long, but most
  lints let a comment that is only a URL be long.
- Each retired test keeps a line with `spec-test-retired:` above it. The rest of
  that line can wrap onto the lines below it.
- The file has as many lines with `spec-tests-insert:` as sync wrote.

A formatter that fails, or a file it broke, fails the run, and sync puts the
test files back as they were before the run. So the next run writes them again,
and starts the formatter on them. The error names a file sync cannot put back.

A formatter that only formats can be the SDK's own tool, such as
`[swift-format, format, --in-place]` or `[ruff, format]`. A lint that wants more
than its formatter does, such as a short line for a comment that a formatter
does not wrap, needs a program of the SDK.

## Development

```bash
bun install          # needs `bun install` in ../capability-matrix first
bun test
bun run check-types
bun run format-and-lint
bun run knip
bun run build        # dist/ for Node, which the SDKs use
```

The parser and the test model are those of the test checker in
[`packages/capability-matrix/src/spec-tests`](../capability-matrix/src/spec-tests).
The build bundles them into `dist/`: `cli.js` is the command, and `index.js` is
what an SDK's config and generator import, with its types next to it.

`bun test` also packs the package as `npm publish` would, and runs a sync with
it outside this checkout.

## Releases

The package is `@supabase/sdk-spec-test-sync` on npm. release-please releases it
like `typegen`, on demand: dispatch
[`release-spec-test-sync.yml`](../../.github/workflows/release-spec-test-sync.yml)
on `main`, then merge the release pull request it opens. The workflow publishes
the version when that pull request merges.

A change to a spec needs no release: a run is told which specs to read.

**A change to how a spec is read does.** The build bundles three things from
`packages/capability-matrix/src`: the parser of the spec tests (`spec-tests/`),
the list of the spec files (`structural.ts`) and the compliance loader
(`compliance.ts`). An SDK reads the specs with the copy its version of this
package was built with. release-please only counts the commits that touch
`packages/spec-test-sync`, so a change to one of the three alone gives no
release. So a pull request that changes what one of them accepts or returns:

1. Also changes this package: at least a test here that covers the change
   through a sync.
2. Is followed by a release of this package, before an SDK syncs to the new
   specs.

Until then, an SDK that syncs to the new specs gets the error of
[Specs that are newer than the package](#specs-that-are-newer-than-the-package).
