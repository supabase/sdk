import { describe, expect, test } from "bun:test";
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
import { createPython } from "../src/languages/python.ts";
import { commandNotFound, createFakeHost, rejection } from "./helpers.ts";
import { unsortedMetadata } from "./fixtures.ts";

const sorted = sortGeneratorMetadata(unsortedMetadata);
const bundled = generatePython(sorted);

const result = (exitCode: number, stdout = "", stderr = ""): SpawnResult => ({
  exitCode,
  stdout,
  stderr,
});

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
  overrides: {
    readonly platform?: string;
    readonly files?: readonly string[];
    readonly cwd?: string;
    readonly env?: Record<string, string>;
  } = {},
) {
  const messages: string[] = [];
  const files = new Set(overrides.files);
  const python = createPython({
    platform: overrides.platform ?? "linux",
    log: (message) => messages.push(message),
    isFile: async (path) => files.has(path),
  });
  const host = createFakeHost(respond, {
    ...(overrides.cwd ? { cwd: overrides.cwd } : {}),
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
      isFile: async () => true,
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

  test("runs supabase_typegen when it is installed without supabase-py", async () => {
    const { host, generate } = setup(project({ supabase_typegen: "3.0.0a1" }));
    expect(await generate()).toBe("class Tickets: ...\n");
    expect(host.requests).toHaveLength(2);
  });

  test("keeps the bundled generator for supabase-py 2 even with supabase_typegen installed", async () => {
    const { host, generate } = setup(
      project({ supabase: "2.34.0", supabase_typegen: "3.0.0a1" }),
    );
    expect(await generate()).toBe(bundled);
    expect(host.requests).toHaveLength(1);
  });

  test("reads the versions from the last line the probe prints", async () => {
    const { generate } = setup(() =>
      result(
        0,
        'sitecustomize loaded\n{"supabase": "3.0.0a1", "postgrest": null, "supabase_typegen": null}\n',
      ),
    );
    expect(await rejection(generate())).toBeInstanceOf(ToolNotInstalledError);
  });

  test("keeps the project folder off sys.path in the probe", async () => {
    const { host, generate } = setup(project({ supabase: "2.34.0" }));
    await generate();
    expect(host.requests[0]!.args[1]).toStartWith(
      "import sys; sys.path[:] = [p for p in sys.path if p];",
    );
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
      "Neither supabase nor postgrest is installed for `python3`, so the types target supabase-py v2. For v3 types, generate from the Python project with supabase_typegen installed (`uv add --dev supabase_typegen`), with its virtual environment active if it lives outside the project.",
    ]);
  });

  test("falls back to the bundled generator with a notice when no interpreter is on PATH", async () => {
    const { host, messages, generate } = setup(() => {
      throw commandNotFound("python3");
    });
    expect(await generate()).toBe(bundled);
    expect(messages).toEqual([
      `No Python interpreter that can list its packages was found for ${host.cwd}, so the types target supabase-py v2. For v3 types, generate from the Python project with supabase_typegen installed (\`uv add --dev supabase_typegen\`), with its virtual environment active if it lives outside the project.`,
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
    const { host, generate } = setup(project({ supabase: "2.34.0" }), {
      files: ["/envs/app/bin/python", "/projects/app/.venv/bin/python"],
      env: { VIRTUAL_ENV: "/envs/app" },
    });
    await generate();
    expect(host.requests[0]!.command).toBe("/envs/app/bin/python");
  });

  test("uses the nearest .venv in cwd or a parent", async () => {
    const { host, generate } = setup(project({ supabase: "2.34.0" }), {
      files: ["/projects/.venv/bin/python", "/.venv/bin/python"],
      cwd: "/projects/app/services/api",
      env: { VIRTUAL_ENV: "/envs/missing" },
    });
    await generate();
    expect(host.requests[0]!.command).toBe("/projects/.venv/bin/python");
  });

  test("uses the Windows virtual environment layout", async () => {
    const { host, generate } = setup(project({ supabase: "2.34.0" }), {
      platform: "win32",
      files: ["C:\\projects\\app\\.venv\\Scripts\\python.exe"],
      cwd: "C:\\projects\\app",
    });
    await generate();
    expect(host.requests[0]!.command).toBe(
      "C:\\projects\\app\\.venv\\Scripts\\python.exe",
    );
  });

  test("uses python on PATH on Windows", async () => {
    const { host, generate } = setup(project({ supabase: "2.34.0" }), {
      platform: "win32",
      cwd: "C:\\projects\\app",
    });
    await generate();
    expect(host.requests[0]!.command).toBe("python");
  });
});
