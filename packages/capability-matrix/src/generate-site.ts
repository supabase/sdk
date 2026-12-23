import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadAreas } from "./load.js";
import { computeParity } from "./report.js";
import { LANGUAGE_LABELS, LANGUAGES } from "./types.js";
import type {
  ComplianceFile,
  ComplianceMap,
  Feature,
  Language,
  LoadedArea,
  ParityReport,
} from "./types.js";

// ── Constants ────────────────────────────────────────────────────────────────

const SPEC_GITHUB_BASE =
  "https://github.com/supabase/sdk/blob/main/packages/capability-matrix/specs";

function buildSpecSet(root: string): Set<string> {
  const specsDir = join(root, "specs");
  const ids = new Set<string>();
  try {
    for (const areaEntry of readdirSync(specsDir, { withFileTypes: true })) {
      if (!areaEntry.isDirectory()) continue;
      const areaDir = join(specsDir, areaEntry.name);
      for (const nsEntry of readdirSync(areaDir, { withFileTypes: true })) {
        if (!nsEntry.isDirectory()) continue;
        for (const file of readdirSync(join(areaDir, nsEntry.name))) {
          if (file.endsWith(".md"))
            ids.add(`${areaEntry.name}.${nsEntry.name}.${file.slice(0, -3)}`);
        }
      }
    }
  } catch {
    /* specs dir absent */
  }
  return ids;
}

// Reset, base, menu and header styles shared by every page.
const BASE_CSS = `
    /* ── Reset & base ──────────────────────────────────────── */
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html { scroll-behavior: smooth; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 14px;
      line-height: 1.5;
      color: #171717;
      background: #f8fafc;
    }
    a { color: inherit; text-decoration: none; }

    /* ── Menu bar ──────────────────────────────────────────── */
    .site-menu {
      display: flex;
      gap: 0.25rem;
      padding: 0 2rem;
      background: #111;
      border-bottom: 1px solid #2d2d2d;
    }
    .site-menu a {
      font-size: 0.8rem;
      font-weight: 600;
      color: #a3a3a3;
      padding: 0.6rem 0.75rem;
      border-bottom: 2px solid transparent;
    }
    .site-menu a:hover { color: #fff; }
    .site-menu a[aria-current="page"] { color: #fff; border-bottom-color: #3ECF8E; }

    /* ── Header ────────────────────────────────────────────── */
    .site-header {
      background: #1a1a1a;
      color: #ededed;
      padding: 2rem 2rem 1.5rem;
      border-bottom: 1px solid #2d2d2d;
    }
    .header-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 1rem;
      margin-bottom: 1.5rem;
    }
    .title-row { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
    .site-title {
      font-size: 1.35rem;
      font-weight: 700;
      color: #fff;
      letter-spacing: -0.02em;
    }
    .site-title span { color: #3ECF8E; }
    .header-button {
      font-size: 0.75rem;
      font-weight: 600;
      color: #ededed;
      border: 1px solid #3d3d3d;
      border-radius: 6px;
      padding: 0.2rem 0.6rem;
    }
    .header-button:hover { color: #3ECF8E; border-color: #3ECF8E; }
    .build-info {
      font-size: 0.75rem;
      color: #888;
      margin-top: 0.25rem;
    }
    .build-info a { color: #3ECF8E; text-decoration: none; }
    .build-info a:hover { text-decoration: underline; }`;

// ── Helpers ──────────────────────────────────────────────────────────────────

const MENU_ITEMS = [
  { page: "matrix", href: "index.html", label: "Capability matrix" },
  { page: "pulls", href: "pulls.html", label: "Pull requests" },
] as const;

type MenuPage = (typeof MENU_ITEMS)[number]["page"];

function siteMenu(current?: MenuPage): string {
  const links = MENU_ITEMS.map(
    (item) =>
      `<a href="${item.href}"${item.page === current ? ' aria-current="page"' : ""}>${item.label}</a>`,
  ).join("");
  return `<nav class="site-menu" aria-label="Site">${links}</nav>`;
}

function pct(n: number) {
  return `${Math.round(n * 100)}%`;
}

function clamp01(n: number) {
  return Math.max(0, Math.min(1, n));
}

function parityClass(n: number): string {
  if (n >= 0.8) return "parity-high";
  if (n >= 0.4) return "parity-mid";
  return "parity-low";
}

function esc(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ── Cell rendering ───────────────────────────────────────────────────────────

function statusCell(
  feature: Feature,
  lang: Language,
  compliance: Partial<Record<Language, ComplianceMap>>,
): string {
  const entry = compliance[lang]?.[feature.id];
  const status = entry?.status ?? "not_implemented";
  switch (status) {
    case "implemented":
      return `<td class="cell-yes" title="${esc(LANGUAGE_LABELS[lang])}: implemented">✅</td>`;
    case "partially_implemented":
      return `<td class="cell-partial" title="${esc(LANGUAGE_LABELS[lang])}: partially implemented${entry?.note ? " — " + esc(entry.note) : ""}">🔶</td>`;
    case "not_implemented":
      return `<td class="cell-no" title="${esc(LANGUAGE_LABELS[lang])}: not implemented">⬜</td>`;
    case "not_applicable":
      return `<td class="cell-na" title="${esc(LANGUAGE_LABELS[lang])}: not applicable${entry?.note ? " — " + esc(entry.note) : ""}">➖</td>`;
  }
}

// ── Area table ───────────────────────────────────────────────────────────────

function renderArea(
  loaded: LoadedArea,
  compliance: Partial<Record<Language, ComplianceMap>>,
  parity: ParityReport,
  specs: Set<string>,
): string {
  const { area } = loaded;

  // Group features preserving insertion order
  const groups = new Map<string, Feature[]>();
  for (const f of area.features) {
    const g = f.group ?? "general";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(f);
  }

  let rows = "";
  for (const [group, features] of groups) {
    rows += `<tr class="group-row"><td colspan="${LANGUAGES.length + 1}">${esc(group)}</td></tr>\n`;
    for (const f of features) {
      const nameHtml = specs.has(f.id)
        ? `<a class="feature-spec-link" href="${esc(`${SPEC_GITHUB_BASE}/${f.id.replaceAll(".", "/")}.md`)}" target="_blank" rel="noopener noreferrer">${esc(f.name)}</a>`
        : esc(f.name);
      rows += `      <tr data-id="${esc(f.id)}">
        <td class="feature-name">
          <div class="feature-name-text">${nameHtml}</div>
          <div class="feature-desc">${esc(f.description)}</div>
        </td>
        ${LANGUAGES.map((l) => statusCell(f, l, compliance)).join("")}
      </tr>\n`;
    }
  }

  return `
  <section class="area-section" id="area-${esc(area.area)}">
    <div class="area-header">
      <h2>${esc(area.title)}</h2>
      <p class="area-desc">${esc(area.description)}</p>
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th class="th-feature">Feature</th>
            ${LANGUAGES.map((l) => `<th class="th-sdk">${esc(LANGUAGE_LABELS[l])}</th>`).join("")}
          </tr>
        </thead>
        <tbody>
${rows}        </tbody>
      </table>
    </div>
  </section>`;
}

// ── Full page ────────────────────────────────────────────────────────────────

export function renderHtml(
  areas: LoadedArea[],
  compliance: Partial<Record<Language, ComplianceMap>>,
  parity: ParityReport,
  specs: Set<string>,
  buildDate: string,
): string {
  const navLinks = areas
    .map(
      (a) =>
        `<a href="#area-${esc(a.area.area)}" class="nav-link">${esc(a.area.title)}</a>`,
    )
    .join("");

  const sdkCards = LANGUAGES.map((l) => {
    const score = clamp01(parity.perLanguage[l]);
    return `
      <div class="sdk-card">
        <div class="sdk-label">${esc(LANGUAGE_LABELS[l])}</div>
        <div class="sdk-score ${parityClass(score)}">${pct(score)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct(score)}"></div></div>
      </div>`;
  }).join("");

  const areaCards = areas
    .map((a) => {
      const score = clamp01(parity.perArea[a.area.area] ?? 0);
      return `
      <div class="area-card">
        <a href="#area-${esc(a.area.area)}" class="area-card-link">
          <span class="area-card-title">${esc(a.area.title)}</span>
          <span class="area-card-score ${parityClass(score)}">${pct(score)}</span>
        </a>
        <div class="bar-track"><div class="bar-fill" style="width:${pct(score)}"></div></div>
      </div>`;
    })
    .join("");

  const areaSections = areas
    .map((a) => renderArea(a, compliance, parity, specs))
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Supabase SDK Capability Matrix</title>
  <style>
${BASE_CSS}
    .metrics-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
      margin-bottom: 1.5rem;
    }
    .metric-card {
      background: #2d2d2d;
      padding: 0.65rem 1rem;
      border-radius: 8px;
      min-width: 220px;
      max-width: 320px;
    }
    .metric-card .metric-top { display: flex; align-items: baseline; gap: 0.5rem; }
    .metric-card .label { color: #888; font-size: 0.85rem; }
    .metric-card .value { font-weight: 700; color: #3ECF8E; font-size: 1.1rem; }
    .metric-card .metric-desc { font-size: 0.72rem; color: #999; margin-top: 0.25rem; line-height: 1.4; }

    /* ── SDK score cards ───────────────────────────────────── */
    .sdk-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    .sdk-card {
      background: #242424;
      border: 1px solid #333;
      border-radius: 8px;
      padding: 0.6rem 0.9rem;
      min-width: 110px;
    }
    .sdk-label { font-size: 0.7rem; color: #888; text-transform: uppercase; letter-spacing: 0.05em; }
    .sdk-score { font-size: 1.1rem; font-weight: 700; margin: 0.1rem 0 0.4rem; }

    /* ── Parity bar ────────────────────────────────────────── */
    .bar-track { height: 4px; background: #333; border-radius: 2px; overflow: hidden; }
    .bar-fill { height: 100%; background: #3ECF8E; border-radius: 2px; }

    /* ── Area overview cards ───────────────────────────────── */
    .area-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
      padding: 1.25rem 2rem;
      background: #fff;
      border-bottom: 1px solid #e5e7eb;
    }
    .area-card {
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      padding: 0.6rem 0.9rem;
      min-width: 130px;
      background: #fafafa;
    }
    .area-card-link {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 0.5rem;
      margin-bottom: 0.4rem;
    }
    .area-card-title { font-size: 0.8rem; font-weight: 600; color: #444; }
    .area-card-score { font-weight: 700; font-size: 0.9rem; }
    .area-card .bar-track { background: #e5e7eb; }

    /* ── Nav ───────────────────────────────────────────────── */
    .site-nav {
      position: sticky;
      top: 0;
      z-index: 10;
      background: #fff;
      border-bottom: 1px solid #e5e7eb;
      padding: 0 2rem;
      display: flex;
      gap: 0;
      overflow-x: auto;
      scrollbar-width: none;
    }
    .site-nav::-webkit-scrollbar { display: none; }
    .nav-link {
      display: inline-block;
      padding: 0.65rem 1rem;
      font-size: 0.8rem;
      font-weight: 500;
      color: #666;
      border-bottom: 2px solid transparent;
      white-space: nowrap;
      transition: color 0.15s, border-color 0.15s;
    }
    .nav-link:hover { color: #171717; border-bottom-color: #3ECF8E; }
    .nav-search {
      margin-left: auto;
      align-self: center;
      flex-shrink: 0;
      width: 220px;
      padding: 0.3rem 0.6rem;
      font: inherit;
      font-size: 0.8rem;
      color: #171717;
      background: #f8fafc;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
    }
    .nav-search:focus { outline: none; border-color: #3ECF8E; }
    .search-empty { color: #666; font-size: 0.9rem; }
    [hidden] { display: none !important; }

    /* ── Main content ──────────────────────────────────────── */
    .site-main { padding: 2rem; }

    /* ── Area section ──────────────────────────────────────── */
    .area-section {
      margin-bottom: 3rem;
      /* keep the section title visible below the sticky nav when linked */
      scroll-margin-top: 52px;
    }
    .area-header { margin-bottom: 1rem; }
    .area-header h2 {
      font-size: 1.1rem;
      font-weight: 700;
      color: #171717;
      letter-spacing: -0.01em;
    }
    .area-desc { font-size: 0.8rem; color: #666; margin-top: 0.2rem; }

    /* ── Table ─────────────────────────────────────────────── */
    .table-wrap {
      overflow-x: auto;
      border: 1px solid #e5e7eb;
      border-radius: 10px;
      background: #fff;
    }
    table {
      border-collapse: collapse;
      width: 100%;
      min-width: 820px;
    }
    /* NOTE: thead sticky is intentionally omitted — position:sticky does not
       work reliably inside overflow-x:auto containers in all browsers. The
       sticky site-nav above is sufficient for orientation while scrolling. */
    thead tr { background: #f8fafc; }
    th {
      padding: 0.55rem 0.75rem;
      text-align: left;
      font-size: 0.72rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #666;
      border-bottom: 1px solid #e5e7eb;
      white-space: nowrap;
    }
    .th-feature { min-width: 200px; }
    .th-sdk { width: 80px; text-align: center; }

    tbody tr:hover { background: #f8fafc; }

    td {
      padding: 0.45rem 0.75rem;
      border-bottom: 1px solid #f1f5f9;
      font-size: 0.82rem;
    }
    tbody tr:last-child td { border-bottom: none; }

    /* ── Group header row ──────────────────────────────────── */
    .group-row td {
      background: #f1f5f9;
      font-size: 0.68rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #64748b;
      padding: 0.35rem 0.75rem;
      border-top: 1px solid #e5e7eb;
      border-bottom: 1px solid #e5e7eb;
    }

    /* ── Feature name ──────────────────────────────────────── */
    .feature-name { cursor: default; }
    .feature-name-text { font-weight: 500; color: #171717; }
    .feature-name-text a.feature-spec-link { color: inherit; text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 2px; }
    .feature-name-text a.feature-spec-link:hover { color: #3ECF8E; text-decoration-style: solid; }
    .feature-desc { font-size: 0.72rem; color: #888; margin-top: 0.1rem; }

    /* ── Status cells ──────────────────────────────────────── */
    .cell-yes, .cell-no, .cell-na, .cell-partial {
      text-align: center;
      font-size: 1rem;
      vertical-align: top;
      padding-top: 0.55rem;
    }
    .cell-yes { background: #f0fdf4; }
    .cell-no  { color: #cbd5e1; }
    .cell-na  { color: #cbd5e1; opacity: 0.6; }
    .cell-partial { background: #fffbeb; }

    /* ── Symbol pills ──────────────────────────────────────── */
    .cell-symbols {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.15rem;
      margin-top: 0.3rem;
    }
    .cell-symbols a { text-decoration: none; }
    .cell-symbols a:hover code { background: #a7f3d0; text-decoration: underline; }
    .cell-symbols code {
      display: block;
      font-family: ui-monospace, "SF Mono", Consolas, monospace;
      font-size: 0.58rem;
      color: #059669;
      background: #d1fae5;
      padding: 0.05rem 0.3rem;
      border-radius: 3px;
      white-space: nowrap;
    }

    /* ── SDK score parity colours ──────────────────────────── */
    .sdk-score.parity-high { color: #3ECF8E; }
    .sdk-score.parity-mid  { color: #f59e0b; }
    .sdk-score.parity-low  { color: #f87171; }
    .area-card-score.parity-high { color: #16a34a; }
    .area-card-score.parity-mid  { color: #d97706; }
    .area-card-score.parity-low  { color: #dc2626; }

    /* ── Legend ────────────────────────────────────────────── */
    .legend {
      display: flex;
      gap: 1.5rem;
      flex-wrap: wrap;
      padding: 1.25rem 2rem;
      background: #fff;
      border-top: 1px solid #e5e7eb;
      font-size: 0.75rem;
      color: #666;
    }
    .legend-item { display: flex; align-items: center; gap: 0.4rem; }
  </style>
</head>
<body>

${siteMenu("matrix")}

<header class="site-header">
  <div class="header-top">
    <div>
      <div class="title-row">
        <h1 class="site-title"><span>Supabase</span> SDK Capability Matrix</h1>
        <a class="header-button" href="history.html">History</a>
      </div>
      <p class="build-info">Updated ${esc(buildDate)} · <a href="compliance.json">compliance.json</a></p>
    </div>
  </div>
  <div class="metrics-row">
    <div class="metric-card">
      <div class="metric-top">
        <span class="label">Overall parity</span>
        <span class="value">${pct(clamp01(parity.overall))}</span>
      </div>
      <p class="metric-desc">% of tracked features fully implemented in every core SDK (JavaScript, Flutter, Python, Swift, C#, Go, Kotlin) — a feature only counts if none of them are missing or partial.</p>
    </div>
    <div class="metric-card">
      <div class="metric-top">
        <span class="label">Coverage scope</span>
        <span class="value">${pct(clamp01(parity.coverageScope))}</span>
      </div>
      <p class="metric-desc">% of features marked implemented in a core SDK that have a registered symbols list — real code evidence behind the "done" claim.</p>
    </div>
  </div>
  <div class="sdk-grid">
    ${sdkCards}
  </div>
</header>

<div class="area-grid">
  ${areaCards}
</div>

<nav class="site-nav">
  ${navLinks}
  <input type="search" id="feature-search" class="nav-search" placeholder="Search features…" aria-label="Search features" autocomplete="off">
</nav>

<main class="site-main">
  <p id="search-empty" class="search-empty" hidden>No features match your search.</p>
  ${areaSections}
</main>

<footer class="legend">
  <span class="legend-item">✅ Implemented</span>
  <span class="legend-item">🔶 Partially implemented</span>
  <span class="legend-item">⬜ Not implemented</span>
  <span class="legend-item">➖ Not applicable</span>
  <span class="legend-item" style="color:#16a34a">● ≥ 80% parity</span>
  <span class="legend-item" style="color:#d97706">● ≥ 40% parity</span>
  <span class="legend-item" style="color:#dc2626">● &lt; 40% parity</span>
</footer>

<script>
  // Highlight active nav link on scroll
  const sections = document.querySelectorAll('.area-section');
  const links = document.querySelectorAll('.nav-link');
  const observer = new IntersectionObserver(
    entries => {
      entries.forEach(e => {
        if (e.isIntersecting) {
          links.forEach(l => l.style.borderBottomColor = '');
          const active = document.querySelector('.nav-link[href="#' + e.target.id + '"]');
          if (active) active.style.borderBottomColor = '#3ECF8E';
        }
      });
    },
    { rootMargin: '-40px 0px -60% 0px', threshold: 0 }
  );
  sections.forEach(s => observer.observe(s));

  // Filter feature rows by search query
  const search = document.getElementById('feature-search');
  const empty = document.getElementById('search-empty');
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    let total = 0;
    sections.forEach(section => {
      let sectionHits = 0;
      let group = null;
      let groupHits = 0;
      section.querySelectorAll('tbody tr').forEach(row => {
        if (row.classList.contains('group-row')) {
          if (group) group.hidden = groupHits === 0;
          group = row;
          groupHits = 0;
          return;
        }
        const text = (row.dataset.id + ' ' + row.querySelector('.feature-name').textContent).toLowerCase();
        const hit = !q || text.includes(q);
        row.hidden = !hit;
        if (hit) { groupHits++; sectionHits++; }
      });
      if (group) group.hidden = groupHits === 0;
      section.hidden = sectionHits === 0;
      total += sectionHits;
    });
    empty.hidden = total > 0;
  });
</script>

</body>
</html>`;
}

// ── History page ─────────────────────────────────────────────────────────────

// The page is a shell: history.js (src/history/client.ts) fills
// #history-root from history.json.
export function renderHistoryHtml(chartCss: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>SDK Capability History</title>
  <style>
${BASE_CSS}
    .site-header { padding-bottom: 1.25rem; }
    .header-top { margin-bottom: 0; }

    /* ── Filters ───────────────────────────────────────────── */
    .filters {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1.5rem;
      padding: 0.75rem 2rem;
      background: #fff;
      border-bottom: 1px solid #e5e7eb;
    }
    .filter-group { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; }
    .filter-label { font-size: 0.72rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; margin-right: 0.25rem; }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      font: inherit;
      font-size: 0.8rem;
      color: #64748b;
      background: #fff;
      border: 1px solid #e5e7eb;
      border-radius: 999px;
      padding: 0.2rem 0.65rem;
      cursor: pointer;
    }
    .chip[aria-pressed="true"] { color: #171717; border-color: #171717; font-weight: 600; }
    .chip:disabled { opacity: 0.4; cursor: default; }
    .chip:focus-visible, .link-button:focus-visible { outline: 2px solid #3ECF8E; outline-offset: 1px; }
    .chip-key { width: 10px; height: 10px; border-radius: 50%; }
    .chip[aria-pressed="false"] .chip-key { opacity: 0.35; }
    .chip-note { font-size: 0.68rem; font-weight: 400; color: #94a3b8; }
    .link-button { font: inherit; font-size: 0.8rem; color: #64748b; background: none; border: none; text-decoration: underline; cursor: pointer; }

    /* ── Sections ──────────────────────────────────────────── */
    #history-root { padding-bottom: 3rem; }
    .history-note, .history-empty { margin: 1rem 2rem 0; font-size: 0.8rem; color: #64748b; }
    .history-empty { font-size: 0.9rem; margin-top: 2rem; }
    .chart-section {
      margin: 1.25rem 2rem 0;
      padding: 1rem 1.25rem;
      background: #fff;
      border: 1px solid #e5e7eb;
      border-radius: 10px;
    }
    .chart-head { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 0.5rem; }
    .chart-head h2 { font-size: 1rem; font-weight: 700; letter-spacing: -0.01em; }
    .chart-desc { font-size: 0.75rem; color: #64748b; margin: 0.15rem 0 0.75rem; }
    .stat { display: flex; align-items: baseline; gap: 0.5rem; }
    .stat-value { font-size: 1.35rem; font-weight: 700; }
    .stat-delta { font-size: 0.75rem; color: #64748b; }
    .chart { position: relative; width: 100%; }
    .chart-legend { display: flex; flex-wrap: wrap; gap: 0.35rem 1rem; margin-top: 0.5rem; font-size: 0.75rem; color: #52514e; }
    .legend-item { display: inline-flex; align-items: center; gap: 0.35rem; }
    .legend-key { display: inline-block; width: 14px; border-radius: 2px; }
    .legend-context { color: #64748b; }
    .legend-shade { display: inline-block; width: 14px; height: 10px; background: rgba(100, 116, 139, 0.14); }
    .legend-tick { display: inline-block; width: 1px; height: 8px; background: #64748b; margin: 0 6px; }
    .multiples { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1rem 1.25rem; }
    @media (max-width: 900px) { .multiples { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 560px) {
      .multiples { grid-template-columns: 1fr; }
      .filters, .chart-section, .history-note { margin-left: 1rem; margin-right: 1rem; }
      .filters { padding: 0.75rem 1rem; margin: 0; }
    }
    .multiple-title { display: flex; justify-content: space-between; font-size: 0.8rem; font-weight: 600; margin-bottom: 0.25rem; }
    .multiple-title:hover span { text-decoration: underline; }

    /* ── Tooltip ───────────────────────────────────────────── */
    .chart-tip {
      position: absolute;
      z-index: 20;
      pointer-events: none;
      min-width: 180px;
      padding: 0.45rem 0.6rem;
      font-size: 0.75rem;
      background: #fff;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
      white-space: nowrap;
    }
    .tip-date { font-weight: 600; margin-bottom: 0.2rem; }
    .tip-row { display: flex; align-items: center; gap: 0.35rem; }
    .tip-key { display: inline-block; width: 12px; height: 2px; }
    .tip-muted { color: #64748b; }

    /* ── Data table ────────────────────────────────────────── */
    .data-table { margin-top: 0.75rem; font-size: 0.75rem; }
    .data-table summary { cursor: pointer; color: #64748b; }
    .csv-link { display: inline-block; margin: 0.5rem 0; color: #16a34a; text-decoration: underline; }
    .table-scroll { overflow-x: auto; max-height: 320px; }
    .data-table table { border-collapse: collapse; }
    .data-table th, .data-table td { padding: 0.2rem 0.75rem 0.2rem 0; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .data-table th:first-child, .data-table td:first-child { text-align: left; }

    /* ── uPlot ─────────────────────────────────────────────── */
    ${chartCss}
  </style>
</head>
<body>

${siteMenu()}

<header class="site-header">
  <div class="header-top">
    <div>
      <div class="title-row">
        <h1 class="site-title"><span>Supabase</span> SDK Capability History</h1>
      </div>
      <p class="build-info"><span id="history-since"></span> · <a href="history.json">history.json</a></p>
    </div>
  </div>
</header>

<main id="history-root"></main>

<script src="history.js"></script>
</body>
</html>`;
}

// ── Pull requests page ───────────────────────────────────────────────────────

// The page is a shell: pulls.js (src/pulls/client.ts) fills #pulls-root from
// pulls.json.
export function renderPullsHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>SDK Pull Requests</title>
  <style>
${BASE_CSS}
    .site-header { padding-bottom: 1.25rem; }
    .header-top { margin-bottom: 0; }

    #pulls-root { max-width: 960px; padding: 0 2rem 3rem; }
    .pulls-section { margin-top: 1.75rem; }
    .pulls-section h2 { font-size: 1.05rem; font-weight: 700; }
    .pulls-section h3 { font-size: 0.8rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; margin-top: 1.25rem; }
    .pulls-section h4 { font-size: 0.75rem; font-weight: 600; color: #64748b; margin-top: 0.75rem; }
    .pulls-desc { font-size: 0.8rem; color: #64748b; margin-bottom: 0.75rem; }
    .pulls-empty { font-size: 0.85rem; color: #64748b; margin-top: 0.5rem; }
    .pull-list { list-style: none; background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; margin-top: 0.5rem; }
    .pull { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0.25rem 1rem; padding: 0.6rem 1rem; }
    .pull + .pull { border-top: 1px solid #f1f5f9; }
    .pull-title { font-weight: 500; }
    .pull-title:hover { color: #16a34a; text-decoration: underline; }
    .pull-number { color: #64748b; font-variant-numeric: tabular-nums; }
    .stale, .stale .pull-number { color: #a16207; }
    .abandoned, .abandoned .pull-number { color: #dc2626; }
    .pulls-legend { font-size: 0.8rem; color: #64748b; margin-top: 1.25rem; }
    .pulls-legend span { font-weight: 600; }
    .pull-meta { font-size: 0.75rem; color: #64748b; white-space: nowrap; }
    #member-select { font: inherit; font-size: 0.85rem; padding: 0.3rem 0.5rem; border: 1px solid #e5e7eb; border-radius: 6px; background: #fff; }
    #member-select:focus-visible { outline: 2px solid #3ECF8E; outline-offset: 1px; }

    @media (max-width: 640px) {
      .site-menu, #pulls-root { padding-left: 1rem; padding-right: 1rem; }
    }
  </style>
</head>
<body>

${siteMenu("pulls")}

<header class="site-header">
  <div class="header-top">
    <div>
      <div class="title-row">
        <h1 class="site-title"><span>Supabase</span> SDK Pull Requests</h1>
      </div>
      <p class="build-info"><span id="pulls-updated"></span> · <a href="pulls.json">pulls.json</a></p>
    </div>
  </div>
</header>

<main id="pulls-root"></main>

<script src="pulls.js"></script>
</body>
</html>`;
}

// ── CLI entrypoint ────────────────────────────────────────────────────────────

function packageRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..");
}

async function bundle(
  root: string,
  entrypoint: string,
  outFile: string,
): Promise<string> {
  const result = await Bun.build({
    entrypoints: [join(root, entrypoint)],
    target: "browser",
    minify: true,
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw new Error(`Bundling ${entrypoint} failed`);
  }
  const js = await result.outputs[0].text();
  writeFileSync(outFile, js, "utf8");
  return js;
}

async function buildHistoryPage(root: string, outDir: string): Promise<void> {
  const js = await bundle(
    root,
    "src/history/client.ts",
    join(outDir, "history.js"),
  );
  const chartCss = readFileSync(
    Bun.resolveSync("uplot/dist/uPlot.min.css", root),
    "utf8",
  );
  writeFileSync(join(outDir, "history.html"), renderHistoryHtml(chartCss));
  console.log(
    `History page built → site/history.html, site/history.js (${(js.length / 1024).toFixed(1)} KB)`,
  );
}

async function buildPullsPage(root: string, outDir: string): Promise<void> {
  const js = await bundle(
    root,
    "src/pulls/client.ts",
    join(outDir, "pulls.js"),
  );
  writeFileSync(join(outDir, "pulls.html"), renderPullsHtml());
  console.log(
    `Pull requests page built → site/pulls.html, site/pulls.js (${(js.length / 1024).toFixed(1)} KB)`,
  );
}

async function main() {
  const root = packageRoot();
  const capDir = join(root, "capabilities");
  const outDir = join(root, "site");
  const compliancePath = process.argv[2];

  const { areas, findings } = loadAreas(capDir);
  if (findings.length > 0) {
    for (const f of findings)
      console.error(`${f.level.toUpperCase()} ${f.file}: ${f.message}`);
    if (findings.some((f) => f.level === "error")) process.exit(1);
  }

  let compliance: Partial<Record<Language, ComplianceMap>> = {};
  let parity = computeParity(areas, compliance);

  if (compliancePath) {
    const fileData = JSON.parse(
      readFileSync(compliancePath, "utf8"),
    ) as ComplianceFile;
    compliance = fileData.compliance;
    parity = fileData.parity;
  }

  const specs = buildSpecSet(root);
  const buildDate = new Date().toISOString().slice(0, 10);
  const html = renderHtml(areas, compliance, parity, specs, buildDate);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "index.html"), html, "utf8");
  console.log(
    `Site built → site/index.html (${(html.length / 1024).toFixed(1)} KB)`,
  );

  // Ensure compliance.json is in the output directory so it is served by
  // GitHub Pages alongside index.html and is queryable by external sources.
  if (compliancePath) {
    const dataOut = join(outDir, "compliance.json");
    const resolvedSrc = resolve(compliancePath);
    if (resolvedSrc !== dataOut) {
      copyFileSync(resolvedSrc, dataOut);
    }
    console.log(`Compliance data published → site/compliance.json`);
  }

  await buildHistoryPage(root, outDir);
  await buildPullsPage(root, outDir);
}

// Tests import renderHtml; only a direct run builds the site.
if (import.meta.main) await main();
