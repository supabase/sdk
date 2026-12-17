import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { loadAreas } from "./load.js";
import { collectFeatureIds } from "./compliance.js";
import { syncCompliance } from "./sync-compliance.js";

function packageRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..");
}

function parseArguments(argv: string[]): {
  compliancePath: string;
  newIdsOutput: string;
  removedIdsOutput: string;
} {
  let compliancePath: string | undefined;
  let newIdsOutput = "new_ids.txt";
  let removedIdsOutput = "removed_ids.txt";
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === "--new-ids-output") {
      newIdsOutput = argv[++index];
    } else if (argument === "--removed-ids-output") {
      removedIdsOutput = argv[++index];
    } else if (!argument.startsWith("--") && compliancePath === undefined) {
      compliancePath = argument;
    }
  }
  if (!compliancePath) {
    console.error(
      "Usage: sync-compliance-cli.ts <path-to-sdk-compliance.yaml> [--new-ids-output <path>] [--removed-ids-output <path>]",
    );
    process.exit(1);
  }
  return { compliancePath, newIdsOutput, removedIdsOutput };
}

function lines(ids: string[]): string {
  return ids.length ? ids.join("\n") + "\n" : "";
}

function main(): void {
  const { compliancePath, newIdsOutput, removedIdsOutput } = parseArguments(
    process.argv.slice(2),
  );

  const { areas, findings } = loadAreas(join(packageRoot(), "capabilities"));
  if (findings.some((finding) => finding.level === "error")) {
    console.error(
      "Failed to load canonical capability spec — check this repo's capabilities/*.yaml",
    );
    process.exit(1);
  }

  const path = resolve(compliancePath);
  let result;
  try {
    result = syncCompliance(
      readFileSync(path, "utf8"),
      collectFeatureIds(areas),
    );
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
  const { text, added, orphans, removed } = result;

  writeFileSync(resolve(newIdsOutput), lines(added));
  writeFileSync(resolve(removedIdsOutput), lines(removed));
  if (added.length === 0 && removed.length === 0) {
    console.log("Already in sync with the canonical spec.");
    return;
  }

  writeFileSync(path, text);
  console.log(
    `Added ${added.length} capability IDs (${orphans.length} without an existing group), removed ${removed.length}.`,
  );
}

main();
