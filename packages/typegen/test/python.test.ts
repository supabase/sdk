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
import {
  createPython,
  declaredRequirement,
  lowestMajor,
} from "../src/languages/python.ts";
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
    readonly texts?: Readonly<Record<string, string>>;
    readonly directories?: Readonly<Record<string, readonly string[]>>;
    readonly cwd?: string;
    readonly env?: Record<string, string>;
  } = {},
) {
  const files = new Set(overrides.files);
  const texts = new Map(Object.entries(overrides.texts ?? {}));
  const directories = new Map(Object.entries(overrides.directories ?? {}));
  const logs: string[] = [];
  const python = createPython({
    platform: overrides.platform ?? "linux",
    isFile: async (path) => files.has(path),
    readFile: async (path) => texts.get(path),
    listDirectory: async (path) => directories.get(path) ?? [],
    log: (message) => logs.push(message),
  });
  const host = createFakeHost(respond, {
    ...(overrides.cwd ? { cwd: overrides.cwd } : {}),
    ...(overrides.env ? { env: overrides.env } : {}),
  });
  return {
    host,
    logs,
    generate: () => python.generate(unsortedMetadata, {}, host),
  };
}

const pyproject = (...dependencies: readonly string[]): string =>
  `[project]\nname = "app"\ndependencies = ${JSON.stringify(dependencies)}\n`;

describe("python", () => {
  test("is in-process with no options", () => {
    const python = createPython();
    expect(python.name).toBe("python");
    expect(python.inProcess).toBe(true);
    expect(python.options).toEqual([]);
  });

  test("uses the bundled generator on a host without spawn", async () => {
    const { spawn: _spawn, ...host } = createFakeHost();
    const output = await createPython({
      platform: "linux",
      isFile: async () => true,
      readFile: async () => pyproject("supabase>=3.0.0"),
      listDirectory: async () => [],
      log: () => {},
    }).generate(unsortedMetadata, {}, host);
    expect(output).toBe(bundled);
  });

  test("runs supabase_typegen with the sorted document on stdin when it is installed", async () => {
    const { host, generate } = setup(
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
        "but it is not installed for `python3`",
      );
      expect(host.requests).toHaveLength(1);
    });
  }

  for (const packages of [
    { supabase: "2.34.0", postgrest: "2.34.0" },
    { postgrest: "2.20.0" },
  ]) {
    test(`uses the bundled generator with ${JSON.stringify(packages)}`, async () => {
      const { host, generate } = setup(project(packages));
      expect(await generate()).toBe(bundled);
      expect(host.requests).toHaveLength(1);
    });
  }

  test("lets installed supabase decide over pyproject.toml", async () => {
    const { generate } = setup(project({ supabase: "2.34.0" }), {
      texts: { "/projects/app/pyproject.toml": pyproject("supabase>=3.0.0") },
    });
    expect(await generate()).toBe(bundled);
  });

  test("uses the bundled generator when pyproject.toml declares supabase-py 2", async () => {
    const { generate } = setup(project({}), {
      texts: { "/projects/app/pyproject.toml": pyproject("supabase>=2.15.1") },
    });
    expect(await generate()).toBe(bundled);
  });

  test("uses the bundled generator from pyproject.toml without an interpreter", async () => {
    const { generate } = setup(
      () => {
        throw commandNotFound("python3");
      },
      {
        texts: { "/projects/app/pyproject.toml": pyproject("supabase~=2.10") },
      },
    );
    expect(await generate()).toBe(bundled);
  });

  test("asks for supabase_typegen when pyproject.toml declares supabase-py 3", async () => {
    const { generate } = setup(project({}), {
      texts: { "/projects/app/pyproject.toml": pyproject("supabase>=3.0.0") },
    });
    const error = await rejection(generate());
    expect(error).toBeInstanceOf(ToolNotInstalledError);
    const notInstalled = error as ToolNotInstalledError;
    expect(notInstalled.tool).toBe("the supabase_typegen package");
    expect(notInstalled.message).toStartWith(
      "`supabase>=3.0.0` in /projects/app/pyproject.toml needs types from supabase_typegen, but it is not installed for `python3`.",
    );
  });

  test("asks for supabase_typegen from pyproject.toml without an interpreter", async () => {
    const { host, generate } = setup(
      () => {
        throw commandNotFound("python3");
      },
      {
        texts: { "/projects/app/pyproject.toml": pyproject("supabase>=3.0.0") },
      },
    );
    const error = await rejection(generate());
    expect(error).toBeInstanceOf(ToolNotInstalledError);
    expect((error as ToolNotInstalledError).message).toStartWith(
      `\`supabase>=3.0.0\` in /projects/app/pyproject.toml needs types from supabase_typegen, but no Python interpreter that can list its packages was found for ${host.cwd}.`,
    );
  });

  test("runs supabase_typegen when pyproject.toml declares supabase-py 3 and only it is installed", async () => {
    const { host, generate } = setup(project({ supabase_typegen: "3.0.0a1" }), {
      texts: { "/projects/app/pyproject.toml": pyproject("supabase>=3.0.0") },
    });
    expect(await generate()).toBe("class Tickets: ...\n");
    expect(host.requests).toHaveLength(2);
  });

  test("reads the nearest pyproject.toml in cwd or a parent", async () => {
    const { generate } = setup(project({}), {
      cwd: "/projects/app/services/api",
      texts: {
        "/projects/app/pyproject.toml": pyproject("supabase>=2.0.0"),
        "/projects/pyproject.toml": pyproject("supabase>=3.0.0"),
      },
    });
    expect(await generate()).toBe(bundled);
  });

  test("reads pyproject.toml with the Windows path layout", async () => {
    const { generate } = setup(project({}), {
      platform: "win32",
      cwd: "C:\\projects\\app",
      texts: {
        "C:\\projects\\app\\pyproject.toml": pyproject("supabase>=2.0.0"),
      },
    });
    expect(await generate()).toBe(bundled);
  });

  test("walks past a pyproject.toml that declares neither", async () => {
    const { generate } = setup(project({}), {
      cwd: "/projects/app/scripts",
      texts: {
        "/projects/app/scripts/pyproject.toml":
          "[tool.ruff]\nline-length = 88\n",
        "/projects/app/pyproject.toml": pyproject("supabase>=2.0.0"),
      },
    });
    expect(await generate()).toBe(bundled);
  });

  test("skips a pyproject.toml that is not valid TOML", async () => {
    const { generate } = setup(project({}), {
      cwd: "/projects/app/scripts",
      texts: {
        "/projects/app/scripts/pyproject.toml": "[project\n",
        "/projects/app/pyproject.toml": pyproject("supabase>=2.0.0"),
      },
    });
    expect(await generate()).toBe(bundled);
  });

  test("runs supabase_typegen next to a pyproject.toml that is not valid TOML", async () => {
    const { generate } = setup(project({ supabase_typegen: "3.0.0a1" }), {
      texts: { "/projects/app/pyproject.toml": "[project\n" },
    });
    expect(await generate()).toBe("class Tickets: ...\n");
  });

  test("fails when neither the environment nor pyproject.toml has supabase-py", async () => {
    const { generate } = setup(project({}), {
      texts: { "/projects/app/pyproject.toml": pyproject("httpx>=0.28") },
      directories: { "/projects/app": ["pyproject.toml"] },
    });
    const error = await rejection(generate());
    expect(error).toBeInstanceOf(ToolNotInstalledError);
    const notInstalled = error as ToolNotInstalledError;
    expect(notInstalled.tool).toBe("supabase-py");
    expect(notInstalled.message).toBe(
      "Neither supabase nor postgrest is installed for `python3`, and no pyproject.toml in /projects/app or a parent declares either, so the supabase-py version to target is unknown. Generate from the Python project that depends on supabase-py, with its virtual environment active if it lives outside the project. For supabase-py 3, run `uv add --dev supabase_typegen` there first.",
    );
  });

  test("fails when pyproject.toml declares supabase without a version", async () => {
    const { generate } = setup(project({}), {
      texts: { "/projects/app/pyproject.toml": pyproject("supabase") },
      directories: { "/projects/app": ["pyproject.toml"] },
    });
    const error = await rejection(generate());
    expect(error).toBeInstanceOf(ToolNotInstalledError);
    const notInstalled = error as ToolNotInstalledError;
    expect(notInstalled.tool).toBe("supabase-py");
    expect(notInstalled.message).toStartWith(
      "Neither supabase nor postgrest is installed for `python3`, and `supabase` in /projects/app/pyproject.toml does not decide between supabase-py 2 and 3, so",
    );
  });

  test("uses the bundled generator with a notice outside a Python project", async () => {
    const { host, logs, generate } = setup(project({}));
    expect(await generate()).toBe(bundled);
    expect(logs).toEqual([
      `No Python project was found in ${host.cwd} or a parent, so the types target supabase-py 2. For supabase-py 3, run \`uv add --dev supabase_typegen\` in the project and generate from there.`,
    ]);
  });

  test("uses the bundled generator outside a Python project without an interpreter", async () => {
    const { logs, generate } = setup(() => {
      throw commandNotFound("python3");
    });
    expect(await generate()).toBe(bundled);
    expect(logs).toHaveLength(1);
  });

  test("uses the bundled generator outside a Python project when the probe fails", async () => {
    const { logs, generate } = setup(() =>
      result(
        1,
        "",
        "ModuleNotFoundError: No module named 'importlib.metadata'",
      ),
    );
    expect(await generate()).toBe(bundled);
    expect(logs).toHaveLength(1);
  });

  test("logs nothing when the version is known", async () => {
    const { logs, generate } = setup(project({ supabase: "2.34.0" }));
    expect(await generate()).toBe(bundled);
    expect(logs).toEqual([]);
  });

  for (const file of [
    "pyproject.toml",
    "requirements.txt",
    "requirements-dev.txt",
    "uv.lock",
    "poetry.lock",
    "Pipfile",
    "setup.cfg",
    "setup.py",
    "requirements",
  ]) {
    test(`fails in a Python project with ${file} and an unknown version`, async () => {
      const { logs, generate } = setup(project({}), {
        cwd: "/projects/app/scripts",
        directories: { "/projects/app": ["README.md", file] },
      });
      const error = await rejection(generate());
      expect(error).toBeInstanceOf(ToolNotInstalledError);
      expect((error as ToolNotInstalledError).tool).toBe("supabase-py");
      expect(logs).toEqual([]);
    });
  }

  test("fails in a Python project without an interpreter", async () => {
    const { host, generate } = setup(
      () => {
        throw commandNotFound("python3");
      },
      { directories: { "/projects/app": ["requirements.txt"] } },
    );
    const error = await rejection(generate());
    expect(error).toBeInstanceOf(ToolNotInstalledError);
    expect((error as ToolNotInstalledError).message).toStartWith(
      `No Python interpreter that can list its packages was found for ${host.cwd}, and no pyproject.toml in ${host.cwd} or a parent declares either, so the supabase-py version to target is unknown.`,
    );
  });

  test("fails in a .venv without supabase-py", async () => {
    const { generate } = setup(project({}), {
      files: ["/projects/.venv/bin/python"],
    });
    const error = await rejection(generate());
    expect(error).toBeInstanceOf(ToolNotInstalledError);
    expect((error as ToolNotInstalledError).message).toStartWith(
      "Neither supabase nor postgrest is installed for `/projects/.venv/bin/python`",
    );
  });

  test("fails in an active virtual environment without supabase-py", async () => {
    const { generate } = setup(project({}), {
      files: ["/envs/app/bin/python"],
      env: { VIRTUAL_ENV: "/envs/app" },
    });
    expect(await rejection(generate())).toBeInstanceOf(ToolNotInstalledError);
  });

  test("finds a Python project with the Windows path layout", async () => {
    const { generate } = setup(project({}), {
      platform: "win32",
      cwd: "C:\\projects\\app",
      directories: { "C:\\projects\\app": ["uv.lock"] },
    });
    expect(await rejection(generate())).toBeInstanceOf(ToolNotInstalledError);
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

describe("lowestMajor", () => {
  for (const [specifier, major] of [
    [">=3.0.0a1", 3],
    ["==3.*", 3],
    ["~=2.10", 2],
    [">= 3.1, < 4", 3],
    [">=2.0,<4", 2],
    [">=2,>=3.1", 3],
    ["^3.0", 3],
    ["~2.15", 2],
    ["3.0.0", 3],
    ["===3.0.0", 3],
    ["<3", undefined],
    ["!=2.0", undefined],
    ["*", undefined],
    ["", undefined],
  ] as const) {
    test(`reads ${major} from ${JSON.stringify(specifier)}`, () => {
      expect(lowestMajor(specifier)).toBe(major);
    });
  }
});

describe("declaredRequirement", () => {
  test("reads the PEP 621 dependencies", () => {
    expect(declaredRequirement(pyproject("httpx", "supabase>=3.0.0"))).toEqual({
      text: "supabase>=3.0.0",
      major: 3,
    });
  });

  for (const [requirement, major] of [
    ["supabase[async] >= 3.0 ; python_version >= '3.9'", 3],
    ["Supabase>=3.0.0", 3],
    ["supabase (>=2.15)", 2],
    ["supabase @ git+https://github.com/supabase/supabase-py", undefined],
  ] as const) {
    test(`reads ${JSON.stringify(requirement)}`, () => {
      expect(declaredRequirement(pyproject(requirement))?.major).toBe(major);
    });
  }

  test("ignores packages whose name only starts with supabase", () => {
    expect(
      declaredRequirement(pyproject("supabase-auth>=3.0")),
    ).toBeUndefined();
  });

  test("prefers supabase over postgrest", () => {
    expect(
      declaredRequirement(pyproject("postgrest>=2.0", "supabase>=3.0")),
    ).toEqual({ text: "supabase>=3.0", major: 3 });
  });

  test("falls back to postgrest", () => {
    expect(declaredRequirement(pyproject("postgrest>=3.1"))).toEqual({
      text: "postgrest>=3.1",
      major: 3,
    });
  });

  test("reads optional dependencies and dependency groups", () => {
    expect(
      declaredRequirement(
        '[project.optional-dependencies]\ndb = ["supabase>=3.0"]\n',
      )?.major,
    ).toBe(3);
    expect(
      declaredRequirement('[dependency-groups]\napp = ["supabase>=2.0"]\n')
        ?.major,
    ).toBe(2);
  });

  test("reads Poetry's dependency tables", () => {
    expect(
      declaredRequirement('[tool.poetry.dependencies]\nsupabase = "^3.0"\n'),
    ).toEqual({ text: 'supabase = "^3.0"', major: 3 });
    expect(
      declaredRequirement(
        '[tool.poetry.dependencies]\nsupabase = { version = "^2.15", extras = ["async"] }\n',
      ),
    ).toEqual({ text: 'supabase = "^2.15"', major: 2 });
    expect(
      declaredRequirement(
        '[tool.poetry.group.app.dependencies]\npostgrest = ">=3.1"\n',
      )?.major,
    ).toBe(3);
  });

  test("reads Poetry's multiple constraints when they agree on a major", () => {
    expect(
      declaredRequirement(
        '[tool.poetry.dependencies]\nsupabase = [{ version = "^3.0", python = "<3.12" }, { version = "^3.1", python = ">=3.12" }]\n',
      ),
    ).toEqual({ text: 'supabase = "^3.0", "^3.1"', major: 3 });
    expect(
      declaredRequirement(
        '[tool.poetry.dependencies]\nsupabase = [{ version = "^2.15", python = "<3.9" }, { version = "^3.0", python = ">=3.9" }]\n',
      )?.major,
    ).toBeUndefined();
  });

  test("leaves the major unknown when declarations disagree", () => {
    expect(
      declaredRequirement(
        pyproject(
          "supabase>=3; python_version >= '3.12'",
          "supabase>=2,<3; python_version < '3.12'",
        ),
      ),
    ).toEqual({
      text: "supabase>=3; python_version >= '3.12', supabase>=2,<3; python_version < '3.12'",
      major: undefined,
    });
  });

  test("reads the major when every versioned declaration agrees", () => {
    expect(
      declaredRequirement(
        '[project]\ndependencies = ["supabase>=3.0"]\n[dependency-groups]\ntest = ["supabase>=3.1"]\n',
      ),
    ).toEqual({ text: "supabase>=3.0", major: 3 });
  });

  test("prefers a declaration with a version", () => {
    expect(
      declaredRequirement(
        '[project]\ndependencies = ["supabase"]\n[dependency-groups]\napp = ["supabase>=3.0"]\n',
      ),
    ).toEqual({ text: "supabase>=3.0", major: 3 });
  });

  test("reads a Poetry dependency without a version as unpinned", () => {
    expect(
      declaredRequirement(
        '[tool.poetry.dependencies]\nsupabase = { git = "https://github.com/supabase/supabase-py" }\n',
      ),
    ).toEqual({ text: "supabase", major: undefined });
  });

  test("finds nothing in a project without supabase-py", () => {
    expect(declaredRequirement(pyproject("httpx"))).toBeUndefined();
    expect(declaredRequirement("")).toBeUndefined();
  });
});
