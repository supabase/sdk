# spec-test-sync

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
- **In each SDK, its generator:** a class that extends `SpecTestGenerator` and
  says what a test file and a stub look like in the SDK's language. It only
  returns text.
- **In each SDK, its reader:** which spec tests a test file holds. A function in
  JavaScript, or a program in any language, such as one that uses the parser of
  the SDK's own language.

This package holds no code for any language.

## How an SDK uses it

The SDK holds a project such as `tools/spec-tests/`:

```
tools/spec-tests/
  package.json             links this package from a checkout of supabase/sdk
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
    "sync": "spec-tests sync",
    "check": "spec-tests check"
  },
  "devDependencies": {
    "@supabase/spec-test-sync": "file:../../../sdk/packages/spec-test-sync"
  }
}
```

The package is not published. An SDK links it from a checkout of supabase/sdk
next to its own repository, after building it there:

```bash
(cd packages/capability-matrix && bun install)
(cd packages/spec-test-sync && bun install && bun run build)
```

The specs come from that same checkout, so the specs and the logic are always
from one commit.

## Config

`spec-tests.config.mjs`. Paths are relative to the file.

```js
import { defineConfig } from "@supabase/spec-test-sync";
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

| Option       | Meaning                                                                                                          |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| `compliance` | The SDK's `sdk-compliance.yaml`                                                                                  |
| `generator`  | The SDK's generator: an instance of a class that extends `SpecTestGenerator`                                     |
| `reader`     | The SDK's reader: a function from the text of a test file to the tests it holds, or `{ command }` for a program  |
| `output`     | Capability area to the folder of its test files. An area left out is out of scope: the SDK has no spec tests yet |

A key that is not known is an error.

## `sync`

```bash
spec-tests sync [--config <file>]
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
git, so the checkout of supabase/sdk needs its history. A link whose commit the
checkout does not have is moved.

Before it writes, sync reads its own result back through the reader. Each stub
it added has to be there once, with its link, as not implemented, and the tests
that were there have to read as before. So a generator and a reader that
disagree fail the run, and no file is written.

`sync` prints the commit of supabase/sdk it read, and what it created, added,
moved and marked. It warns when a spec file differs from that commit: the links
in the test files name the commit, so their lines would be off.

## `check`

```bash
spec-tests check [--config <file>] [--json] [--baseline <file>]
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
adds new capability ids to an SDK's compliance file and opens a pull request. It
also runs `sync` when its caller names the SDK's project:

```yaml
jobs:
  sync:
    uses: supabase/sdk/.github/workflows/sync-sdk-compliance.yml@<commit>
    with:
      spec-tests-project: tools/spec-tests
```

- The run builds this package at the commit the caller pins the workflow at, and
  reads the specs of that commit. So the pin of the workflow is the pin of the
  specs.
- It makes that checkout the `../sdk` that the project links, installs the
  project with npm, and runs
  `spec-tests sync --config <project>/spec-tests.config.mjs` from the root of
  the SDK repo.
- New capability ids and test changes go into one pull request. Its description
  holds the report of the sync.
- Every run replaces the branch of that pull request with one fresh commit. So
  an owner writes the bodies in later pull requests, not on that branch.
- The run syncs the files of the base branch, `main` unless the caller passes
  `base-branch`. So the project has to be on that branch: a run fails when it is
  not.
- A reader that is a program needs its toolchain on the runner. The run has Node
  and Bun and nothing else. An SDK that needs more holds an action at
  `.github/actions/spec-tests-setup/action.yml`, on the base branch. When that
  file is there, the run uses the action before it installs the project. The
  action installs the toolchain. What the program depends on comes with the
  install of the project, or from the action.

## The test file

Sync and check know three kinds of lines in a test file, in any language:

| Line                 | What it is                                                                                                        |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- |
| The link             | A comment line above each test, with a permalink to the scenario on GitHub and nothing else                       |
| The retired line     | What sync makes of the link of a retired test: `spec-test-retired: <id> was retired on <date>. Delete this test.` |
| The insertion marker | A comment line that contains `spec-tests-insert:`. The stubs of new tests go above it                             |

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

An SDK's generator is a visitor over the entries of a capability spec: a
capability becomes a test file, and a scenario or a row of a scenario template
becomes a stub. Sync walks the entries and calls it.

```js
import { SpecTestGenerator } from "@supabase/spec-test-sync";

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

Rules:

- **A generator is pure.** A visit returns text. It reads no file and writes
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
- **Nothing formats the output.** What a visit returns has to pass the SDK's
  formatter and linter as it is.

The entries a generator visits:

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

```js
export default defineConfig({
  reader: { command: ["dart", "run", "bin/read_spec_tests.dart"] },
});
```

Sync runs the command in the folder of the config file, with no shell, and adds
the paths of the test files to read as further arguments:

```bash
dart run bin/read_spec_tests.dart /repo/test/spec/session/sign_out_test.dart /repo/test/spec/…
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
what an SDK's config and generator import.
