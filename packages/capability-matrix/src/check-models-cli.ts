import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  findUnmatchedDiagrams,
  findUnmatchedModels,
  judge,
  MODEL_CHECKS,
  MODEL_DIAGRAMS,
  type ModelDiagram,
  quintRunArgs,
  quintTraceArgs,
} from "./model-checks.js";
import {
  diagramFromTraces,
  findDiagramBlocks,
  parseItfTrace,
  replaceDiagramBody,
} from "./model-diagrams.js";

const write = process.argv.includes("--write");
const root = resolve(import.meta.dir, "..");
const modelsDir = join(root, "models");
const specsDir = join(root, "specs");
// models/ has its own install, so the capability-matrix install (which SDK
// compliance workflows also run) does not pull in Quint.
const quint = join(modelsDir, "node_modules", ".bin", "quint");

function listFiles(dir: string, extension: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((f) => f.split("\\").join("/"))
    .filter(
      (f) => f.endsWith(extension) && !f.split("/").includes("node_modules"),
    );
}

function runQuint(args: string[]): { status: number; output: string } {
  const result = spawnSync(quint, args, { encoding: "utf8" });
  if (result.error) {
    console.error(
      `Failed to run quint: ${result.error.message}. Run \`bun install\` in models/ first.`,
    );
    process.exit(1);
  }
  return {
    status: result.status ?? 1,
    output: `${result.stdout}${result.stderr}`,
  };
}

const models = listFiles(modelsDir, ".qnt");
const { unchecked, missing } = findUnmatchedModels(models, MODEL_CHECKS);
const errors: string[] = [
  ...unchecked.map((f) => `${f}: no check in src/model-checks.ts`),
  ...missing.map((f) => `${f}: listed in src/model-checks.ts, but not found`),
];

for (const check of MODEL_CHECKS) {
  if (missing.includes(check.file)) continue;
  const { status, output } = runQuint(
    quintRunArgs(check, join(modelsDir, check.file)),
  );
  const error = judge(check, status, output);
  const label = `${check.file} ${check.main} ${check.invariant} (${check.expect})`;
  if (error) {
    errors.push(error);
    console.error(`FAIL ${label}\n${output}`);
  } else {
    console.log(`ok   ${label}`);
  }
}

function generateDiagram(model: string, main: string): string {
  const outDir = mkdtempSync(join(tmpdir(), "quint-itf-"));
  try {
    const { status, output } = runQuint(
      quintTraceArgs(main, join(root, model), outDir),
    );
    if (status !== 0) throw new Error(`quint run failed:\n${output}`);
    const traces = readdirSync(outDir)
      .filter((f) => f.endsWith(".itf.json"))
      .map((f) =>
        parseItfTrace(JSON.parse(readFileSync(join(outDir, f), "utf8"))),
      );
    return diagramFromTraces(traces);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

const foundDiagrams: ModelDiagram[] = [];
for (const spec of listFiles(specsDir, ".md")) {
  const path = join(specsDir, spec);
  const original = readFileSync(path, "utf8");
  let updated = original;
  // Replace from the last block back, so earlier offsets stay valid.
  for (const block of findDiagramBlocks(original).reverse()) {
    foundDiagrams.push({ spec, model: block.model, main: block.main });
    const label = `specs/${spec} diagram from ${block.model} ${block.main}`;
    let body: string;
    try {
      body = generateDiagram(block.model, block.main);
    } catch (error) {
      errors.push(`${label}: ${(error as Error).message}`);
      continue;
    }
    if (body === block.body) {
      console.log(`ok   ${label}`);
    } else if (write) {
      updated = replaceDiagramBody(updated, block, body);
      console.log(`wrote ${label}`);
    } else {
      errors.push(
        `${label}: out of date, run \`bun run check-models --write\``,
      );
      console.error(
        `FAIL ${label}\n--- in the spec\n${block.body}+++ generated\n${body}`,
      );
    }
  }
  if (updated !== original) writeFileSync(path, updated);
}

const diagrams = findUnmatchedDiagrams(foundDiagrams, MODEL_DIAGRAMS);
for (const d of diagrams.unlisted) {
  errors.push(
    `specs/${d.spec}: diagram from ${d.model} ${d.main} is not listed in MODEL_DIAGRAMS in src/model-checks.ts`,
  );
}
for (const d of diagrams.missing) {
  errors.push(
    `specs/${d.spec}: no diagram block from ${d.model} ${d.main}; check its BEGIN and END quint-diagram markers, or remove it from MODEL_DIAGRAMS`,
  );
}

if (errors.length > 0) {
  console.error(`\n${errors.length} model check(s) failed:`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
