# Models

[Quint](https://quint-lang.org) models of specs whose behavior is a state
machine with concurrency: overlapping calls, in-flight requests, retries. A
model checks the spec, not an SDK. It finds races that prose hides, and it
forces decisions that prose leaves open.

This is a pilot. A spec does not need a model. Add one when the spec has states
and actions that can interleave. Request and response specs gain nothing from a
model.

## Layout

A model mirrors its spec: `specs/{area}/{group}/{method}.md` has its model at
`models/{area}/{group}/{method}.qnt`. A model can cover related specs too. Its
header comment names every spec it models.

| Model                                              | Specs                                                      |
| -------------------------------------------------- | ---------------------------------------------------------- |
| `auth/session/subscribe_auth_events.qnt`           | `subscribe_auth_events.md`, `sign_out.md`, `mfa/verify.md` |
| `realtime/configuration/access_token_callback.qnt` | `access_token_callback.md`, with the server throttle       |

## Checks

`src/model-checks.ts` lists every check: a module, an invariant, and whether the
invariant holds or is violated. A `violates` check keeps a variant that must
fail, such as the model without a guard the spec requires. It shows that the
invariant catches the bug. Every `.qnt` file needs at least one check.

```bash
cd packages/capability-matrix/models
bun install                     # the Quint CLI, once
cd ..
bun run check-models
```

The Quint CLI has its own `package.json` and `bun.lock` here. The
capability-matrix install, which the SDK compliance workflows also run, does not
pull it in.

The checks run the Quint simulator with the Rust backend and a fixed seed. The
first run downloads the Rust evaluator to `~/.quint`. CI runs them in the
`Capability Models` workflow, which caches that download. It is separate from
`Validate Capabilities`, so a failed download cannot skip a release. A
simulation samples random traces, so a pass is not a proof.

For an exhaustive check to a bounded depth, run Apalache. It needs Java 17 or
later, and Quint downloads it on first use:

```bash
models/node_modules/.bin/quint verify --main=auth_guarded --invariant=eventsMatchState \
  --max-steps=7 models/auth/session/subscribe_auth_events.qnt
```

## Generated diagrams

A spec's state diagram can come from its model, so the two cannot differ. Wrap
the diagram in markers that name the model file and the module to simulate:

```markdown
<!-- BEGIN quint-diagram models/realtime/configuration/access_token_callback.qnt rt_unthrottled -->
<!-- END quint-diagram -->
```

The model declares two string variables. `phase` is the state the diagram shows,
and must be a valid Mermaid state name. `transition` labels the step that led to
the state, or is `""` for a step the diagram leaves out. Add an invariant that
keeps `phase` equal to the model's real state, and list it in
`src/model-checks.ts`. List the diagram in `MODEL_DIAGRAMS` there too: a listed
diagram whose markers no longer parse fails the check, so a damaged marker
cannot skip it.

`bun run check-models` simulates the module, builds the diagram from the
transitions the traces contain, and fails when the spec's block differs.
`bun run check-models --write` rewrites the block. A transition that no trace
reaches is missing from the diagram, so check a new diagram against the spec
text.

Quint has no Mermaid output of its own, and this only builds state diagrams.
Sequence diagrams and flowcharts stay hand-written.

## Keeping a model in step

A pull request that changes a modelled behavior in a spec updates the model in
the same pull request. When a model finds a gap in a spec, fix the spec first,
then encode the fix in the model.
