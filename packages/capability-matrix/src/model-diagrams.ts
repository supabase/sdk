/**
 * Mermaid state diagrams generated from Quint models.
 *
 * A spec marks a diagram block with
 *   <!-- BEGIN quint-diagram models/{path}.qnt {module} -->
 *   <!-- END quint-diagram -->
 * check-models-cli.ts simulates that module, writes the traces as ITF JSON,
 * and builds the diagram from two model variables: `phase`, the state the
 * diagram shows, and `transition`, the label of the step that led to it
 * ("" for a step the diagram leaves out).
 */

export interface DiagramBlock {
  model: string;
  main: string;
  /** Text between the BEGIN and END lines, without them. */
  body: string;
  /** Offsets of the body in the document. */
  start: number;
  end: number;
}

interface Step {
  phase: string;
  transition: string;
}

const BLOCK =
  /<!-- BEGIN quint-diagram (\S+\.qnt) (\S+) -->\n([\s\S]*?)<!-- END quint-diagram -->/g;
const STATE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const DIAGRAM_NOTE =
  "<!-- Generated from the model by `bun run check-models --write`. Edit the model, not this diagram. -->";

export function findDiagramBlocks(markdown: string): DiagramBlock[] {
  return [...markdown.matchAll(BLOCK)].map((m) => {
    const start = m.index + m[0].indexOf("\n") + 1;
    const body = m[3] ?? "";
    return {
      model: m[1] ?? "",
      main: m[2] ?? "",
      body,
      start,
      end: start + body.length,
    };
  });
}

export function replaceDiagramBody(
  markdown: string,
  block: DiagramBlock,
  body: string,
): string {
  return markdown.slice(0, block.start) + body + markdown.slice(block.end);
}

/** Reads `phase` and `transition` from each state of an ITF trace. */
export function parseItfTrace(itf: unknown): Step[] {
  const states = (itf as { states?: unknown }).states;
  if (!Array.isArray(states)) throw new Error("ITF trace has no states");
  return states.map((state: Record<string, unknown>, i) => {
    const read = (name: string): string => {
      const key = Object.keys(state).find(
        (k) => k === name || k.endsWith(`::${name}`),
      );
      const value = key === undefined ? undefined : state[key];
      if (typeof value !== "string") {
        throw new Error(`ITF state ${i} has no string variable \`${name}\``);
      }
      return value;
    };
    return { phase: read("phase"), transition: read("transition") };
  });
}

/** The diagram block body: the note and the fenced Mermaid source. */
export function diagramFromTraces(traces: readonly Step[][]): string {
  const initial = new Set<string>();
  const edges = new Map<string, [string, string, string]>();
  for (const trace of traces) {
    const first = trace[0];
    if (first) initial.add(checkState(first.phase));
    for (let i = 1; i < trace.length; i++) {
      const from = trace[i - 1] as Step;
      const to = trace[i] as Step;
      if (to.transition === "") continue;
      if (to.transition.includes("\n")) {
        throw new Error(`transition label has a line break: ${to.transition}`);
      }
      const edge: [string, string, string] = [
        checkState(from.phase),
        checkState(to.phase),
        to.transition,
      ];
      edges.set(edge.join("\0"), edge);
    }
  }
  if (initial.size === 0) throw new Error("no traces to build a diagram from");
  const lines = [
    ...[...initial].sort().map((s) => `    [*] --> ${s}`),
    ...[...edges.values()]
      .sort((a, b) => a.join("\0").localeCompare(b.join("\0")))
      .map(([from, to, label]) => `    ${from} --> ${to}: ${label}`),
  ];
  // Blank lines around the fence, as the repository formatter writes them.
  return [
    DIAGRAM_NOTE,
    "",
    "```mermaid",
    "stateDiagram-v2",
    ...lines,
    "```",
    "",
    "",
  ].join("\n");
}

function checkState(name: string): string {
  if (!STATE_NAME.test(name)) {
    throw new Error(`phase \`${name}\` is not a valid Mermaid state name`);
  }
  return name;
}
