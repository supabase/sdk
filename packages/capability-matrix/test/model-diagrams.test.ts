import { describe, expect, it } from "bun:test";
import {
  DIAGRAM_NOTE,
  diagramFromTraces,
  findDiagramBlocks,
  parseItfTrace,
  replaceDiagramBody,
} from "../src/model-diagrams";

const step = (phase: string, transition = "") => ({ phase, transition });

describe("diagramFromTraces", () => {
  it("builds sorted, deduplicated edges and skips unlabelled steps", () => {
    const body = diagramFromTraces([
      [step("Off"), step("On", "turn on"), step("On"), step("Off", "turn off")],
      [step("Off"), step("On", "turn on")],
    ]);
    expect(body).toBe(
      [
        DIAGRAM_NOTE,
        "",
        "```mermaid",
        "stateDiagram-v2",
        "    [*] --> Off",
        "    Off --> On: turn on",
        "    On --> Off: turn off",
        "```",
        "",
        "",
      ].join("\n"),
    );
  });

  it("gives the same output for traces in another order", () => {
    const a = [step("A"), step("B", "x")];
    const b = [step("A"), step("A", "y")];
    expect(diagramFromTraces([a, b])).toBe(diagramFromTraces([b, a]));
  });

  it("rejects a phase that is not a Mermaid state name", () => {
    expect(() => diagramFromTraces([[step("no token")]])).toThrow(
      "not a valid Mermaid state name",
    );
  });

  it("rejects a label with a line break", () => {
    expect(() => diagramFromTraces([[step("A"), step("B", "a\nb")]])).toThrow(
      "line break",
    );
  });

  it("rejects an empty trace set", () => {
    expect(() => diagramFromTraces([])).toThrow("no traces");
  });
});

describe("parseItfTrace", () => {
  it("reads qualified phase and transition variables", () => {
    const itf = {
      states: [
        { "m::model::phase": "A", "m::model::transition": "", other: 1 },
        { "m::model::phase": "B", "m::model::transition": "go" },
      ],
    };
    expect(parseItfTrace(itf)).toEqual([step("A"), step("B", "go")]);
  });

  it("fails loudly when a model has no diagram variables", () => {
    expect(() => parseItfTrace({ states: [{ "m::x": "A" }] })).toThrow(
      "no string variable `phase`",
    );
  });

  it("fails on a document without states", () => {
    expect(() => parseItfTrace({})).toThrow("no states");
  });
});

describe("findDiagramBlocks and replaceDiagramBody", () => {
  const doc = [
    "# Spec",
    "<!-- BEGIN quint-diagram models/a/b/c.qnt main_a -->",
    "old",
    "<!-- END quint-diagram -->",
    "text",
    "<!-- BEGIN quint-diagram models/a/b/d.qnt main_b -->",
    "<!-- END quint-diagram -->",
    "",
  ].join("\n");

  it("finds every block with its model and module", () => {
    const blocks = findDiagramBlocks(doc);
    expect(blocks.map((b) => [b.model, b.main, b.body])).toEqual([
      ["models/a/b/c.qnt", "main_a", "old\n"],
      ["models/a/b/d.qnt", "main_b", ""],
    ]);
  });

  it("replaces only the body of one block", () => {
    const [first] = findDiagramBlocks(doc);
    const updated = replaceDiagramBody(doc, first!, "new\n");
    expect(updated).toContain("main_a -->\nnew\n<!-- END");
    expect(findDiagramBlocks(updated)[1]?.main).toBe("main_b");
  });

  it("ignores a document without markers", () => {
    expect(findDiagramBlocks("```mermaid\nstateDiagram-v2\n```\n")).toEqual([]);
  });
});
