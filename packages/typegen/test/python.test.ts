import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  generatePython,
  serializeGeneratorMetadata,
  sortGeneratorMetadata,
} from "@supabase/postgrest-typegen";
import type { SpawnRequest, SpawnResult } from "../src/index.ts";
import {
  MetadataRejectedError,
  ToolFailedError,
  ToolNotInstalledError,
} from "../src/index.ts";
import {
  createPython,
  type PythonDependencies,
} from "../src/languages/python.ts";
import {
  commandNotFound,
  createFakeHost,
  rejection,
  temporaryFolder,
} from "./helpers.ts";
import { unsortedMetadata } from "./fixtures.ts";

const sorted = sortGeneratorMetadata(unsortedMetadata);
const bundled = generatePython(sorted);

const result = (exitCode: number, stdout = "", stderr = ""): SpawnResult => ({
  exitCode,
  stdout,
  stderr,
});

/** Answers the probe with `packages` and the generator run with `run`. */
const project =
  (
    packages: Readonly<Record<string, string | undefined>>,
    run: (request: SpawnRequest) => SpawnResult = () =>
      result(0, "class Tickets: ...\n"),
  ) =>
  (request: SpawnRequest): SpawnResult =>
    request.args[0] === "-c"
      ? result(
          0,
          JSON.stringify({
            supabase: null,
            postgrest: null,
            supabase_typegen: null,
            ...packages,
          }),
        )
      : run(request);

function setup(
  respond: (request: SpawnRequest) => SpawnResult | Promise<SpawnResult>,
  overrides: Partial<PythonDependencies> & {
    readonly cwd?: string;
    readonly env?: Record<string, string>;
  } = {},
) {
  const messages: string[] = [];
  const python = createPython({
    platform: overrides.platform ?? "linux",
    log: (message) => messages.push(message),
  });
  const host = createFakeHost(respond, {
    cwd: overrides.cwd ?? temporaryFolder("python-project-"),
    ...(overrides.env ? { env: overrides.env } : {}),
  });
  return {
    host,
    messages,
    generate: () => python.generate(unsortedMetadata, {}, host),
  };
}

describe("python", () => {
  test("is in-process with no options", () => {
    const python = createPython();
    expect(python.name).toBe("python");
    expect(python.inProcess).toBe(true);
    expect(python.options).toEqual([]);
  });

  test("uses the bundled generator on a host without spawn", async () => {
    const messages: string[] = [];
    const { spawn: _spawn, ...host } = createFakeHost();
    const output = await createPython({
      platform: "linux",
      log: (message) => messages.push(message),
    }).generate(unsortedMetadata, {}, host);
    expect(output).toBe(bundled);
    expect(messages).toEqual([]);
  });

  test("runs supabase_typegen with the sorted document on stdin when it is installed", async () => {
    const { host, messages, generate } = setup(
      project({ supabase: "3.0.0a1", supabase_typegen: "3.0.0a1" }),
    );
    expect(await generate()).toBe("class Tickets: ...\n");
    expect(host.requests).toHaveLength(2);
    const [probe, run] = host.requests;
    expect(probe!.command).toBe("python3");
    expect(probe!.args[0]).toBe("-c");
    expect(probe!.cwd).toBe(host.cwd);
    expect(probe!.stdin).toBe("");
    expect(run!.command).toBe("python3");
    expect(run!.args).toEqual(["-m", "supabase_typegen"]);
    expect(run!.cwd).toBe(host.cwd);
    expect(run!.env).toBe(host.env);
    expect(run!.stdin).toBe(serializeGeneratorMetadata(sorted));
    expect(messages).toEqual([]);
  });

  test("reports a document supabase_typegen rejects", async () => {
    const { generate } = setup(
      project({ supabase_typegen: "3.0.0a1" }, () =>
        result(65, "", "Unsupported GeneratorMetadata version 9"),
      ),
    );
    const error = await rejection(generate());
    expect(error).toBeInstanceOf(MetadataRejectedError);
    expect((error as MetadataRejectedError).stderr).toBe(
      "Unsupported GeneratorMetadata version 9",
    );
  });

  test("reports any other failure of supabase_typegen", async () => {
    const { generate } = setup(
      project({ supabase_typegen: "3.0.0a1" }, () =>
        result(64, "", "Expected a GeneratorMetadata document"),
      ),
    );
    const error = await rejection(generate());
    expect(error).toBeInstanceOf(ToolFailedError);
    expect(error).not.toBeInstanceOf(MetadataRejectedError);
    expect((error as ToolFailedError).command).toEqual([
      "python3",
      "-m",
      "supabase_typegen",
    ]);
    expect((error as ToolFailedError).exitCode).toBe(64);
  });

  for (const packages of [
    { supabase: "3.0.0a1", postgrest: "3.0.0a1" },
    { postgrest: "3.1.0" },
  ]) {
    test(`asks for supabase_typegen with ${JSON.stringify(packages)}`, async () => {
      const { host, generate } = setup(project(packages));
      const error = await rejection(generate());
      expect(error).toBeInstanceOf(ToolNotInstalledError);
      const notInstalled = error as ToolNotInstalledError;
      expect(notInstalled.language).toBe("python");
      expect(notInstalled.tool).toBe("the supabase_typegen package");
      expect(notInstalled.installHint).toContain(
        "`uv add --dev supabase_typegen`",
      );
      expect(notInstalled.message).toContain(
        "which is not installed for `python3`",
      );
      expect(host.requests).toHaveLength(1);
    });
  }

  for (const packages of [
    { supabase: "2.34.0", postgrest: "2.34.0" },
    { postgrest: "2.20.0" },
  ]) {
    test(`uses the bundled generator with ${JSON.stringify(packages)}`, async () => {
      const { host, messages, generate } = setup(project(packages));
      expect(await generate()).toBe(bundled);
      expect(host.requests).toHaveLength(1);
      expect(messages).toEqual([]);
    });
  }

  test("falls back to the bundled generator with a notice when no supabase-py is installed", async () => {
    const { messages, generate } = setup(project({}));
    expect(await generate()).toBe(bundled);
    expect(messages).toEqual([
      "Neither supabase nor postgrest is installed for `python3`, so the types target supabase-py v2. For v3 types, generate from the Python project with supabase_typegen installed (`uv add --dev supabase_typegen`).",
    ]);
  });

  test("falls back to the bundled generator with a notice when no interpreter is on PATH", async () => {
    const { host, messages, generate } = setup(() => {
      throw commandNotFound("python3");
    });
    expect(await generate()).toBe(bundled);
    expect(messages).toEqual([
      `No Python interpreter that can list its packages was found for ${host.cwd}, so the types target supabase-py v2. For v3 types, generate from the Python project with supabase_typegen installed (\`uv add --dev supabase_typegen\`).`,
    ]);
  });

  test("falls back to the bundled generator with a notice when the probe fails", async () => {
    const { messages, generate } = setup(() =>
      result(
        1,
        "",
        "ModuleNotFoundError: No module named 'importlib.metadata'",
      ),
    );
    expect(await generate()).toBe(bundled);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toStartWith("No Python interpreter");
  });

  test("passes an abort through", async () => {
    const aborted = Object.assign(new Error("aborted"), { name: "AbortError" });
    const { generate } = setup(() => {
      throw aborted;
    });
    expect(await rejection(generate())).toBe(aborted);
  });

  test("prefers the active virtual environment", async () => {
    const virtualEnv = temporaryFolder("python-venv-");
    mkdirSync(join(virtualEnv, "bin"));
    writeFileSync(join(virtualEnv, "bin", "python"), "");
    const cwd = temporaryFolder("python-project-");
    mkdirSync(join(cwd, ".venv", "bin"), { recursive: true });
    writeFileSync(join(cwd, ".venv", "bin", "python"), "");
    const { host, generate } = setup(project({ supabase: "2.34.0" }), {
      cwd,
      env: { VIRTUAL_ENV: virtualEnv },
    });
    await generate();
    expect(host.requests[0]!.command).toBe(join(virtualEnv, "bin", "python"));
  });

  test("uses the nearest .venv in cwd or a parent", async () => {
    const root = temporaryFolder("python-monorepo-");
    mkdirSync(join(root, ".venv", "bin"), { recursive: true });
    writeFileSync(join(root, ".venv", "bin", "python"), "");
    const cwd = join(root, "services", "api");
    mkdirSync(cwd, { recursive: true });
    const { host, generate } = setup(project({ supabase: "2.34.0" }), {
      cwd,
      env: { VIRTUAL_ENV: join(root, "missing") },
    });
    await generate();
    expect(host.requests[0]!.command).toBe(
      join(root, ".venv", "bin", "python"),
    );
  });

  test("uses python on PATH on Windows", async () => {
    const { host, generate } = setup(project({ supabase: "2.34.0" }), {
      platform: "win32",
    });
    await generate();
    expect(host.requests[0]!.command).toBe("python");
  });
});
