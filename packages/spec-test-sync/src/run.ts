import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  normalizeCompliance,
  type RawCompliance,
} from "@supabase/capability-matrix-validator/src/compliance";
import { parse } from "yaml";
import { check, type CheckResult } from "./check";
import type { Config } from "./config";
import { SyncError } from "./errors";
import { loadSpecs, type SpecCheckout } from "./spec";
import { sync, type SyncedFile, type SyncInput } from "./sync";

/** The capability statuses of the SDK, by capability id. */
function loadStatuses(path: string): Record<string, string> {
  let raw: unknown;
  try {
    raw = parse(readFileSync(path, "utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SyncError(`Cannot read the compliance file ${path}: ${reason}`);
  }
  if (typeof raw !== "object" || raw === null) {
    throw new SyncError(`The compliance file ${path} is not a YAML map`);
  }
  const statuses: Record<string, string> = {};
  for (const [id, entry] of Object.entries(
    normalizeCompliance(raw as RawCompliance),
  )) {
    statuses[id] = entry.status;
  }
  return statuses;
}

/** Reads everything `sync` and `check` work on. Nothing is written here. */
function readInput(
  config: Config,
  directory: string,
  checkout: SpecCheckout,
): SyncInput {
  const output: Record<string, string> = {};
  for (const [area, folder] of Object.entries(config.output)) {
    output[area] = resolve(directory, folder);
  }
  const specs = loadSpecs(checkout);
  return {
    capabilities: specs.capabilities,
    statuses: loadStatuses(resolve(directory, config.compliance)),
    output,
    generator: config.generator,
    reader: config.reader,
    read: (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined),
    commit: checkout.commit,
    changedSince: specs.changedSince,
    retired: specs.retired,
  };
}

/**
 * Syncs the spec tests of an SDK with the specs of `checkout`, and writes the
 * test files that changed. Everything that touches the file system happens
 * here; `sync` itself is pure, and so are the SDK's generator and reader.
 * `directory` is what the paths in the config are relative to: the folder of
 * the config file.
 */
export function runSync(
  config: Config,
  directory: string,
  checkout: SpecCheckout,
): SyncedFile[] {
  const files = sync(readInput(config, directory, checkout));
  for (const file of files) {
    if (file.change !== "unchanged") {
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(file.path, file.content);
    }
  }
  return files;
}

/**
 * Compares the spec tests of an SDK with the specs of `checkout`. It reads
 * what `runSync` reads and writes nothing.
 */
export function runCheck(
  config: Config,
  directory: string,
  checkout: SpecCheckout,
): CheckResult {
  return check(readInput(config, directory, checkout));
}
