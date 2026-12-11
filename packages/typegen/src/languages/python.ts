import { readdir, readFile, stat } from "node:fs/promises";
import { posix, win32 } from "node:path";
import { generatePython } from "@supabase/postgrest-typegen";
import { parse, TomlError } from "smol-toml";
import type { Host, TypegenLanguage } from "../contract.ts";
import { ToolNotInstalledError } from "../errors.ts";
import { externalLanguage, isCommandNotFound } from "./external.ts";
import { inProcessLanguage } from "./in-process.ts";

const LANGUAGE = "python";
const PACKAGE = "supabase_typegen";
const ENVIRONMENT =
  "with its virtual environment active if it lives outside the project";
const INSTALL_HINT = `Run \`uv add --dev ${PACKAGE}\` in the Python project that should receive the types, then generate from that directory, ${ENVIRONMENT}.`;
const UNKNOWN_HINT = `Generate from the Python project that depends on supabase-py, ${ENVIRONMENT}. For supabase-py 3, run \`uv add --dev ${PACKAGE}\` there first.`;
const TYPED_MAJOR = 3;
const SUPABASE_PY = ["supabase", "postgrest"] as const;
const PROBED = [...SUPABASE_PY, PACKAGE] as const;
const PROBE = `import sys; sys.path[:] = [p for p in sys.path if p]; import importlib.metadata as m, json; print(json.dumps({n: next((d.version for d in m.distributions(name=n)), None) for n in ${JSON.stringify(PROBED)}}))`;
const PYPROJECT = "pyproject.toml";
const PROJECT_FILES = new Set([
  PYPROJECT,
  "uv.lock",
  "poetry.lock",
  "Pipfile",
  "setup.cfg",
  "setup.py",
  "requirements",
]);
const REQUIREMENTS = /^requirements.*\.txt$/;
/** A PEP 508 requirement: the name, optional extras, then the version specifier up to its markers or URL. */
const PEP_508 =
  /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*\(?([^;@)]*)/;
/** A clause that bounds the version from below, in PEP 440 or Poetry syntax. */
const LOWER_BOUND = /^\s*(?:===?|~=|>=?|\^|~)?\s*(\d+)/;

type Installed = Readonly<Record<(typeof PROBED)[number], string | undefined>>;

interface Target {
  readonly major: number;
  readonly source: string;
}

interface Pyproject {
  readonly path: string;
  readonly requirement: Requirement;
}

export interface Requirement {
  readonly text: string;
  /** The major version of the lowest release it allows, `undefined` without a lower bound. */
  readonly major: number | undefined;
}

export interface PythonDependencies {
  /** `process.platform`, which decides the virtual environment layout. */
  readonly platform: string;
  readonly isFile: (path: string) => Promise<boolean>;
  /** The contents of a text file, `undefined` when it cannot be read. */
  readonly readFile: (path: string) => Promise<string | undefined>;
  /** The names of the entries in a directory, empty when it cannot be read. */
  readonly listDirectory: (path: string) => Promise<readonly string[]>;
  /** Notices the user should see on stderr. */
  readonly log: (message: string) => void;
}

const isFile = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

const readText = async (path: string): Promise<string | undefined> => {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
};

const listDirectory = async (path: string): Promise<readonly string[]> => {
  try {
    return await readdir(path);
  } catch {
    return [];
  }
};

type Path = typeof posix;

const pathFor = (platform: string): Path =>
  platform === "win32" ? win32 : posix;

function* ancestors(path: Path, start: string): Generator<string> {
  for (
    let directory = path.resolve(start);
    ;
    directory = path.dirname(directory)
  ) {
    yield directory;
    if (path.dirname(directory) === directory) {
      return;
    }
  }
}

interface Interpreter {
  readonly command: string;
  /** `false` for the interpreter on PATH, which says nothing about a project. */
  readonly ofProject: boolean;
}

/**
 * The interpreter of the project in `host.cwd`: the active virtual
 * environment, else the nearest `.venv` in `cwd` or a parent, else the
 * interpreter on PATH.
 */
async function findInterpreter(
  host: Host,
  { platform, isFile }: PythonDependencies,
): Promise<Interpreter> {
  const windows = platform === "win32";
  const path = pathFor(platform);
  const executable = windows
    ? path.join("Scripts", "python.exe")
    : path.join("bin", "python");
  const virtualEnv = host.env["VIRTUAL_ENV"];
  if (virtualEnv) {
    const candidate = path.join(virtualEnv, executable);
    if (await isFile(candidate)) {
      return { command: candidate, ofProject: true };
    }
  }
  for (const directory of ancestors(path, host.cwd)) {
    const candidate = path.join(directory, ".venv", executable);
    if (await isFile(candidate)) {
      return { command: candidate, ofProject: true };
    }
  }
  return { command: windows ? "python" : "python3", ofProject: false };
}

/** Whether `host.cwd` or a parent holds a file that only a Python project has. */
async function inProject(
  host: Host,
  { platform, listDirectory }: PythonDependencies,
): Promise<boolean> {
  for (const directory of ancestors(pathFor(platform), host.cwd)) {
    const names = await listDirectory(directory);
    if (
      names.some((name) => PROJECT_FILES.has(name) || REQUIREMENTS.test(name))
    ) {
      return true;
    }
  }
  return false;
}

const parseInstalled = (stdout: string): Installed | undefined => {
  try {
    const parsed: unknown = JSON.parse(stdout.trim().split("\n").at(-1) ?? "");
    if (typeof parsed !== "object" || parsed === null) {
      return undefined;
    }
    const versions = parsed as Record<string, unknown>;
    return Object.fromEntries(
      PROBED.map((name) => {
        const version = versions[name];
        return [name, typeof version === "string" ? version : undefined];
      }),
    ) as Installed;
  } catch {
    return undefined;
  }
};

async function probe(
  interpreter: string,
  host: Host,
  spawn: NonNullable<Host["spawn"]>,
): Promise<Installed | undefined> {
  try {
    const result = await spawn({
      command: interpreter,
      args: ["-c", PROBE],
      cwd: host.cwd,
      env: host.env,
      stdin: "",
      signal: host.signal,
    });
    return result.exitCode === 0 ? parseInstalled(result.stdout) : undefined;
  } catch (error) {
    if (isCommandNotFound(error)) {
      return undefined;
    }
    throw error;
  }
}

const major = (version: string): number =>
  Number(/^\d+/.exec(version)?.[0] ?? Number.NaN);

/** The major version of the lowest release `specifier` allows. */
export function lowestMajor(specifier: string): number | undefined {
  const majors = specifier.split(",").flatMap((clause) => {
    const bound = LOWER_BOUND.exec(clause)?.[1];
    return bound === undefined ? [] : [Number(bound)];
  });
  return majors.length === 0 ? undefined : Math.max(...majors);
}

const normalize = (name: string): string =>
  name.toLowerCase().replace(/[-_.]+/g, "-");

const table = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

/** Poetry's constraints for one dependency: a string, a table with `version`, or a list of such tables. */
const poetryConstraints = (value: unknown): readonly string[] =>
  (Array.isArray(value) ? value : [value]).flatMap((entry) => {
    const version = typeof entry === "string" ? entry : table(entry)["version"];
    return typeof version === "string" ? [version] : [];
  });

/** The major version all of `majors` agree on, `undefined` when they disagree. */
const agreed = (
  majors: readonly (number | undefined)[],
): number | undefined => {
  const [first, ...rest] = majors;
  return rest.every((major) => major === first) ? first : undefined;
};

/**
 * The `supabase` dependency, else the `postgrest` one, that `pyproject` declares in
 * the PEP 621 dependencies or optional dependencies, a PEP 735 dependency
 * group, or one of Poetry's dependency tables. Markers are not evaluated, so
 * declarations whose majors disagree leave the major `undefined`. Throws a
 * `TomlError` when `pyproject` is not valid TOML.
 */
export function declaredRequirement(
  pyproject: string,
): Requirement | undefined {
  const document = parse(pyproject);
  const project = table(document["project"]);
  const poetry = table(table(document["tool"])["poetry"]);
  const declarations = [
    ...[
      project["dependencies"],
      ...Object.values(table(project["optional-dependencies"])),
      ...Object.values(table(document["dependency-groups"])),
    ]
      .flatMap(strings)
      .flatMap((text) => {
        const [, name, specifier] = PEP_508.exec(text) ?? [];
        return name === undefined
          ? []
          : [{ name, text: text.trim(), major: lowestMajor(specifier ?? "") }];
      }),
    ...[
      poetry["dependencies"],
      poetry["dev-dependencies"],
      ...Object.values(table(poetry["group"])).map(
        (group) => table(group)["dependencies"],
      ),
    ]
      .flatMap((dependencies) => Object.entries(table(dependencies)))
      .map(([name, value]) => {
        const constraints = poetryConstraints(value);
        return {
          name,
          text:
            constraints.length === 0
              ? name
              : `${name} = ${constraints.map((constraint) => `"${constraint}"`).join(", ")}`,
          major: agreed(constraints.map(lowestMajor)),
        };
      }),
  ];
  for (const name of SUPABASE_PY) {
    const matching = declarations.filter(
      (declaration) => normalize(declaration.name) === name,
    );
    const versioned = matching.filter(
      (declaration) => declaration.major !== undefined,
    );
    const candidates = versioned.length > 0 ? versioned : matching.slice(0, 1);
    const [first] = candidates;
    if (first !== undefined) {
      const major = agreed(candidates.map((declaration) => declaration.major));
      return {
        text:
          major === undefined
            ? candidates.map((declaration) => declaration.text).join(", ")
            : first.text,
        major,
      };
    }
  }
  return undefined;
}

const declaredTarget = ({
  path,
  requirement,
}: Pyproject): Target | undefined =>
  requirement.major === undefined
    ? undefined
    : {
        major: requirement.major,
        source: `\`${requirement.text}\` in ${path}`,
      };

const parseRequirement = (pyproject: string): Requirement | undefined => {
  try {
    return declaredRequirement(pyproject);
  } catch (error) {
    if (error instanceof TomlError) {
      return undefined;
    }
    throw error;
  }
};

/**
 * The supabase-py dependency of the nearest pyproject.toml in `host.cwd` or a
 * parent that declares one, skipping files that are not valid TOML.
 */
async function readPyproject(
  host: Host,
  { platform, readFile }: PythonDependencies,
): Promise<Pyproject | undefined> {
  const path = pathFor(platform);
  for (const directory of ancestors(path, host.cwd)) {
    const file = path.join(directory, PYPROJECT);
    const contents = await readFile(file);
    const requirement =
      contents === undefined ? undefined : parseRequirement(contents);
    if (requirement !== undefined) {
      return { path: file, requirement };
    }
  }
  return undefined;
}

/**
 * Python routes on the supabase-py major version of the project in
 * `host.cwd`, read with one `importlib.metadata` probe of the project's
 * interpreter, else from the dependency the nearest pyproject.toml declares.
 * supabase-py 2 gets the bundled v2 generator. With `supabase_typegen`
 * installed it runs `python -m supabase_typegen`, which generates the v3
 * typed API. supabase-py 3 without it, and a project whose supabase-py
 * version is unknown, fail with a hint. Outside a Python project the bundled
 * v2 generator runs with a notice. A host without `spawn` always gets the
 * bundled v2 generator, which is why the entry is in-process.
 */
export function createPython(
  dependencies: PythonDependencies = {
    platform: process.platform,
    isFile,
    readFile: readText,
    listDirectory,
    log: (message) => process.stderr.write(`${message}\n`),
  },
): TypegenLanguage {
  return inProcessLanguage(LANGUAGE, [], async (metadata, _options, host) => {
    const { spawn } = host;
    if (spawn === undefined) {
      return generatePython(metadata);
    }
    const { command: interpreter, ofProject } = await findInterpreter(
      host,
      dependencies,
    );
    const installed = await probe(interpreter, host, spawn);
    const name = SUPABASE_PY.find(
      (candidate) => installed?.[candidate] !== undefined,
    );
    const version = name === undefined ? undefined : installed?.[name];
    const pyproject =
      version === undefined
        ? await readPyproject(host, dependencies)
        : undefined;
    const target =
      version !== undefined
        ? { major: major(version), source: `${name} ${version}` }
        : pyproject && declaredTarget(pyproject);
    if (target !== undefined && target.major < TYPED_MAJOR) {
      return generatePython(metadata);
    }
    if (installed?.[PACKAGE] !== undefined) {
      return externalLanguage(LANGUAGE, [], {
        command: interpreter,
        args: () => ["-m", PACKAGE],
        installHint: INSTALL_HINT,
        classify: (result) =>
          result.exitCode === 65 ? { kind: "metadata-rejected" } : undefined,
      }).generate(metadata, {}, host);
    }
    if (target !== undefined) {
      throw new ToolNotInstalledError({
        language: LANGUAGE,
        tool: `the ${PACKAGE} package`,
        installHint: INSTALL_HINT,
        message: `${target.source} needs types from ${PACKAGE}, but ${
          installed === undefined
            ? `no Python interpreter that can list its packages was found for ${host.cwd}`
            : `it is not installed for \`${interpreter}\``
        }. ${INSTALL_HINT}`,
      });
    }
    if (!ofProject && !(await inProject(host, dependencies))) {
      dependencies.log(
        `No Python project was found in ${host.cwd} or a parent, so the types target supabase-py 2. For supabase-py 3, run \`uv add --dev ${PACKAGE}\` in the project and generate from there.`,
      );
      return generatePython(metadata);
    }
    throw new ToolNotInstalledError({
      language: LANGUAGE,
      tool: "supabase-py",
      installHint: UNKNOWN_HINT,
      message: `${
        installed === undefined
          ? `No Python interpreter that can list its packages was found for ${host.cwd}`
          : `Neither supabase nor postgrest is installed for \`${interpreter}\``
      }, and ${
        pyproject === undefined
          ? `no ${PYPROJECT} in ${host.cwd} or a parent declares either`
          : `\`${pyproject.requirement.text}\` in ${pyproject.path} does not decide between supabase-py 2 and 3`
      }, so the supabase-py version to target is unknown. ${UNKNOWN_HINT}`,
    });
  });
}

export const python = createPython();
