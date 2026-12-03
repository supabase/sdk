import { readFile, stat } from "node:fs/promises";
import { posix, win32 } from "node:path";
import { generatePython } from "@supabase/postgrest-typegen";
import { parse, TomlError } from "smol-toml";
import type { Host, TypegenLanguage } from "../contract.ts";
import { ToolNotInstalledError, TypegenError } from "../errors.ts";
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
/** A PEP 508 requirement: the name, optional extras, then the version specifier up to its markers or URL. */
const PEP_508 =
  /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*\(?([^;@)]*)/;
/** A clause that bounds the version from below, in PEP 440 or Poetry syntax. */
const LOWER_BOUND = /^\s*(?:===?|~=|>=?|\^|~)?\s*(\d+)/;

type Installed = Readonly<Record<(typeof PROBED)[number], string | undefined>>;

/** The supabase-py major version the types target, and where it was read. */
interface Target {
  readonly major: number;
  readonly source: string;
}

/** The supabase-py dependency a pyproject.toml declares. */
export interface Requirement {
  /** The declaration as written, for messages. */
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

/**
 * The interpreter of the project in `host.cwd`: the active virtual
 * environment, else the nearest `.venv` in `cwd` or a parent, else the
 * interpreter on PATH.
 */
async function findInterpreter(
  host: Host,
  { platform, isFile }: PythonDependencies,
): Promise<string> {
  const windows = platform === "win32";
  const path = pathFor(platform);
  const executable = windows
    ? path.join("Scripts", "python.exe")
    : path.join("bin", "python");
  const virtualEnv = host.env["VIRTUAL_ENV"];
  if (virtualEnv) {
    const candidate = path.join(virtualEnv, executable);
    if (await isFile(candidate)) {
      return candidate;
    }
  }
  for (const directory of ancestors(path, host.cwd)) {
    const candidate = path.join(directory, ".venv", executable);
    if (await isFile(candidate)) {
      return candidate;
    }
  }
  return windows ? "python" : "python3";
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

const poetryConstraint = (value: unknown): string | undefined => {
  const version = typeof value === "string" ? value : table(value)["version"];
  return typeof version === "string" ? version : undefined;
};

/**
 * The `supabase` dependency, else the `postgrest` one, that `pyproject` declares in
 * the PEP 621 dependencies or optional dependencies, a PEP 735 dependency
 * group, or one of Poetry's dependency tables. Throws a `TomlError` when
 * `pyproject` is not valid TOML.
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
          : [{ name, text: text.trim(), specifier: specifier ?? "" }];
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
        const constraint = poetryConstraint(value);
        return {
          name,
          text: constraint === undefined ? name : `${name} = "${constraint}"`,
          specifier: constraint ?? "",
        };
      }),
  ];
  for (const name of SUPABASE_PY) {
    const found = declarations.find(
      (declaration) => normalize(declaration.name) === name,
    );
    if (found !== undefined) {
      return { text: found.text, major: lowestMajor(found.specifier) };
    }
  }
  return undefined;
}

/**
 * The nearest pyproject.toml in `host.cwd` or a parent, with the target its
 * supabase-py dependency declares, or `undefined` when there is no such file.
 */
async function readPyproject(
  host: Host,
  { platform, readFile }: PythonDependencies,
): Promise<
  { readonly path: string; readonly target: Target | undefined } | undefined
> {
  const path = pathFor(platform);
  for (const directory of ancestors(path, host.cwd)) {
    const file = path.join(directory, PYPROJECT);
    const contents = await readFile(file);
    if (contents === undefined) {
      continue;
    }
    try {
      const requirement = declaredRequirement(contents);
      return {
        path: file,
        target:
          requirement?.major === undefined
            ? undefined
            : {
                major: requirement.major,
                source: `\`${requirement.text}\` in ${file}`,
              },
      };
    } catch (error) {
      if (error instanceof TomlError) {
        throw new TypegenError({
          language: LANGUAGE,
          message: `${file} is not valid TOML: ${error.message}`,
          cause: error,
        });
      }
      throw error;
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
 * version is unknown, fail with a hint. A host without `spawn` always gets the
 * bundled v2 generator, which is why the entry is in-process.
 */
export function createPython(
  dependencies: PythonDependencies = {
    platform: process.platform,
    isFile,
    readFile: readText,
  },
): TypegenLanguage {
  return inProcessLanguage(LANGUAGE, [], async (metadata, _options, host) => {
    const { spawn } = host;
    if (spawn === undefined) {
      return generatePython(metadata);
    }
    const interpreter = await findInterpreter(host, dependencies);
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
      version === undefined
        ? pyproject?.target
        : { major: major(version), source: `${name} ${version}` };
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
          ? `no ${PYPROJECT} was found in ${host.cwd} or a parent`
          : `${pyproject.path} requires no version of either`
      }, so the supabase-py version to target is unknown. ${UNKNOWN_HINT}`,
    });
  });
}

export const python = createPython();
