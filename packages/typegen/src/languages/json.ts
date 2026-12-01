import { serializeGeneratorMetadata } from "@supabase/postgrest-typegen";
import type { TypegenLanguage } from "../contract.ts";
import { inProcessLanguage } from "./in-process.ts";

/**
 * The sorted `GeneratorMetadata` document itself, the same one out-of-process
 * generators read on stdin, so generators outside this registry can consume
 * it through a pipe. Experimental: its shape follows
 * `GENERATOR_METADATA_VERSION` and may change in any release.
 */
export const json: TypegenLanguage = {
  ...inProcessLanguage("json", [], serializeGeneratorMetadata),
  experimental: true,
};
