/**
 * The Quint model checks under models/, and how to read their results.
 * check-models-cli.ts runs them.
 */

type Expectation = "holds" | "violates";

export interface ModelCheck {
  /** Path under models/, mirroring specs/{area}/{group}/{method}. */
  file: string;
  /** The Quint module that fixes the model's constants. */
  main: string;
  invariant: string;
  /**
   * `violates` keeps a variant that must fail: it shows the invariant
   * catches the bug the spec rules out, or reproduces a limitation the spec
   * documents.
   */
  expect: Expectation;
}

export const MODEL_CHECKS: readonly ModelCheck[] = [
  {
    file: "auth/session/subscribe_auth_events.qnt",
    main: "auth_guarded",
    invariant: "eventsMatchState",
    expect: "holds",
  },
  {
    file: "auth/session/subscribe_auth_events.qnt",
    main: "auth_guarded",
    invariant: "sessionFromLatestSignIn",
    expect: "holds",
  },
  {
    file: "auth/session/subscribe_auth_events.qnt",
    main: "auth_guarded",
    invariant: "signInNotLost",
    expect: "holds",
  },
  {
    // sign_out.md: a global sign-out must not remove a session signed in
    // while its logout request ran.
    file: "auth/session/subscribe_auth_events.qnt",
    main: "auth_late_answers_unguarded",
    invariant: "signInNotLost",
    expect: "violates",
  },
  {
    // An MFA answer must not replace a session signed in while it ran.
    file: "auth/session/subscribe_auth_events.qnt",
    main: "auth_late_answers_unguarded",
    invariant: "sessionFromLatestSignIn",
    expect: "violates",
  },
  {
    // sign_out.md: a refresh in flight must not write a session back.
    file: "auth/session/subscribe_auth_events.qnt",
    main: "auth_unguarded",
    invariant: "eventsMatchState",
    expect: "violates",
  },
  {
    // A guard that compares the held session with the one at the start
    // misses a change that returns to it: a refresh that starts with no
    // session stores its result after a sign-in and a sign-out.
    file: "auth/session/subscribe_auth_events.qnt",
    main: "auth_state_compare_guard",
    invariant: "sessionFromLatestSignIn",
    expect: "violates",
  },
  {
    // A guard for sign-out alone lets a stale refresh replace a session
    // signed in while it ran. eventsMatchState misses this; the lineage
    // invariant catches it.
    file: "auth/session/subscribe_auth_events.qnt",
    main: "auth_signout_guard_only",
    invariant: "sessionFromLatestSignIn",
    expect: "violates",
  },
  {
    file: "realtime/configuration/access_token_callback.qnt",
    main: "rt_unthrottled",
    invariant: "channelMatchesSdk",
    expect: "holds",
  },
  {
    // The generated diagram in the spec reads `phase`.
    file: "realtime/configuration/access_token_callback.qnt",
    main: "rt_unthrottled",
    invariant: "phaseMatchesToken",
    expect: "holds",
  },
  {
    // access_token_callback.md, Notes: the server throttle can apply the
    // user's token after the SDK clears it.
    file: "realtime/configuration/access_token_callback.qnt",
    main: "rt_throttled",
    invariant: "channelMatchesSdk",
    expect: "violates",
  },
];

/** A spec diagram generated from a model, between quint-diagram markers. */
export interface ModelDiagram {
  /** Path under specs/. */
  spec: string;
  /** Path from the package root, as the BEGIN marker names it. */
  model: string;
  main: string;
}

/**
 * Every generated diagram. A listed diagram whose markers no longer parse
 * fails the check, so removing one means removing it here too.
 */
export const MODEL_DIAGRAMS: readonly ModelDiagram[] = [
  {
    spec: "realtime/configuration/access_token_callback.md",
    model: "models/realtime/configuration/access_token_callback.qnt",
    main: "rt_unthrottled",
  },
];

/**
 * Diagram blocks found in the specs with no entry in MODEL_DIAGRAMS, and
 * entries with no block, for example because a marker was damaged.
 */
export function findUnmatchedDiagrams(
  found: readonly ModelDiagram[],
  listed: readonly ModelDiagram[],
): { unlisted: ModelDiagram[]; missing: ModelDiagram[] } {
  const key = (d: ModelDiagram) => `${d.spec} ${d.model} ${d.main}`;
  const foundKeys = new Set(found.map(key));
  const listedKeys = new Set(listed.map(key));
  return {
    unlisted: found.filter((d) => !listedKeys.has(key(d))),
    missing: listed.filter((d) => !foundKeys.has(key(d))),
  };
}

/** Fixed so that a run is reproducible. */
const SIMULATION = { maxSteps: 14, maxSamples: 20000, seed: "0x1" };

export function quintRunArgs(check: ModelCheck, path: string): string[] {
  return [
    "run",
    `--main=${check.main}`,
    `--invariant=${check.invariant}`,
    `--max-steps=${SIMULATION.maxSteps}`,
    `--max-samples=${SIMULATION.maxSamples}`,
    `--seed=${SIMULATION.seed}`,
    "--backend=rust",
    path,
  ];
}

/** Fixed so that a generated diagram is reproducible. */
const DIAGRAM_TRACES = { maxSteps: 14, traces: 500, seed: "0x1" };

/** Simulates without an invariant and writes each trace as ITF JSON. */
export function quintTraceArgs(
  main: string,
  path: string,
  outDir: string,
): string[] {
  return [
    "run",
    `--main=${main}`,
    `--max-steps=${DIAGRAM_TRACES.maxSteps}`,
    `--max-samples=${DIAGRAM_TRACES.traces}`,
    `--n-traces=${DIAGRAM_TRACES.traces}`,
    `--seed=${DIAGRAM_TRACES.seed}`,
    "--backend=rust",
    `--out-itf=${outDir}/trace_{seq}.itf.json`,
    path,
  ];
}

/**
 * Returns an error message, or null when the run matched the expectation.
 * A parse or type error matches neither expectation.
 */
export function judge(
  check: ModelCheck,
  exitCode: number,
  output: string,
): string | null {
  const label = `${check.file} ${check.main} ${check.invariant}`;
  const violated = output.includes("[violation]");
  const passed = exitCode === 0 && output.includes("[ok]");
  if (check.expect === "holds") {
    return passed ? null : `${label}: expected the invariant to hold`;
  }
  return violated && exitCode !== 0
    ? null
    : `${label}: expected a violation, the simulation found none`;
}

/** Model files with no check, and checks whose file does not exist. */
export function findUnmatchedModels(
  files: readonly string[],
  checks: readonly ModelCheck[],
): { unchecked: string[]; missing: string[] } {
  const checked = new Set(checks.map((c) => c.file));
  const present = new Set(files);
  return {
    unchecked: files.filter((f) => !checked.has(f)).sort(),
    missing: [...checked].filter((f) => !present.has(f)).sort(),
  };
}
