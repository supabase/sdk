// The History page: loads history.json, renders the filter row and charts.
// Bundled for the browser by generate-site.ts.
import uPlot from "uplot";
import { LANGUAGE_LABELS } from "../types.js";
import type { Language } from "../types.js";
import { computeSeries, ratioValue } from "./metrics.js";
import type { HistorySeries, Ratio } from "./metrics.js";
import { dayDate } from "./payload.js";
import type { HistoryFile } from "./payload.js";

// One categorical color per SDK, in LANGUAGES order, so a line keeps its
// color whatever else is selected. Checked with the dataviz palette
// validator against the white chart surface.
const SDK_COLORS: Record<string, string> = {
  javascript: "#2a78d6",
  flutter: "#eb6834",
  python: "#1baf7a",
  swift: "#eda100",
  csharp: "#e87ba4",
  go: "#008300",
  kotlin: "#6250d6",
};
const INK = "#171717";
const MUTED = "#64748b";
const GRID = "#eef0f3";
const DAY_S = 86_400;

const RANGES = [
  { id: "30d", label: "30 days", days: 30 },
  { id: "90d", label: "90 days", days: 90 },
  { id: "6m", label: "6 months", days: 182 },
  { id: "1y", label: "1 year", days: 365 },
  { id: "all", label: "All", days: Infinity },
] as const;
type RangeId = (typeof RANGES)[number]["id"];

interface State {
  selected: number[];
  range: RangeId;
}

// ── DOM helpers ──────────────────────────────────────────────────────────────

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, string>> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value !== undefined) node.setAttribute(name, value);
  }
  for (const child of children) {
    node.append(
      typeof child === "string" ? document.createTextNode(child) : child,
    );
  }
  return node;
}

const label = (slug: string) => LANGUAGE_LABELS[slug as Language] ?? slug;
const pct = (v: number | null, digits = 1) =>
  v === null ? "–" : `${(v * 100).toFixed(digits)}%`;

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

// ── State in the URL ─────────────────────────────────────────────────────────

function readState(history: HistoryFile): State {
  const params = new URLSearchParams(location.search);
  const fromUrl = (params.get("sdks") ?? "")
    .split(",")
    .map((s) => history.languages.indexOf(s))
    .filter((i) => i >= 0);
  const core = history.core
    .map((s) => history.languages.indexOf(s))
    .filter((i) => i >= 0);
  const range = RANGES.find((r) => r.id === params.get("range"))?.id ?? "all";
  return { selected: fromUrl.length > 0 ? fromUrl : core, range };
}

function writeState(history: HistoryFile, state: State): void {
  const params = new URLSearchParams();
  params.set(
    "sdks",
    [...state.selected]
      .sort((a, b) => a - b)
      .map((i) => history.languages[i])
      .join(","),
  );
  params.set("range", state.range);
  window.history.replaceState(null, "", `?${params}`);
}

// ── Charts ───────────────────────────────────────────────────────────────────

interface Line {
  name: string;
  color: string;
  width: number;
  ratios: (Ratio | null)[];
}

interface ChartContext {
  history: HistoryFile;
  series: HistorySeries;
  xs: number[];
}

const charts: uPlot[] = [];
let syncingScale = false;

/** Keeps every chart on the same x range after a zoom in any one of them. */
function syncX(source: uPlot): void {
  if (syncingScale) return;
  syncingScale = true;
  const { min, max } = source.scales.x;
  for (const chart of charts) {
    if (chart !== source && min != null && max != null) {
      chart.setScale("x", { min, max });
    }
  }
  syncingScale = false;
}

function fitPercent(
  _u: uPlot,
  min: number | null,
  max: number | null,
): uPlot.Range.MinMax {
  if (min == null || max == null) return [0, 100];
  const lo = Math.max(0, Math.floor((min - 5) / 10) * 10);
  const hi = Math.min(100, Math.ceil((max + 5) / 10) * 10);
  return [lo, hi];
}

function tooltipPlugin(ctx: ChartContext, lines: Line[]): uPlot.Plugin {
  let tip: HTMLDivElement;
  return {
    hooks: {
      init: (u) => {
        tip = el("div", { class: "chart-tip", role: "presentation" });
        tip.hidden = true;
        u.over.append(tip);
      },
      setCursor: (u) => {
        const idx = u.cursor.idx;
        if (idx == null || u.cursor.left == null || u.cursor.left < 0) {
          tip.hidden = true;
          return;
        }
        tip.replaceChildren(
          el(
            "div",
            { class: "tip-date" },
            formatDate(dayDate(idx, ctx.history.epoch)),
          ),
        );
        for (const line of lines) {
          const ratio = line.ratios[idx];
          const row = el(
            "div",
            { class: "tip-row" },
            el("span", { class: "tip-key", style: `background:${line.color}` }),
            el("strong", {}, pct(ratioValue(ratio))),
            ` ${line.name}`,
          );
          if (ratio && ratio.den > 0 && line.width > 2) {
            row.append(
              el(
                "span",
                { class: "tip-muted" },
                ` (${ratio.num} of ${ratio.den})`,
              ),
            );
          }
          tip.append(row);
        }
        const size = ctx.series.registrySize[idx];
        const delta = ctx.series.registryDelta[idx];
        tip.append(
          el(
            "div",
            { class: "tip-muted" },
            `Registry: ${size} features${idx > 0 && delta !== 0 ? ` (${delta > 0 ? "+" : ""}${delta})` : ""}`,
          ),
        );
        for (const l of ctx.series.carried[idx]) {
          tip.append(
            el(
              "div",
              { class: "tip-muted" },
              `${label(ctx.history.languages[l])}: no data this day, previous day's state`,
            ),
          );
        }
        tip.hidden = false;
        const left = u.cursor.left;
        const flip = left > u.over.clientWidth - 220;
        tip.style.left = `${flip ? left - tip.offsetWidth - 12 : left + 12}px`;
        tip.style.top = `${Math.max(0, (u.cursor.top ?? 0) - 20)}px`;
      },
    },
  };
}

/** Shades the backfilled range and ticks the days the registry changed. */
function contextPlugin(ctx: ChartContext): uPlot.Plugin {
  return {
    hooks: {
      drawClear: (u) => {
        const until = ctx.history.backfilledUntil;
        if (until === null) return;
        const { left, top, height } = u.bbox;
        const x0 = Math.max(left, u.valToPos(ctx.xs[0], "x", true));
        const x1 = Math.min(
          left + u.bbox.width,
          u.valToPos(ctx.xs[until] + DAY_S, "x", true),
        );
        if (x1 <= x0) return;
        u.ctx.save();
        u.ctx.fillStyle = "rgba(100, 116, 139, 0.07)";
        u.ctx.fillRect(x0, top, x1 - x0, height);
        u.ctx.restore();
      },
      draw: (u) => {
        const { top, height } = u.bbox;
        u.ctx.save();
        u.ctx.strokeStyle = MUTED;
        u.ctx.lineWidth = 1 * devicePixelRatio;
        ctx.series.registryDelta.forEach((delta, i) => {
          if (i === 0 || delta === 0) return;
          const x = u.valToPos(ctx.xs[i], "x", true);
          u.ctx.beginPath();
          u.ctx.moveTo(x, top + height);
          u.ctx.lineTo(x, top + height - 6 * devicePixelRatio);
          u.ctx.stroke();
        });
        u.ctx.restore();
      },
    },
  };
}

function lineChart(
  container: HTMLElement,
  ctx: ChartContext,
  lines: Line[],
  options: { height: number; fixedY?: boolean; xRange: [number, number] },
): uPlot {
  const stepped = uPlot.paths.stepped!({ align: 1 });
  const chart = new uPlot(
    {
      width: container.clientWidth,
      height: options.height,
      scales: {
        x: { time: true, min: options.xRange[0], max: options.xRange[1] },
        y: { range: options.fixedY ? [0, 100] : fitPercent },
      },
      series: [
        {},
        ...lines.map((line) => ({
          label: line.name,
          stroke: line.color,
          width: line.width,
          paths: stepped,
          points: { show: false },
        })),
      ],
      axes: [
        {
          stroke: MUTED,
          grid: { stroke: GRID, width: 1 },
          ticks: { show: false },
        },
        {
          stroke: MUTED,
          grid: { stroke: GRID, width: 1 },
          ticks: { show: false },
          size: 44,
          values: (_u, values) => values.map((v) => `${v}%`),
        },
      ],
      cursor: {
        sync: { key: "history" },
        drag: { x: true, y: false },
        points: { size: 8 },
      },
      legend: { show: false },
      plugins: [tooltipPlugin(ctx, lines), contextPlugin(ctx)],
      hooks: { setScale: [(u, key) => key === "x" && syncX(u)] },
    },
    [
      ctx.xs,
      ...lines.map((line) =>
        line.ratios.map((r) => {
          const v = ratioValue(r);
          return v === null ? null : v * 100;
        }),
      ),
    ] as uPlot.AlignedData,
    container,
  );
  new ResizeObserver(() =>
    chart.setSize({ width: container.clientWidth, height: options.height }),
  ).observe(container);
  charts.push(chart);
  return chart;
}

// ── Sections ─────────────────────────────────────────────────────────────────

function visibleFrom(history: HistoryFile, range: RangeId): number {
  const days = RANGES.find((r) => r.id === range)!.days;
  return Math.max(0, history.lastDay - days + 1);
}

function statTile(
  ratios: (Ratio | null)[],
  range: (typeof RANGES)[number],
  history: HistoryFile,
): HTMLElement {
  const values = ratios.map(ratioValue);
  const last = values.at(-1) ?? null;
  // Not clamped to day 0, so a range longer than the history can tell.
  const rangeStart = history.lastDay - range.days + 1;
  const start = values.findIndex((v, i) => i >= rangeStart && v !== null);
  const tile = el(
    "div",
    { class: "stat" },
    el("span", { class: "stat-value" }, pct(last)),
  );
  if (last !== null && start >= 0) {
    const delta = (last - values[start]!) * 100;
    const sign = delta > 0 ? "+" : delta < 0 ? "−" : "±";
    // A range that reaches back before the data says where the data starts.
    const span =
      start === rangeStart
        ? `in ${range.label}`
        : `since ${formatDate(dayDate(start, history.epoch))}`;
    tile.append(
      el(
        "span",
        { class: "stat-delta" },
        `${sign}${Math.abs(delta).toFixed(1)} pts ${span}`,
      ),
    );
  }
  return tile;
}

function legend(lines: Line[], history: HistoryFile): HTMLElement {
  const items = lines.map((line) =>
    el(
      "span",
      { class: "legend-item" },
      el("span", {
        class: "legend-key",
        style: `background:${line.color};height:${line.width > 2 ? 3 : 2}px`,
      }),
      line.name,
    ),
  );
  if (history.backfilledUntil !== null) {
    items.push(
      el(
        "span",
        { class: "legend-item legend-context" },
        el("span", { class: "legend-shade" }),
        "Reconstructed from git history",
      ),
    );
  }
  items.push(
    el(
      "span",
      { class: "legend-item legend-context" },
      el("span", { class: "legend-tick" }),
      "Features added or removed",
    ),
  );
  return el("div", { class: "chart-legend" }, ...items);
}

/** Weekly rows, newest first, as a table and as CSV. */
/** One day a week, newest first, back to `from`. */
function weeklyDays(history: HistoryFile, from: number): number[] {
  const days: number[] = [];
  for (let d = history.lastDay; d >= from; d -= 7) days.push(d);
  return days;
}

/** The bold line for the whole selection plus one line per selected SDK. */
function selectionLines(
  ctx: ChartContext,
  state: State,
  pick: (s: HistorySeries["combined"]) => (Ratio | null)[],
): Line[] {
  const { history, series } = ctx;
  if (state.selected.length === 1) {
    const slug = history.languages[state.selected[0]];
    return [
      {
        name: label(slug),
        color: SDK_COLORS[slug] ?? INK,
        width: 3,
        ratios: pick(series.combined),
      },
    ];
  }
  return [
    {
      name: "Selected SDKs",
      color: INK,
      width: 3,
      ratios: pick(series.combined),
    },
    ...state.selected.map((l) => ({
      name: label(history.languages[l]),
      color: SDK_COLORS[history.languages[l]] ?? MUTED,
      width: 1.5,
      ratios: pick(series.perSdk.get(l)!),
    })),
  ];
}

function dataTable(
  header: string[],
  rows: string[][],
  file: string,
): HTMLElement {
  const csv = [header, ...rows]
    .map((r) => r.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","))
    .join("\n");
  const download = el(
    "a",
    { class: "csv-link", download: file, href: "#" },
    "Download CSV",
  );
  download.addEventListener("click", () => {
    download.setAttribute(
      "href",
      URL.createObjectURL(new Blob([csv], { type: "text/csv" })),
    );
  });
  return el(
    "details",
    { class: "data-table" },
    el("summary", {}, "Data table (weekly)"),
    download,
    el(
      "div",
      { class: "table-scroll" },
      el(
        "table",
        {},
        el("thead", {}, el("tr", {}, ...header.map((h) => el("th", {}, h)))),
        el(
          "tbody",
          {},
          ...rows.map((r) =>
            el("tr", {}, ...r.map((cell) => el("td", {}, cell))),
          ),
        ),
      ),
    ),
  );
}

function metricSection(
  ctx: ChartContext,
  state: State,
  metric: "parity" | "coverage",
  title: string,
  description: string,
  xRange: [number, number],
): HTMLElement {
  const { history, series } = ctx;
  const lines = selectionLines(ctx, state, (s) => s[metric]);
  const from = visibleFrom(history, state.range);
  const range = RANGES.find((r) => r.id === state.range)!;
  const chart = el("div", {
    class: "chart",
    role: "img",
    "aria-label": `${title} over time`,
  });
  const section = el(
    "section",
    { class: "chart-section" },
    el(
      "div",
      { class: "chart-head" },
      el("h2", {}, title),
      statTile(series.combined[metric], range, history),
    ),
    el("p", { class: "chart-desc" }, description),
    chart,
    legend(lines, history),
    dataTable(
      ["Date", ...lines.map((line) => line.name)],
      weeklyDays(history, from).map((d) => [
        dayDate(d, history.epoch),
        ...lines.map((line) => pct(ratioValue(line.ratios[d]))),
      ]),
      `${metric}.csv`,
    ),
  );
  queueMicrotask(() => lineChart(chart, ctx, lines, { height: 280, xRange }));
  return section;
}

function servicesSection(
  ctx: ChartContext,
  state: State,
  xRange: [number, number],
): HTMLElement {
  const { history } = ctx;
  const from = visibleFrom(history, state.range);
  const linesByArea = history.areas.map((_, a) =>
    selectionLines(ctx, state, (s) => s.areas[a]),
  );
  const panels = history.areas.map(([id, title], a) => {
    const lines = linesByArea[a];
    const chart = el("div", {
      class: "chart",
      role: "img",
      "aria-label": `${title} parity over time`,
    });
    const panel = el(
      "div",
      { class: "multiple" },
      el(
        "a",
        { class: "multiple-title", href: `index.html#area-${id}` },
        el("span", {}, title),
        el("strong", {}, pct(ratioValue(lines[0].ratios.at(-1) ?? null), 0)),
      ),
      chart,
    );
    queueMicrotask(() =>
      lineChart(chart, ctx, lines, { height: 180, fixedY: true, xRange }),
    );
    return panel;
  });
  // Every panel draws the same lines, so one legend covers them all.
  const lineNames = linesByArea[0]?.map((line) => line.name) ?? [];
  return el(
    "section",
    { class: "chart-section" },
    el("div", { class: "chart-head" }, el("h2", {}, "Parity by service")),
    el(
      "p",
      { class: "chart-desc" },
      "Parity within each service: the bold line for the selected SDKs together, a thin line for each SDK on its own.",
    ),
    el("div", { class: "multiples" }, ...panels),
    ...(linesByArea[0] ? [legend(linesByArea[0], history)] : []),
    dataTable(
      ["Date", "Service", ...lineNames],
      weeklyDays(history, from).flatMap((d) =>
        history.areas.map(([, title], a) => [
          dayDate(d, history.epoch),
          title,
          ...linesByArea[a].map((line) => pct(ratioValue(line.ratios[d]))),
        ]),
      ),
      "parity-by-service.csv",
    ),
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

function filterRow(
  history: HistoryFile,
  state: State,
  update: (s: State) => void,
): HTMLElement {
  const chips = history.languages.map((slug, i) => {
    const pressed = state.selected.includes(i);
    const core = history.core.includes(slug);
    const chip = el(
      "button",
      { class: "chip", type: "button", "aria-pressed": String(pressed) },
      el("span", {
        class: "chip-key",
        style: `background:${SDK_COLORS[slug] ?? MUTED}`,
      }),
      label(slug),
    );
    if (!core) chip.append(el("span", { class: "chip-note" }, "not in core"));
    if (history.firstReported[i] < 0) chip.disabled = true;
    chip.addEventListener("click", () => {
      const next = pressed
        ? state.selected.filter((s) => s !== i)
        : [...state.selected, i];
      // The last selected chip stays on.
      if (next.length > 0) update({ ...state, selected: next });
    });
    return chip;
  });
  const all = el("button", { class: "link-button", type: "button" }, "All");
  // Every SDK with data; the ones that never reported are disabled above.
  all.addEventListener("click", () =>
    update({
      ...state,
      selected: history.languages
        .map((_, i) => i)
        .filter((i) => history.firstReported[i] >= 0),
    }),
  );
  const ranges = RANGES.map((r) => {
    const button = el(
      "button",
      {
        class: "chip",
        type: "button",
        "aria-pressed": String(state.range === r.id),
      },
      r.label,
    );
    button.addEventListener("click", () => update({ ...state, range: r.id }));
    return button;
  });
  return el(
    "div",
    { class: "filters" },
    el(
      "div",
      { class: "filter-group" },
      el("span", { class: "filter-label" }, "SDKs"),
      ...chips,
      all,
    ),
    el(
      "div",
      { class: "filter-group" },
      el("span", { class: "filter-label" }, "Range"),
      ...ranges,
    ),
  );
}

function startNote(
  history: HistoryFile,
  state: State,
  series: HistorySeries,
): HTMLElement | null {
  if (series.combinedStart === null) {
    return el(
      "p",
      { class: "history-note" },
      "The selected SDKs have no data yet.",
    );
  }
  if (series.combinedStart === 0 || state.selected.length === 1) return null;
  const last = state.selected.reduce((a, b) =>
    history.firstReported[b] > history.firstReported[a] ? b : a,
  );
  return el(
    "p",
    { class: "history-note" },
    `The combined line starts on ${formatDate(dayDate(series.combinedStart, history.epoch))}, when ${label(history.languages[last])} first reported. Turn it off to see further back.`,
  );
}

function render(root: HTMLElement, history: HistoryFile, state: State): void {
  for (const chart of charts.splice(0)) chart.destroy();
  writeState(history, state);
  const series = computeSeries(history, state.selected);
  const epochS = Date.parse(history.epoch) / 1000;
  const xs = series.days.map((d) => epochS + d * DAY_S);
  const ctx: ChartContext = { history, series, xs };
  const xRange: [number, number] = [
    xs[visibleFrom(history, state.range)],
    xs.at(-1)!,
  ];
  const update = (next: State) => render(root, history, next);

  const note = startNote(history, state, series);
  root.replaceChildren(
    filterRow(history, state, update),
    ...(note ? [note] : []),
    metricSection(
      ctx,
      state,
      "parity",
      "Parity",
      "Share of tracked features that every selected SDK implements. Features no selected SDK applies to are left out.",
      xRange,
    ),
    metricSection(
      ctx,
      state,
      "coverage",
      "Coverage scope",
      "Share of implemented features, across the selected SDKs, that register the symbols implementing them.",
      xRange,
    ),
    servicesSection(ctx, state, xRange),
  );
}

async function main(): Promise<void> {
  const root = document.getElementById("history-root")!;
  let history: HistoryFile;
  try {
    const response = await fetch("history.json");
    if (!response.ok) throw new Error(String(response.status));
    history = (await response.json()) as HistoryFile;
  } catch {
    root.replaceChildren(
      el("p", { class: "history-empty" }, "History isn't available yet."),
    );
    return;
  }
  document.getElementById("history-since")!.textContent =
    `History since ${formatDate(history.epoch)} · Data as of ${formatDate(dayDate(history.lastDay, history.epoch))}`;
  render(root, history, readState(history));
}

void main();
