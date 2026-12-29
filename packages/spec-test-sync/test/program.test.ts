import { describe, expect, test } from "bun:test";
import { SyncError } from "../src/index";
import { type Program, runProgram, type Spawn } from "../src/program";

const generator: Program = {
  role: "generator",
  command: ["dart", "run", "bin/generate.dart"],
  directory: "/sdk/tools",
};

/** What a write to a program that has exited fails with. */
const brokenPipe = Object.assign(new Error("spawnSync dart EPIPE"), {
  code: "EPIPE",
});

/** A stand-in for `spawnSync` that ends as `result` says. */
const endsWith =
  (result: Partial<ReturnType<Spawn>>): Spawn =>
  () => ({ status: 0, signal: null, stdout: "", stderr: "", ...result });

const messageOf = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof SyncError) {
      return error.message;
    }
    throw error;
  }
  return "";
};

describe("runProgram", () => {
  test("runs the program in its folder, with its arguments and its input", () => {
    const calls: Parameters<Spawn>[] = [];
    const spawn: Spawn = (...call) => {
      calls.push(call);
      return { status: 0, signal: null, stdout: "{}\n", stderr: "" };
    };

    const output = runProgram(generator, ["--all"], "request", spawn);

    expect(output).toBe("{}\n");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.slice(0, 2)).toEqual([
      "dart",
      ["run", "bin/generate.dart", "--all"],
    ]);
    expect(calls[0]?.[2]).toMatchObject({
      cwd: "/sdk/tools",
      encoding: "utf8",
      input: "request",
    });
  });

  test("returns what a real program printed", () => {
    const echo: Program = {
      role: "reader",
      command: [process.execPath, "-e", "console.log(process.argv.at(-1))"],
      directory: import.meta.dir,
    };
    expect(runProgram(echo, ["a.test"])).toBe("a.test\n");
  });

  test("fails with the last lines of the program's standard error", () => {
    const spawn = endsWith({ status: 3, stderr: "a.dart:1: oops\n\n  here\n" });
    expect(messageOf(() => runProgram(generator, [], "request", spawn))).toBe(
      "The generator `dart run bin/generate.dart` failed with exit code 3\n  - a.dart:1: oops\n  -   here",
    );
  });

  test("fails with the exit code of a program that exits before it read its input", () => {
    const spawn = endsWith({
      status: 254,
      error: brokenPipe,
      stderr: "bin/generate.dart:7: Error: no such method\n",
    });
    expect(messageOf(() => runProgram(generator, [], "request", spawn))).toBe(
      "The generator `dart run bin/generate.dart` failed with exit code 254\n  - bin/generate.dart:7: Error: no such method",
    );
  });

  test("takes the output of a program that exits with 0 before it read its input", () => {
    const spawn = endsWith({ error: brokenPipe, stdout: '{"files":[]}\n' });
    expect(runProgram(generator, [], "request", spawn)).toBe('{"files":[]}\n');
  });

  test("fails when the program was stopped", () => {
    const spawn = endsWith({ status: null, signal: "SIGKILL" });
    expect(messageOf(() => runProgram(generator, [], "request", spawn))).toBe(
      "The generator `dart run bin/generate.dart` was stopped by SIGKILL",
    );
  });

  test("fails when the program cannot be started", () => {
    const spawn = endsWith({
      status: null,
      error: Object.assign(new Error("spawnSync dart ENOENT"), {
        code: "ENOENT",
      }),
    });
    expect(messageOf(() => runProgram(generator, [], "request", spawn))).toBe(
      "Cannot run the generator `dart run bin/generate.dart`: spawnSync dart ENOENT",
    );
  });
});
