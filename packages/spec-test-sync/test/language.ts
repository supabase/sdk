import {
  type FileBody,
  type FoundTest,
  type SpecCapability,
  type SpecTest,
  SpecTestGenerator,
  type SpecTestReader,
} from "../src/index";

// A made-up language for the tests of sync: `#` comments, and a test is a
// `test <id>` line with a body below it. `todo` after the id is its
// not-implemented marker, `skip <reason>` its not-applicable marker.

/** The generator an SDK in that language would hold. */
export class ExampleGenerator extends SpecTestGenerator {
  path(capability: SpecCapability): string {
    return `${capability.group}/${capability.method}.test`;
  }

  visitCapability(capability: SpecCapability, body: FileBody): string {
    return `# Spec tests for ${capability.id}\n\n${body.stubs.join("\n")}\n# ${body.insertMarker}\n`;
  }

  visitTest(test: SpecTest): string {
    return `# ${test.link}\ntest ${test.id} todo\n  fail\n`;
  }
}

/** The reader an SDK in that language would hold. */
export const exampleReader: SpecTestReader = (text) => {
  const found: FoundTest[] = [];
  text.split("\n").forEach((line, at) => {
    const match = /^test (\S+)(?: (todo|skip) ?(.*))?$/.exec(line);
    if (match === null) {
      return;
    }
    const [, id = "", marker, detail] = match;
    found.push({
      id,
      state:
        marker === "todo"
          ? "not_implemented"
          : marker === "skip"
            ? "not_applicable"
            : "implemented",
      ...(detail ? { detail } : {}),
      line: at + 1,
    });
  });
  return found;
};

/** The source of both, for a config file in a temporary SDK repository. */
export const EXAMPLE_LANGUAGE_MODULE = `
export class ExampleGenerator extends SpecTestGenerator {
  path(capability) {
    return \`\${capability.group}/\${capability.method}.test\`;
  }

  visitCapability(capability, body) {
    return \`# Spec tests for \${capability.id}\\n\\n\${body.stubs.join("\\n")}\\n# \${body.insertMarker}\\n\`;
  }

  visitTest(test) {
    return \`# \${test.link}\\ntest \${test.id} todo\\n  fail\\n\`;
  }
}

export const exampleReader = (text) =>
  text.split("\\n").flatMap((line, at) => {
    const match = /^test (\\S+)(?: (todo|skip) ?(.*))?$/.exec(line);
    if (match === null) return [];
    const state =
      match[2] === "todo"
        ? "not_implemented"
        : match[2] === "skip"
          ? "not_applicable"
          : "implemented";
    return [{ id: match[1], state, line: at + 1 }];
  });
`;

/**
 * The source of the reader as a program, for a config with a reader that is
 * a command. It reads the files whose paths it gets and prints what it found.
 * An argument that starts with `--` makes it break its contract in one way.
 * It adds the paths of each run to `reader.log`, next to itself.
 */
export const EXAMPLE_READER_PROGRAM = `
import { appendFileSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const mode = args.find((arg) => arg.startsWith("--"));
const paths = args.filter((arg) => !arg.startsWith("--"));
appendFileSync(new URL("./reader.log", import.meta.url), JSON.stringify(paths) + "\\n");

const read = (path) =>
  readFileSync(path, "utf8").split("\\n").flatMap((line, at) => {
    const match = /^test (\\S+)(?: (todo|skip) ?(.*))?$/.exec(line);
    if (match === null) return [];
    const state =
      match[2] === "todo"
        ? "not_implemented"
        : match[2] === "skip"
          ? "not_applicable"
          : "implemented";
    return [{ id: match[1], state, line: at + 1 }];
  });

if (mode === "--fail") {
  console.error("sign_out.test does not parse\\n  line 3: no such marker\\n");
  process.exit(3);
}
const files = paths.map((path) => ({ path, tests: read(path) }));
if (mode === "--text") {
  console.log(files.length + " files read");
} else if (mode === "--forget") {
  console.log(JSON.stringify({ files: [] }));
} else if (mode === "--wrong") {
  const tests = [{ id: "a.b.c.d", state: "done", line: 1 }, { id: "a.b.c.e", state: "pending", line: 0 }];
  console.log(JSON.stringify({ files: [{ path: paths[0], tests }, { path: "other.test", tests: [] }] }));
} else {
  console.log(JSON.stringify({ files }));
}
`;

/**
 * The source of the generator as a program, for a config with a generator
 * that is a command. It reads the request on its standard input and prints
 * the test file and the stubs of each capability, as `ExampleGenerator`
 * returns them. An argument that starts with `--` makes it break its
 * contract in one way. It adds the request of each run to `generator.log`,
 * next to itself.
 */
export const EXAMPLE_GENERATOR_PROGRAM = `
import { appendFileSync } from "node:fs";

const mode = process.argv.slice(2).find((arg) => arg.startsWith("--"));
if (mode === "--fail") {
  console.error("auth.session.sign_out cannot be generated\\n  no template for auth\\n");
  process.exit(3);
}
let input = "";
for await (const chunk of process.stdin) input += chunk;
appendFileSync(new URL("./generator.log", import.meta.url), input + "\\n");
const request = JSON.parse(input);

const testsOf = (capability) =>
  capability.entries.flatMap((entry) =>
    entry.kind === "scenario" ? [entry.test] : entry.examples,
  );
const stub = (test) => \`# \${test.link}\\ntest \${test.id} todo\\n  fail\\n\`;
const files = request.capabilities.map((capability) => {
  const tests = testsOf(capability);
  return {
    capability: capability.id,
    path: \`\${capability.group}/\${capability.method}.test\`,
    text: \`# Spec tests for \${capability.id}\\n\\n\${tests.map(stub).join("\\n")}\\n# \${request.insertMarker}\\n\`,
    stubs: Object.fromEntries(tests.map((test) => [test.id, stub(test)])),
  };
});

if (mode === "--text") {
  console.log(files.length + " files generated");
} else if (mode === "--forget") {
  console.log(JSON.stringify({ files: [] }));
} else if (mode === "--wrong") {
  const [first] = files;
  const [id, ...others] = Object.keys(first.stubs);
  const stubs = Object.fromEntries(others.map((other) => [other, first.stubs[other]]));
  console.log(JSON.stringify({
    separator: 1,
    files: [
      { ...first, stubs: { ...stubs, "a.b.c.d": "test a.b.c.d todo\\n" }, testNames: { [id]: 1 } },
      first,
      { ...first, capability: "storage.none.none" },
      "sign_out.test",
    ],
  }));
} else {
  console.log(JSON.stringify({ separator: "\\n", files }));
}
`;

/**
 * The source of a formatter program, for a config with a formatter. It wraps
 * the first comment of each file whose path it gets, as the lint of a language
 * with short lines would want it. An argument that starts with `--` makes it
 * break its contract in one way. It adds the paths of each run to
 * `formatter.log`, next to itself.
 */
export const EXAMPLE_FORMATTER_PROGRAM = `
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const mode = args.find((arg) => arg.startsWith("--"));
const paths = args.filter((arg) => !arg.startsWith("--"));
appendFileSync(new URL("./formatter.log", import.meta.url), JSON.stringify(paths) + "\\n");

if (mode === "--fail") {
  console.error("sign_out.test cannot be formatted\\n  line 3: unexpected token\\n");
  process.exit(3);
}
for (const path of paths) {
  if (mode === "--remove") {
    rmSync(path);
    continue;
  }
  if (mode === "--dir") {
    if (path.endsWith("sign_out.test")) {
      rmSync(path);
      mkdirSync(path);
      writeFileSync(path + "/inside", "");
    }
    continue;
  }
  const text = readFileSync(path, "utf8");
  writeFileSync(
    path,
    mode === "--implement"
      ? text.replaceAll(" todo\\n", "\\n")
      : text.replace(/^# Spec tests for (\\S+)$/m, "# Spec tests for\\n# $1"),
  );
}
`;
