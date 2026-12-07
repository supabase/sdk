# spec-test-sync

Keeps the spec tests of a Supabase SDK in line with the capability specs.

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
- **In each SDK, its reader:** which spec tests the text of a test file holds.

This package holds no code for any language.

## How an SDK uses it

The SDK holds a project such as `tools/spec-tests/`:

```
tools/spec-tests/
  package.json             links this package from a checkout of supabase/sdk
  spec-tests.config.mjs    paths, the generator and the reader
  generator.mjs            the SDK's generator
  reader.mjs               the SDK's reader
```

`package.json`:

```json
{
  "private": true,
  "type": "module",
  "scripts": {
    "sync": "spec-tests sync"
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
| `reader`     | The SDK's reader: a function from the text of a test file to the tests it holds                                  |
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
- **A test file:** sync asks the reader which tests it holds, and adds the stub
  of each id that is not among them, above the insertion marker. It changes no
  other line, so the bodies stay as their owner wrote them. A test whose id the
  spec no longer has stays too.

One scenario is one test. A `Scenario Template` is one test for each `Examples`
row.

Before it writes, sync reads its own result back through the reader. Each stub
it added has to be there once, with its link, as not implemented, and the tests
that were there have to read as before. So a generator and a reader that
disagree fail the run, and no file is written.

`sync` prints the commit of supabase/sdk it read, and what it created and added.
It warns when a spec file differs from that commit: the links in the test files
name the commit, so their lines would be off.

Exit codes: 0, 1 for something the person running it can fix, 2 for a command
line it does not know.

Not built yet:

- `sync` does not refresh the link of a scenario that changed, and does not flag
  a retired id.
- `check`, which compares the tests of an SDK with the spec.

## The test file

Sync knows two kinds of lines in a test file, in any language:

| Line                 | What it is                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------- |
| The link             | A comment line above each test, with a permalink to the scenario on GitHub and nothing else |
| The insertion marker | A comment line that contains `spec-tests-insert:`. The stubs of new tests go above it       |

Everything else it learns from the reader.

A test file repeats nothing from the spec. The id is in the native marker of the
test, and the scenario is behind the link:

```
https://github.com/supabase/sdk/blob/<commit>/packages/capability-matrix/specs/auth/session/sign_out.md?plain=1#L388
```

The line is the `Scenario:` line, or the `Examples` row of a scenario template.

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
  when it reads a new stub back.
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

A function from the text of one test file to the spec tests in it:

```ts
type SpecTestReader = (text: string) => FoundTest[];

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
