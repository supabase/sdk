import { describe, expect, test } from "bun:test";
import {
  serializeGeneratorMetadata,
  sortGeneratorMetadata,
} from "@supabase/postgrest-typegen";
import {
  csharp,
  MetadataRejectedError,
  ToolFailedError,
  ToolNotInstalledError,
} from "../src/index.ts";
import { commandNotFound, createFakeHost, rejection } from "./helpers.ts";
import { unsortedMetadata } from "./fixtures.ts";

const success = (stdout: string) => ({ exitCode: 0, stdout, stderr: "" });

const toolNotInManifest = {
  exitCode: 1,
  stdout: "",
  stderr:
    "Cannot find a tool in the manifest file that has a command named 'supabase-typegen'.\n",
};

describe("csharp", () => {
  test("runs supabase-typegen in the project with the sorted document on stdin", async () => {
    const controller = new AbortController();
    const host = createFakeHost(() => success("namespace App.Database;\n"), {
      signal: controller.signal,
    });
    const output = await csharp.generate(unsortedMetadata, {}, host);

    expect(output).toBe("namespace App.Database;\n");
    expect(host.requests).toHaveLength(1);
    const request = host.requests[0]!;
    expect(request.command).toBe("dotnet");
    expect(request.args).toEqual(["tool", "run", "supabase-typegen"]);
    expect(request.cwd).toBe(host.cwd);
    expect(request.env).toBe(host.env);
    expect(request.signal).toBe(controller.signal);
    expect(request.stdin).toBe(
      serializeGeneratorMetadata(sortGeneratorMetadata(unsortedMetadata)),
    );
  });

  test("passes --csharp-namespace to the tool after --", async () => {
    const host = createFakeHost(() => success("code"));
    await csharp.generate(
      unsortedMetadata,
      { "csharp-namespace": "App.Data" },
      host,
    );
    expect(host.requests[0]!.args).toEqual([
      "tool",
      "run",
      "supabase-typegen",
      "--",
      "--namespace",
      "App.Data",
    ]);
  });

  test("returns stdout verbatim and ignores the notes on stderr", async () => {
    const host = createFakeHost(() => ({
      exitCode: 0,
      stdout: "code",
      stderr:
        "note: public.events.payload: type public.custom is read as JsonElement.\n",
    }));
    expect(await csharp.generate(unsortedMetadata, {}, host)).toBe("code");
  });

  test("reports a missing dotnet executable with an install hint", async () => {
    const host = createFakeHost(() => {
      throw commandNotFound("dotnet");
    });
    const error = await rejection(csharp.generate(unsortedMetadata, {}, host));
    expect(error).toBeInstanceOf(ToolNotInstalledError);
    const notInstalled = error as ToolNotInstalledError;
    expect(notInstalled.language).toBe("csharp");
    expect(notInstalled.tool).toBe("dotnet");
    expect(notInstalled.installHint).toContain(
      "https://dotnet.microsoft.com/download",
    );
  });

  test("reports a project without the Supabase.Typegen tool with an install hint", async () => {
    const host = createFakeHost(() => toolNotInManifest);
    const error = await rejection(csharp.generate(unsortedMetadata, {}, host));
    expect(error).toBeInstanceOf(ToolNotInstalledError);
    const notInstalled = error as ToolNotInstalledError;
    expect(notInstalled.tool).toBe("the Supabase.Typegen tool");
    expect(notInstalled.installHint).toContain(
      "dotnet tool install Supabase.Typegen",
    );
    expect(notInstalled.message).toContain("/projects/app");
  });

  test("reports a rejected document with the version that was sent", async () => {
    const host = createFakeHost(() => ({
      exitCode: 65,
      stdout: "",
      stderr: "The GeneratorMetadata document is of version 7, not 1.\n",
    }));
    const error = await rejection(csharp.generate(unsortedMetadata, {}, host));
    expect(error).toBeInstanceOf(MetadataRejectedError);
    expect((error as MetadataRejectedError).version).toBe(
      unsortedMetadata.version,
    );
  });

  test("reports any other failure with the exit code and stderr", async () => {
    const host = createFakeHost(() => ({
      exitCode: 64,
      stdout: "",
      stderr:
        "There is no .csproj in /projects/app to read the root namespace from. Pass --namespace <namespace> to name the namespace of the generated types.\n",
    }));
    const error = await rejection(csharp.generate(unsortedMetadata, {}, host));
    expect(error).toBeInstanceOf(ToolFailedError);
    expect(error).not.toBeInstanceOf(MetadataRejectedError);
    expect((error as ToolFailedError).exitCode).toBe(64);
    expect((error as ToolFailedError).message).toContain(
      "There is no .csproj in /projects/app",
    );
  });
});
