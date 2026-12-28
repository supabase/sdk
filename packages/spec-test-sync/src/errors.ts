/**
 * The inputs are wrong in a way the person running sync can fix: a bad
 * config, a generator or a reader that breaks its contract, a test file with
 * no place for new stubs. `problems` lists every instance, so one run shows
 * them all.
 */
export class SyncError extends Error {
  /** The message, without the problems. */
  readonly summary: string;
  readonly problems: readonly string[];

  constructor(message: string, problems: readonly string[] = []) {
    super(
      problems.length === 0
        ? message
        : `${message}\n${problems.map((problem) => `  - ${problem}`).join("\n")}`,
    );
    this.name = "SyncError";
    this.summary = message;
    this.problems = problems;
  }
}
