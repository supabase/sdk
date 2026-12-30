# Sign-Out Reason

Surface _why_ the user was signed out alongside the auth event that reports it,
so listeners can tell a voluntary sign-out apart from an involuntary one (for
example, an expired session) and react accordingly.

This is a client-side capability. It makes no HTTP call of its own; it annotates
the events that the SDK already emits through
[Subscribe to Auth Events](subscribe_auth_events.md).

## Behavior

When the SDK emits an event that reports a sign-out, it also exposes a reason
describing what caused the sign-out. The reason is carried on the event (or its
payload) so a plain auth-state listener can read it without registering a
separate error handler.

The reason takes one of the following values:

- **user-initiated** — the application explicitly called sign-out.
- **session-expired** — the server rejected the refresh token, or answered
  `session_not_found` or `user_not_found` to a call authorized with the held
  session's access token, and the stored session was removed without the user
  asking to sign out. The server's codes do not tell an expired session from a
  revoked one, so this one reason covers both.
- **session-missing** — storage held a session, but the SDK could not read it or
  it lacked data the SDK needs, so initialization removed it.

Two events carry a reason:

- `SIGNED_OUT`.
- `INITIAL_SESSION`, when initialization removed a stored session:
  session-expired when the server rejected its refresh token, session-missing
  when the SDK could not read it. Every subscription created before the first
  change of the held session or the first sign-out with scope `global` or
  `local` gets the reason. A later one does not.

An `INITIAL_SESSION` that carries a session carries no reason. Neither does one
for which storage held no session, such as on a first launch, since nobody was
signed out. A refresh rejected while the held access token has more than 30 s
left emits no event, so it carries no reason. See
[Subscribe to Auth Events](subscribe_auth_events.md).

A sign-out can itself run into a rejected refresh. The reason then follows what
the sign-out asked for, as [Sign Out](sign_out.md) defines per scope. It is
**user-initiated** when the sign-out ends the current session (the `local` and
`global` scopes), and **session-expired** when it does not (the `others` scope),
since the user asked to end the other sessions, not this one.

The reason is only meaningful on those two events. For every other auth event
(sign-in, token refresh, user update, and so on) the reason is absent.

SDKs that surface auth events but cannot determine the cause should treat the
reason as absent rather than guessing.

## Prerequisites

The SDK must emit authentication state change events — see
[Subscribe to Auth Events](subscribe_auth_events.md).

## Notes

- The naming of the reason values and the way the reason is attached to the
  event are implementation details that vary across SDKs. What this capability
  requires is that the three cases above are _distinguishable_ by a listener.
- When sign-out events are propagated between application instances (for
  example, across browser tabs over a broadcast channel), the reason may not be
  available on the propagated event. Implementations should treat a
  cross-instance sign-out as having no reason rather than inferring one.
- The primary motivation is letting applications respond differently to an
  involuntary sign-out (such as an expired session) than to a deliberate one,
  for instance by notifying the user instead of silently returning to a
  signed-out state.

## Related

- [Subscribe to Auth Events](subscribe_auth_events.md) — the event stream the
  reason is attached to
- [Sign Out](sign_out.md) — the explicit sign-out that produces the
  user-initiated reason
- Refresh Session (`auth.session.refresh_session`) — a rejected refresh is what
  produces the session-expired reason
