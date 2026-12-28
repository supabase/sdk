// Finds the `## Tests` section and the fenced `gherkin` blocks of a spec file.
// A line scanner, not a Markdown parser: it knows fenced code blocks, HTML
// comments and ATX headings, which is all a spec file needs to be read safely.

interface Heading {
  /** 1-based line in the spec file. */
  line: number;
  text: string;
}

interface GherkinBlock {
  /** 1-based line of the opening fence. */
  fenceLine: number;
  /** The text between the fences. Its first line is `fenceLine + 1`. */
  source: string;
  /** False when the file ends before the closing fence. */
  closed: boolean;
  /** True when the block is inside the first `## Tests` section. */
  inTests: boolean;
}

export interface SpecOutline {
  /** Every `## Tests` heading. A valid spec has at most one. */
  testsHeadings: Heading[];
  /** The first section that follows `## Tests`. A valid spec has none. */
  headingAfterTests?: Heading;
  gherkinBlocks: GherkinBlock[];
}

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*$/;
const COMMENT_OPEN = /^ {0,3}<!--/;

interface OpenFence {
  marker: string;
  indent: number;
  /** Set when the fence opens a `gherkin` block. */
  block?: GherkinBlock;
  lines: string[];
}

function closes(fence: OpenFence, line: string): boolean {
  const match = FENCE.exec(line);
  return (
    match !== null &&
    match[2][0] === fence.marker[0] &&
    match[2].length >= fence.marker.length &&
    match[3].trim() === ""
  );
}

// A fence may be indented by up to three spaces, and its content loses that
// much indentation.
function dedent(line: string, indent: number): string {
  let start = 0;
  while (start < indent && line[start] === " ") start++;
  return line.slice(start);
}

export function outlineSpec(markdown: string): SpecOutline {
  const outline: SpecOutline = { testsHeadings: [], gherkinBlocks: [] };
  let fence: OpenFence | undefined;
  let inComment = false;

  const lines = markdown.split(/\r?\n/);
  for (const [index, text] of lines.entries()) {
    const line = index + 1;

    if (fence) {
      if (!closes(fence, text)) {
        fence.lines.push(dedent(text, fence.indent));
        continue;
      }
      if (fence.block) {
        fence.block.source = fence.lines.join("\n");
        fence.block.closed = true;
      }
      fence = undefined;
      continue;
    }

    if (inComment) {
      inComment = !text.includes("-->");
      continue;
    }

    const open = FENCE.exec(text);
    if (open) {
      fence = { marker: open[2], indent: open[1].length, lines: [] };
      if (open[3].trim().split(/\s+/)[0] === "gherkin") {
        fence.block = {
          fenceLine: line,
          source: "",
          closed: false,
          inTests:
            outline.testsHeadings.length > 0 && !outline.headingAfterTests,
        };
        outline.gherkinBlocks.push(fence.block);
      }
      continue;
    }

    if (COMMENT_OPEN.test(text)) {
      inComment = !text.slice(text.indexOf("<!--") + 4).includes("-->");
      continue;
    }

    const heading = HEADING.exec(text);
    if (!heading) continue;
    const level = heading[1].length;
    if (level === 2 && heading[2] === "Tests") {
      outline.testsHeadings.push({ line, text: text.trim() });
    } else if (
      level <= 2 &&
      outline.testsHeadings.length > 0 &&
      !outline.headingAfterTests
    ) {
      outline.headingAfterTests = { line, text: text.trim() };
    }
  }

  // An unclosed fence runs to the end of the file.
  if (fence?.block) fence.block.source = fence.lines.join("\n");
  return outline;
}
