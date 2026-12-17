import { describe, expect, test } from "bun:test";
import { findLanguage, languages } from "../src/index.ts";

describe("languages", () => {
  test("lists the three bundled generators, swift, dart and csharp, then json", () => {
    expect(languages.map((language) => language.name)).toEqual([
      "typescript",
      "go",
      "python",
      "swift",
      "dart",
      "csharp",
      "json",
    ]);
  });

  test("option help keeps angle brackets inside code spans", () => {
    const help = languages.flatMap((language) =>
      language.options.map((option) => option.help.replaceAll(/`[^`]*`/g, "")),
    );
    expect(help.filter((text) => /[<>]/.test(text))).toEqual([]);
  });

  test("names are unique", () => {
    const names = languages.map((language) => language.name);
    expect(new Set(names).size).toBe(names.length);
  });

  test("marks the bundled generators and json in-process and swift, dart and csharp out-of-process", () => {
    expect(
      Object.fromEntries(
        languages.map((language) => [language.name, language.inProcess]),
      ),
    ).toEqual({
      typescript: true,
      go: true,
      python: true,
      swift: false,
      dart: false,
      csharp: false,
      json: true,
    });
  });

  test("marks only json as experimental", () => {
    expect(
      languages
        .filter((language) => language.experimental === true)
        .map((language) => language.name),
    ).toEqual(["json"]);
  });

  test("keeps the flag name supabase gen types already exposes", () => {
    const userOptions = (name: string) =>
      findLanguage(name)?.options.filter(
        (option) => option.audience === "user",
      );
    expect(userOptions("typescript")).toEqual([]);
    expect(userOptions("swift")).toEqual([
      {
        name: "swift-access-control",
        audience: "user",
        kind: "choice",
        choices: ["internal", "public"],
        default: "internal",
        help: "Access control for Swift generated types.",
      },
      {
        name: "swift-typegen-source",
        audience: "user",
        kind: "string",
        help: "Which supabase-typegen to run: a supabase-swift version (3.0.0-alpha.1), whose verified prebuilt binary is downloaded, or a branch (main), a full commit SHA, or a local checkout (./supabase-swift), built from source. Default: the supabase-swift pin in the nearest Package.resolved, else the latest 3.x release.",
      },
    ]);
    expect(findLanguage("go")?.options).toEqual([]);
    expect(findLanguage("python")?.options).toEqual([]);
    expect(findLanguage("dart")?.options).toEqual([]);
    expect(userOptions("csharp")).toEqual([
      {
        name: "csharp-namespace",
        audience: "user",
        kind: "string",
        help: "Namespace of the generated C# types. Default: `<RootNamespace>.Database` of the one .csproj in the current directory.",
      },
    ]);
    expect(findLanguage("json")?.options).toEqual([]);
  });

  test("typescript carries the consumers' settings as consumer options", () => {
    expect(
      findLanguage("typescript")
        ?.options.filter((option) => option.audience === "consumer")
        .map((option) => [option.name, option.kind, option.default]),
    ).toEqual([
      ["detect-one-to-one-relationships", "boolean", true],
      ["postgrest-version", "string", undefined],
      ["default-schema", "string", "public"],
    ]);
  });

  test("findLanguage returns undefined for an unknown name", () => {
    expect(findLanguage("cobol")).toBeUndefined();
  });
});
