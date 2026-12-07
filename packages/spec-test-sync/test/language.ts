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
