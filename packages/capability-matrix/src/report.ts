import { CORE_LANGUAGES, LANGUAGES } from "./types.js";
import type {
  ComplianceMap,
  Language,
  LoadedArea,
  ParityReport,
} from "./types.js";

export type { ParityReport };

const mean = (xs: number[]): number =>
  xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;

export function computeParity(
  loaded: LoadedArea[],
  compliance: Partial<Record<Language, ComplianceMap>>,
): ParityReport {
  const featurePasses: number[] = [];
  const perAreaPasses: Record<string, number[]> = {};
  const langImplemented = Object.fromEntries(
    LANGUAGES.map((l) => [l, 0]),
  ) as Record<Language, number>;
  const langApplicable = Object.fromEntries(
    LANGUAGES.map((l) => [l, 0]),
  ) as Record<Language, number>;
  let doneCells = 0;
  let doneCellsWithSymbols = 0;

  for (const { area } of loaded) {
    perAreaPasses[area.area] ??= [];
    for (const feature of area.features ?? []) {
      // Strict cross-SDK pass check (core languages only). A feature that no
      // core SDK applies to is left out, as the per-SDK score does for one SDK.
      const applicableCore = CORE_LANGUAGES.filter(
        (lang) =>
          (compliance[lang]?.[feature.id]?.status ?? "not_implemented") !==
          "not_applicable",
      );
      if (applicableCore.length > 0) {
        const passes = applicableCore.every(
          (lang) => compliance[lang]?.[feature.id]?.status === "implemented",
        );
        featurePasses.push(passes ? 1 : 0);
        perAreaPasses[area.area].push(passes ? 1 : 0);
      }

      // Per-language completion score (all 7 langs). Only exactly `implemented`
      // counts — partial claims aren't credited as done.
      for (const lang of LANGUAGES) {
        const status =
          compliance[lang]?.[feature.id]?.status ?? "not_implemented";
        if (status === "not_applicable") continue;
        langApplicable[lang]++;
        if (status === "implemented") langImplemented[lang]++;
      }

      // Coverage scope (core languages only). Same rule — only exactly
      // `implemented` counts as done.
      for (const lang of CORE_LANGUAGES) {
        const entry = compliance[lang]?.[feature.id];
        const status = entry?.status ?? "not_implemented";
        if (status !== "implemented") continue;
        doneCells++;
        if (entry?.symbols && entry.symbols.length > 0) doneCellsWithSymbols++;
      }
    }
  }

  const perArea: Record<string, number> = {};
  for (const [name, xs] of Object.entries(perAreaPasses))
    perArea[name] = mean(xs);

  const perLanguage = Object.fromEntries(
    LANGUAGES.map((l) => [
      l,
      langApplicable[l] === 0 ? 0 : langImplemented[l] / langApplicable[l],
    ]),
  ) as Record<Language, number>;

  return {
    overall: mean(featurePasses),
    perArea,
    perLanguage,
    coverageScope: doneCells === 0 ? 0 : doneCellsWithSymbols / doneCells,
  };
}
