import type { StringOptionSpec } from "../contract.ts";
import { externalLanguage } from "./external.ts";

const PACKAGE = "Supabase.Typegen";
const COMMAND = "supabase-typegen";
const CSHARP_NAMESPACE = "csharp-namespace";

const namespaceOption = {
  name: CSHARP_NAMESPACE,
  audience: "user",
  kind: "string",
  help: "Namespace of the generated C# types. Default: `<RootNamespace>.Database` of the one .csproj in the current directory.",
} satisfies StringOptionSpec;

/**
 * C# runs `dotnet tool run supabase-typegen` in the user's project, so the
 * version of the generator is the one the project's tool manifest pins, which
 * matches the project's Supabase.Postgrest. The tool reads the document from
 * stdin, writes the code to stdout and its notes to stderr. Without
 * `--csharp-namespace`, it reads the namespace from the project in `cwd`.
 */
export const csharp = externalLanguage("csharp", [namespaceOption], {
  command: "dotnet",
  args: (_metadata, options) => {
    const namespace = options[CSHARP_NAMESPACE];
    return [
      "tool",
      "run",
      COMMAND,
      ...(typeof namespace === "string"
        ? ["--", "--namespace", namespace]
        : []),
    ];
  },
  installHint:
    "Install the .NET SDK 8 or newer (https://dotnet.microsoft.com/download) and make sure `dotnet` is on PATH.",
  classify: (result) => {
    if (
      result.stderr.includes(
        `Cannot find a tool in the manifest file that has a command named '${COMMAND}'`,
      )
    ) {
      return {
        kind: "not-installed",
        tool: `the ${PACKAGE} tool`,
        installHint: `Run \`dotnet new tool-manifest\` (once) and \`dotnet tool install ${PACKAGE}\` in the .NET project that should receive the types, then generate from that directory.`,
      };
    }
    if (result.exitCode === 65) {
      return { kind: "metadata-rejected" };
    }
    return undefined;
  },
});
