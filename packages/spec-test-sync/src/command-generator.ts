import { SyncError } from "./errors.ts";
import { type CommandGenerator, SpecTestGenerator } from "./generator.ts";
import { INSERT_MARKER } from "./lines.ts";
import { type SpecCapability, type SpecTest, testsOf } from "./model.ts";
import { type Program, runProgram, shown } from "./program.ts";

/** What a generator that is a program printed for one capability. */
interface GeneratedFile {
  readonly path: string;
  readonly text: string;
  /** Test id to the stub of the test. */
  readonly stubs: Readonly<Record<string, string>>;
  /** Test id to the name its stub gives the test, where it gives one. */
  readonly testNames: Readonly<Record<string, string>>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isTextByKey = (value: unknown): value is Record<string, string> =>
  isRecord(value) &&
  Object.values(value).every((entry) => typeof entry === "string");

/**
 * A generator that answers with what a program printed. So sync and check
 * work with a generator that is a program as with one that is a class.
 */
class PrintedGenerator extends SpecTestGenerator {
  override readonly separator: string;
  private readonly files: ReadonlyMap<string, GeneratedFile>;

  constructor(files: ReadonlyMap<string, GeneratedFile>, separator: string) {
    super();
    this.files = files;
    this.separator = separator;
  }

  private file(capability: SpecCapability): GeneratedFile {
    const file = this.files.get(capability.id);
    if (file === undefined) {
      // The program got every capability that needs spec tests, and a run
      // asks for no other. So this is a bug here, not in the SDK.
      throw new Error(`The generator was not run for ${capability.id}`);
    }
    return file;
  }

  path(capability: SpecCapability): string {
    return this.file(capability).path;
  }

  visitCapability(capability: SpecCapability): string {
    return this.file(capability).text;
  }

  visitTest(test: SpecTest, capability: SpecCapability): string {
    return this.file(capability).stubs[test.id] ?? "";
  }

  override testName(
    test: SpecTest,
    capability: SpecCapability,
  ): string | undefined {
    return this.file(capability).testNames[test.id];
  }
}

/** The file a program printed for a capability, or what is wrong with it. */
function parseFile(
  file: Record<string, unknown>,
  capability: SpecCapability,
  problems: string[],
): GeneratedFile | undefined {
  const { path, text, stubs, testNames = {} } = file;
  if (
    typeof path !== "string" ||
    typeof text !== "string" ||
    !isRecord(stubs)
  ) {
    problems.push(
      `${capability.id} needs a path and a text, each as text, and its stubs by test id`,
    );
    return undefined;
  }
  const before = problems.length;
  const ids = new Set(testsOf(capability).map((test) => test.id));
  for (const id of ids) {
    if (typeof stubs[id] !== "string") {
      problems.push(`The stub of ${id} is missing`);
    }
  }
  for (const id of Object.keys(stubs)) {
    if (!ids.has(id)) {
      problems.push(`${id} has a stub and is not a test of ${capability.id}`);
    }
  }
  if (!isTextByKey(testNames)) {
    problems.push(
      `The test names of ${capability.id} must be text, by test id`,
    );
    return undefined;
  }
  return problems.length > before
    ? undefined
    : { path, text, stubs: stubs as Record<string, string>, testNames };
}

/**
 * The generator a program printed, for `capabilities`: those it was run for.
 *
 * @throws SyncError when the program did not keep to its contract.
 */
function parseOutput(
  output: string,
  capabilities: readonly SpecCapability[],
  program: Program,
): SpecTestGenerator {
  let answer: unknown;
  try {
    answer = JSON.parse(output);
  } catch {
    throw new SyncError(
      `The generator ${shown(program)} must print JSON, and did not`,
    );
  }
  const files = isRecord(answer) ? answer.files : undefined;
  if (!isRecord(answer) || !Array.isArray(files)) {
    throw new SyncError(
      `The generator ${shown(program)} must print an object with a list of files`,
    );
  }

  const problems: string[] = [];
  const { separator = "\n" } = answer;
  if (typeof separator !== "string") {
    problems.push("separator must be text");
  }
  const asked = new Map(
    capabilities.map((capability) => [capability.id, capability]),
  );
  const seen = new Set<string>();
  const generated = new Map<string, GeneratedFile>();
  for (const file of files as unknown[]) {
    if (!isRecord(file) || typeof file.capability !== "string") {
      problems.push("Each file needs the id of its capability");
      continue;
    }
    const capability = asked.get(file.capability);
    if (capability === undefined) {
      problems.push(
        `${file.capability} is not a capability it was asked to generate`,
      );
      continue;
    }
    if (seen.has(capability.id)) {
      problems.push(`${capability.id} is there twice`);
      continue;
    }
    seen.add(capability.id);
    const parsed = parseFile(file, capability, problems);
    if (parsed !== undefined) {
      generated.set(capability.id, parsed);
    }
  }
  for (const id of asked.keys()) {
    if (!seen.has(id)) {
      problems.push(`${id} is missing`);
    }
  }
  if (problems.length > 0 || typeof separator !== "string") {
    throw new SyncError(
      `The generator ${shown(program)} printed what its contract does not allow`,
      problems,
    );
  }
  return new PrintedGenerator(generated, separator);
}

/**
 * The generator of a config, ready to use. A generator that is a program is
 * run here, once, for `capabilities`: those that need spec tests. With none,
 * it is not run. `directory` is the folder of the config file, which the
 * program runs in.
 *
 * @throws SyncError when the program fails, or does not keep to its contract.
 */
export function generatorOf(
  generator: SpecTestGenerator | CommandGenerator,
  directory: string,
  capabilities: readonly SpecCapability[],
): SpecTestGenerator {
  if (!("command" in generator)) {
    return generator;
  }
  if (capabilities.length === 0) {
    return new PrintedGenerator(new Map(), "\n");
  }
  const program: Program = {
    role: "generator",
    command: generator.command,
    directory,
  };
  const request = { insertMarker: INSERT_MARKER, capabilities };
  return parseOutput(
    runProgram(program, [], JSON.stringify(request)),
    capabilities,
    program,
  );
}
