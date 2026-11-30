import { stat } from "node:fs/promises";
import { posix, win32 } from "node:path";
import { generatePython } from "@supabase/postgrest-typegen";
import type { Host, TypegenLanguage } from "../contract.ts";
import { ToolNotInstalledError } from "../errors.ts";
import { externalLanguage, isCommandNotFound } from "./external.ts";
import { inProcessLanguage } from "./in-process.ts";

const LANGUAGE = "python";
const PACKAGE = "supabase_typegen";
const INSTALL_HINT = `Run \`uv add --dev ${PACKAGE}\` in the Python project that should receive the types, then generate from that directory.`;
const TYPED_MAJOR = 3;
const PROBED = ["supabase", "postgrest", PACKAGE] as const;
const PROBE = `import sys; sys.path[:] = [p for p in sys.path if p]; import importlib.metadata as m, json; print(json.dumps({n: next((d.version for d in m.distributions(name=n)), None) for n in ${JSON.stringify(PROBED)}}))`;

type Installed = Readonly<Record<(typeof PROBED)[number], string | undefined>>;

export interface PythonDependencies {
  /** `process.platform`, which decides the virtual environment layout. */
  readonly platform: string;
  /** Notices the user should see when the bundled v2 generator is a fallback. */
  readonly log: (message: string) => void;
  readonly isFile: (path: string) => Promise<boolean>;
}

const isFile = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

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
  const path = windows ? win32 : posix;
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
  for (
    let directory = path.resolve(host.cwd);
    ;
    directory = path.dirname(directory)
  ) {
    const candidate = path.join(directory, ".venv", executable);
    if (await isFile(candidate)) {
      return candidate;
    }
    if (path.dirname(directory) === directory) {
      return windows ? "python" : "python3";
    }
  }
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

/**
 * Python routes on the supabase-py major version of the project in
 * `host.cwd`, read with one `importlib.metadata` probe of the project's
 * interpreter. With `supabase_typegen` installed and no supabase-py 2 it runs
 * `python -m supabase_typegen`, which generates the v3 typed API. A project
 * on supabase-py 3 without it fails with an install hint. Everything else,
 * including a host without `spawn`, gets the bundled v2 generator, with a
 * notice when no supabase-py was found. The entry is in-process because it
 * always works without `spawn`.
 */
export function createPython(
  dependencies: PythonDependencies = {
    platform: process.platform,
    log: (message) => process.stderr.write(`${message}\n`),
    isFile,
  },
): TypegenLanguage {
  return inProcessLanguage(LANGUAGE, [], async (metadata, _options, host) => {
    const { spawn } = host;
    if (spawn === undefined) {
      return generatePython(metadata);
    }
    const interpreter = await findInterpreter(host, dependencies);
    const installed = await probe(interpreter, host, spawn);
    const name = (["supabase", "postgrest"] as const).find(
      (candidate) => installed?.[candidate] !== undefined,
    );
    const version = name === undefined ? undefined : installed?.[name];
    const typed = version === undefined || major(version) >= TYPED_MAJOR;
    if (typed && installed?.[PACKAGE] !== undefined) {
      return externalLanguage(LANGUAGE, [], {
        command: interpreter,
        args: () => ["-m", PACKAGE],
        installHint: INSTALL_HINT,
        classify: (result) =>
          result.exitCode === 65 ? { kind: "metadata-rejected" } : undefined,
      }).generate(metadata, {}, host);
    }
    if (version === undefined) {
      dependencies.log(
        `${
          installed === undefined
            ? `No Python interpreter that can list its packages was found for ${host.cwd}`
            : `Neither supabase nor postgrest is installed for \`${interpreter}\``
        }, so the types target supabase-py v2. For v3 types, generate from the Python project with ${PACKAGE} installed (\`uv add --dev ${PACKAGE}\`), with its virtual environment active if it lives outside the project.`,
      );
    } else if (typed) {
      throw new ToolNotInstalledError({
        language: LANGUAGE,
        tool: `the ${PACKAGE} package`,
        installHint: INSTALL_HINT,
        message: `${name} ${version} needs types from ${PACKAGE}, which is not installed for \`${interpreter}\`. ${INSTALL_HINT}`,
      });
    }
    return generatePython(metadata);
  });
}

export const python = createPython();
