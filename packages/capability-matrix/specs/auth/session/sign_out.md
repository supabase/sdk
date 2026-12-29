# Sign Out

End the user's sessions on the Auth server for a chosen scope and, when the
scope includes the current session, remove the locally stored session.

## API

Spec:
[https://github.com/supabase/auth/blob/master/openapi.yaml](https://github.com/supabase/auth/blob/master/openapi.yaml)

- `POST /logout?scope={global|local|others}`

## Behavior

The input is a scope, one of `global`, `local`, or `others`. When the caller
supplies none, the SDK must define a default (see Notes). The SDK always sends
the `scope` query parameter and must not rely on the server default.

On success the server answers `204 No Content`, so the SDK returns nothing
beyond the absence of an error.

The flowchart under each scope below is the exact logic for that scope.

The request to sign out is authenticated with the current session's access token
as the bearer credential, so the server can identify the session the scope is
relative to.

Sign-out ends refresh tokens, not access tokens. An access token already issued
for an ended session stays valid until its `exp` claim, and the SDK cannot make
it unusable elsewhere.

A sign-out event listener that throws does not stop the request to the server:
the SDK sends it and then handles the listener's error as the SDK sees fit.

### How the scopes differ

The scopes differ in which server sessions they end, and in when, if ever, they
remove the local session. Already signed out follows the success column.

| Scope    | Server sessions ended                     | Local session on success | Local session on logout failure |
| -------- | ----------------------------------------- | ------------------------ | ------------------------------- |
| `local`  | The current session                       | Removed                  | Removed                         |
| `global` | Every session of the user                 | Removed                  | Kept                            |
| `others` | Every session of the user except this one | Kept                     | Kept                            |

- `local` signs out the device first and asks the server second, so the device
  is signed out whatever the server answers.
- `global` asks the server first and signs out the device only once the server
  has ended the sessions.
- `others` never signs out the device through its logout request, and needs the
  current session to authenticate, so with no stored session it fails instead of
  succeeding.

All three return the error on failure. The last column covers a failed logout
request only. A refresh the server rejects before the request also removes the
local session under `global` and `others`. The scope sections say how, and with
which reason. A `429` is not a rejection, see Refresh answers under Errors.

### `local`

Signs out this device and revokes the current session's refresh token on the
server. Signing out of the device never depends on the server: it happens before
any request, so the device is signed out whatever the server answers, however
long it takes to answer, and when it cannot be reached at all.

Removing the local session clears all auth state the SDK persists for the user:
the stored session, every stored PKCE code verifier, and any separately stored
copy of the user object. The removal emits the sign-out event through Subscribe
to Auth Events (`auth.session.subscribe_auth_events`), with the user-initiated
reason from [Sign-Out Reason](sign_out_reason.md) in SDKs that implement it.

With no stored session the SDK still clears any leftover local auth state and
emits the sign-out event, so an app that calls sign-out to bring its UI back to
the signed-out state can rely on the event. The SDK emits the event once per
sign-out, never twice. The access token the SDK held stays valid until its `exp`
claim; the SDK can only stop holding it.

When storage fails to remove the session, the sign-out does not apply, as
[A storage failure](subscribe_auth_events.md#a-storage-failure) defines: the
client keeps the session, the SDK sends no request and emits no event, and the
call fails with an error that carries the storage error.

A refresh in flight when sign-out removes the session must not write a session
back afterwards. SDKs that serialize session operations behind a lock meet this
by running sign-out under it.

Removing the local session before the request also keeps the reason on the
sign-out event correct. If the SDK refreshed an expired access token through
Refresh Session first, a rejected refresh would remove the session with the
session-expired reason, for a sign-out the user asked for. Instead, the SDK
keeps the refresh token in memory and refreshes with it only to authenticate the
revocation. That refresh must not store the new session, which would sign the
device back in, and emits no events.

A refresh answered `400 refresh_token_not_found`, `400 session_not_found` or
`400 session_expired` means the session can never be refreshed again, so nothing
is left to revoke and the SDK treats it as already signed out. The session was
revoked elsewhere, or it hit its inactivity timeout or time box, or a newer
login replaced it under single-session-per-user.
`400 refresh_token_already_used` stays a failure: with refresh token rotation
disabled the server leaves the session alive and fails only this request.

When the revocation fails, the device stays signed out, but the refresh token
stays valid on the server until it expires or is revoked another way. The error
lets the app tell that the revocation did not happen.

```mermaid
---
title: Signing out using `local` scope
---
flowchart TB
    A["AuthClient.signOut(scope=local)"] --> V{"Valid scope?"}
    V -- no --> EV(["Return input validation error"])
    V -- yes --> S{"Stored session?"}
    S -- no --> C0["1. Clear leftover local auth state. 2. Emit (SIGNED_OUT, user-initiated)"]
    C0 --> OK(["Return success"])
    S -- yes --> RM["1. Create an in-memory copy of the Refresh Token. 2. Remove the local session. 3. Emit (SIGNED_OUT, user-initiated)"]
    RM --> X{"Access token expired?"}
    X -- no --> L["POST /logout?scope=local"]
    X -- yes --> RF["Refresh Access Token once with the in-memory Refresh Token<br>(not stored, no events, no retries)"]
    RF -- ok --> L
    RF -- 400 refresh_token_not_found<br>400 session_not_found<br>400 session_expired --> OK
    RF -- any other failure --> ER(["Return refresh error. Device stays signed out."])
    L -- 204, 403 user_not_found,<br>403 session_not_found --> OK
    L -- network failure, 5xx, anything else --> E(["Return error. Device stays signed out."])

    RF@{ shape: rect}
```

### `global`

Ends every session of the user on the server, including this one, then signs out
this device.

When the stored access token has expired, the SDK refreshes it first and stores
the new session, as Refresh Session (`auth.session.refresh_session`) does. The
SDK must store it, because it keeps the local session if the logout then fails,
and the refresh has replaced the stored refresh token. Sign-out handles a
rejected refresh itself, though. When the server rejects the refresh with a
`4xx` other than `429`, including `400 refresh_token_already_used`, the stored
refresh token cannot be used again, so the SDK removes the local session, emits
the sign-out event with the user-initiated reason, and returns the refresh
error. The user asked to sign this device out, so the reason is user-initiated,
not session-expired. The error tells the app that the other sessions were not
revoked.

A `429` rejects nothing. Auth checks its rate limit before it reads the refresh
token, so the token still works. The SDK keeps the local session, as on a `5xx`
or a network failure, and returns the refresh error, so the user can retry the
sign-out.

The refresh follows
[A refresh that overlaps another change](subscribe_auth_events.md#a-refresh-that-overlaps-another-change).
When another change of the held session applied while it ran, such as a sign-in
that stored a new session, the SDK keeps the session the client holds, stores
and removes nothing, emits no event, and sends no logout request. Sign-out then
fails with the session-changed error after a successful refresh, and with the
server's error after a rejected one.

Removing the local session, after a successful answer or a rejected refresh,
clears all auth state the SDK persists for the user: the stored session, every
stored PKCE code verifier, and any separately stored copy of the user object.
The removal emits the sign-out event through Subscribe to Auth Events
(`auth.session.subscribe_auth_events`), with the user-initiated reason from
[Sign-Out Reason](sign_out_reason.md) in SDKs that implement it. With no stored
session the SDK still clears any leftover local auth state and emits the
sign-out event, so an app that calls sign-out to bring its UI back to the
signed-out state can rely on the event. The SDK emits the event once per
sign-out, never twice. The access token the SDK held stays valid until its `exp`
claim; the SDK can only stop holding it.

A refresh in flight when sign-out removes the session must not write a session
back afterwards. SDKs that serialize session operations behind a lock meet this
by running sign-out under it.

After a successful logout answer, the SDK removes the local session only while
the client holds a session from the same sign-in as the one the request used, as
[Another answer that overlaps a change](subscribe_auth_events.md#another-answer-that-overlaps-a-change)
defines. A refresh or an MFA verification while the request ran keeps the
sign-in, so the SDK still removes the session. When the app signed in again, or
the session was already removed, the SDK removes nothing and emits no event, and
sign-out succeeds. The comparison and the removal are one step.

When storage fails to remove the session after a successful logout answer, the
client keeps it, the SDK emits no event, and the call fails with an error that
carries the storage error.

On failure the SDK keeps the local session, so the user can retry or fall back
to `local`. Removing it would leave the client with no credentials with which to
end the other sessions.

```mermaid
---
title: Signing out using `global` scope
---
flowchart TB
    A["AuthClient.signOut(scope=global)"] --> V{"Valid scope?"}
    V -- no --> EV(["Return input validation error"])
    V -- yes --> S{"Stored session?"}
    S -- no --> C0["1. Clear leftover local auth state. 2. Emit (SIGNED_OUT, user-initiated)"]
    C0 --> OK(["Return success"])
    S -- yes --> X{"Access Token expired?"}
    X -- no --> L["POST /logout?scope=global"]
    X -- yes --> RF["Refresh Access Token"]
    RF -- ok, 4xx (not 429) --> O{"Another change of the held session applied while it ran?"}
    O -- yes --> K3["Keep the held session. No events emitted."]
    K3 --> ER
    O -- no, ok --> ST["Store the new session"]
    ST --> L
    O -- no, 4xx (not 429) --> RX["1. Remove local session. 2. Emit (SIGNED_OUT, user-initiated)"]
    RX --> ER(["Return refresh error"])
    RF -- network failure, 429, 5xx --> K1["Keep local session"]
    K1 --> ER
    L -- 204, 403 user_not_found --> H{"Held session from the same sign-in as the request?"}
    H -- yes --> RM["1. Remove local session. 2. Emit (SIGNED_OUT, user-initiated)"]
    H -- no --> K4["Keep what the client holds. No events emitted."]
    RM --> OK
    K4 --> OK
    L -- 403 session_not_found, network failure, 5xx, anything else --> K2["Keep local session. No events emitted."]
    K2 --> E(["Return error"])
```

### `others`

Ends every session of the user on the server except this one. Sign-out itself
never changes the local session for this scope, and so never emits the sign-out
event.

When the stored access token has expired, the SDK refreshes it first through
Refresh Session (`auth.session.refresh_session`), the same refresh that runs
before any authenticated call. When the server rejects that refresh with a `4xx`
(other than 429), Refresh Session has already removed the local session and
emitted the sign-out event with the session-expired reason by the time sign-out
sees the error. Sign-out only returns the error. This is the only way this scope
ends with no local session. When another change of the held session applied
while the refresh ran, Refresh Session discards its answer under
[A refresh that overlaps another change](subscribe_auth_events.md#a-refresh-that-overlaps-another-change),
and sign-out sends no logout request. It fails with the session-changed error
after a successful refresh, and with the server's error after a rejected one. A
`429`, a `5xx` or a network failure leaves the session stored, and sign-out
returns the refresh error.

Unlike `global`, the reason stays session-expired. The user asked to end the
other sessions, not this one, and this session has expired on its own.

With no stored session the SDK has no credential with which to revoke the other
sessions, so it returns its own no-session error instead of success.

```mermaid
---
title: Signing out using `others` scope
---
flowchart TB
    A["AuthClient.signOut(scope=others)"] --> V{"Valid scope?"}
    V -- no --> EV(["Return input validation error"])
    V -- yes --> S{"Stored session?"}
    S -- no --> ENS(["Return no-session error"])
    S -- yes --> X{"Access token expired?"}
    X -- no --> L["POST /logout?scope=others"]
    X -- yes --> RF["Regular session refresh"]
    RF -- ok, 4xx (not 429) --> O{"Another change of the held session applied while it ran?"}
    O -- yes --> ER
    O -- no, ok --> L
    O -- no, 4xx (not 429) --> RX["Removes local session.<br>Emit (SIGNED_OUT, session-expired)"]
    RX --> ER(["Return refresh error"])
    RF -- network failure, 429, 5xx --> ER
    L -- 204, 403 user_not_found --> OK(["Return success. Local session untouched."])
    L -- 403 session_not_found, network failure,<br>5xx, anything else --> E(["Return error. Local session untouched."])
```

## Errors

### Logout answers

Besides `204`, some logout answers mean the server found nothing left to revoke
for the scope. The SDK treats these as already signed out and handles them
exactly like a `204`. Every other answer, and every network failure, is a
failure. The table lists how each answer lands per scope:

| Server answer                                    | `local`            | `global`           | `others`           |
| ------------------------------------------------ | ------------------ | ------------------ | ------------------ |
| `204`                                            | Success            | Success            | Success            |
| `403` `user_not_found`                           | Already signed out | Already signed out | Already signed out |
| `403` `session_not_found`                        | Already signed out | Failure            | Failure            |
| `403` `bad_jwt`, `403` `user_banned`             | Failure            | Failure            | Failure            |
| `400` `bad_jwt`, `401` `no_authorization`, `404` | Failure            | Failure            | Failure            |
| Any other `4xx` or `5xx`, or a network failure   | Failure            | Failure            | Failure            |

The reason for each row:

- `403` `user_not_found`: the user no longer exists, and neither do its
  sessions, so nothing is left to revoke for any scope.
- `403` `session_not_found`: the current session no longer exists, so nothing is
  left to revoke for `local`, but the other sessions that `global` and `others`
  end still do. The stored session is then unusable, so an app that gets this
  failure for `global` falls back to `local` to sign out the device.
- `403` `bad_jwt` (the access token is expired, its signature cannot be
  verified, or a claim is missing or malformed) and `403` `user_banned`: the
  server rejected the token before looking at any session, so every session
  still exists. A ban does not end sessions.
- `400` `bad_jwt`: the `sub` claim is not a UUID.
- `401` `no_authorization`: the request carried no bearer token.
- `404`: the Auth server never answers it on this endpoint, so it comes from
  something in front of the server.
- Any other `4xx` or `5xx`, including the `500` the server answers when it
  cannot end the sessions: the SDK returns the server's error.
- A network failure: the SDK returns its retryable network error, so the app can
  tell an unreachable server from a refusal and retry.

### Refresh answers

When the stored access token has expired, the SDK refreshes it before the logout
request, and that refresh can fail too. On a failure the SDK sends no logout
request and returns the refresh error. Under `local`, some refresh answers mean
the session is already gone, so the SDK treats them as already signed out. What
happens to the local session on a failure is up to each scope section.

| Refresh answer                     | `local`            | `global` | `others` |
| ---------------------------------- | ------------------ | -------- | -------- |
| `400` `refresh_token_not_found`    | Already signed out | Failure  | Failure  |
| `400` `session_not_found`          | Already signed out | Failure  | Failure  |
| `400` `session_expired`            | Already signed out | Failure  | Failure  |
| `400` `refresh_token_already_used` | Failure            | Failure  | Failure  |
| `429`                              | Failure            | Failure  | Failure  |
| Any other `4xx`                    | Failure            | Failure  | Failure  |
| `5xx` or a network failure         | Failure            | Failure  | Failure  |

The reason for each row:

- `400 refresh_token_not_found`, `400 session_not_found` and
  `400 session_expired`: the session can never be refreshed again. It was
  revoked elsewhere, hit its inactivity timeout or time box, was replaced by a
  newer login under single-session-per-user, or needs an MFA step-up it can no
  longer make. Nothing is left to revoke for `local`, but the other sessions
  that `global` and `others` end may still exist, and no logout request was
  sent.
- `400 refresh_token_already_used`: with refresh token rotation disabled, the
  server leaves the session alive and fails only this request. Under `local` the
  session is therefore still left to revoke. Under `global` and `others` the
  stored refresh token is spent all the same, so the local session is removed as
  for any other `4xx`.
- `429`: Auth checks its rate limit for token refreshes before it reads the
  refresh token. The server never judged the token, so `global` and `others`
  keep the local session, as for a `5xx`.
- `5xx` or a network failure: the server never judged the refresh token, so the
  session may still be alive.

## Notes

- This spec requires Auth v2.150.0 or later, the first version that answers a
  missing session with `403 session_not_found`. Servers before v2.145.0 send no
  `error_code` on this endpoint: they answer `401` for any token they cannot
  accept and `404` for a missing user, and do not check the session. From
  v2.145.0 to v2.149.0 a missing session loads no session, so the server revokes
  every refresh token of the user whatever the scope and answers `204`. Against
  either, the response table above does not hold.
- Each SDK can define its own default scope, since the right one depends on the
  platform. Auth uses `global`, but on a mobile or cross-platform SDK signing
  out of the phone should not usually sign the user out of the web as well, so
  `local` can be the better default there.
- SDKs that hold no session (stateless server-side SDKs) implement this
  capability as the admin form, Admin Sign Out (`auth.admin.sign_out`), which
  takes the access token explicitly and keeps no local state to clear.

## Related

- [Sign-Out Reason](sign_out_reason.md): the reason carried on the sign-out
  event this capability emits.
- Subscribe to Auth Events (`auth.session.subscribe_auth_events`): the event
  stream the sign-out event is emitted on.
- Admin Sign Out (`auth.admin.sign_out`): the same server call with an
  explicitly supplied access token.
- Refresh Session (`auth.session.refresh_session`): runs before the request
  under `others` when the stored access token has expired. `global` refreshes
  the same way, but handles a rejected refresh itself.

## Tests

```gherkin
Feature: auth.session.sign_out

  # Words used in the scenarios:
  # - A device is a client with its own storage. Two devices hold two sessions of
  #   one user.
  # - "The stored access token has expired" is what the SDK reads from the stored
  #   session. The refresh token is still valid unless a step says otherwise.
  # - A logout request or a token refresh answer that is "held" is paused by the
  #   test until a later step releases it.
  # - A step that names a sign-out reason applies to SDKs that implement Sign-Out
  #   Reason (auth.session.sign_out_reason).
  # - "The session inactivity timeout" and "the refresh token reuse interval" are
  #   settings of the Auth server. A scenario that names one runs on a local stack
  #   that has that setting. A session is inactive for as long as no token refresh
  #   is sent for it.

  # The request

  # This is not true, we just updated best practices to do the opposite, but keep the "wrong" behavior for now as
  # it allows us to test updating tests.
  @id:default_scope_is_sent
  Scenario: Sign-out with no scope sends the SDK's default scope
    Given a signed-in user
    When the app signs out with no scope
    Then the logout request contains the "scope" query parameter
    And its value is the default scope of the SDK

  @id:access_token_is_bearer
  Scenario: The logout request contains the session's access token
    Given a signed-in user
    When the app signs out with scope "local"
    Then the logout request contains the access token of that session as its bearer credential

  @id:invalid_scope_is_rejected
  Scenario: An invalid scope fails before any request
    Given a signed-in user
    When the app signs out with a scope other than "local", "global" and "others"
    Then the call fails with an input validation error
    And no request is sent
    And the session is still stored

  @id:listener_throws_still_sends
  Scenario: A sign-out listener that throws does not stop the request
    Given a signed-in user
    And a sign-out event listener that throws
    When the app signs out with scope "local"
    Then the logout request is sent

  # Without a stored session

  Scenario Template: Sign-out without a stored session succeeds under <scope>
    Given no session is stored
    And an unfinished PKCE sign-in has left its code verifier in storage
    When the app signs out with scope "<scope>"
    Then the call succeeds
    And no request is sent
    And no PKCE code verifier is stored
    And the sign-out event is emitted once

    Examples:
      | id                | scope  |
      | local_no_session  | local  |
      | global_no_session | global |

  @id:others_no_session
  Scenario: Sign-out of the other sessions fails without a stored session
    Given no session is stored
    When the app signs out with scope "others"
    Then the call fails with the SDK's no-session error
    And no request is sent
    And no sign-out event is emitted

  # When the local session is removed, and what goes with it

  @id:local_removes_session_before_request
  Scenario: Local sign-out removes the session before the request
    Given a signed-in user
    And the logout request is held
    When the app starts to sign out with scope "local"
    Then no session is stored while the logout request is held
    And the sign-out event has been emitted once, with the user-initiated reason
    When the logout request is released
    Then the call succeeds
    And no further sign-out event is emitted

  @id:global_removes_session_after_answer
  Scenario: Global sign-out removes the session after the server answers
    Given a signed-in user
    And the logout request is held
    When the app starts to sign out with scope "global"
    Then the session is still stored while the logout request is held
    And no sign-out event has been emitted
    When the logout request is released
    Then the call succeeds
    And no session is stored
    And the sign-out event is emitted once, with the user-initiated reason

  @id:others_keeps_session
  Scenario: Sign-out of the other sessions leaves the local session alone
    Given a signed-in user
    When the app signs out with scope "others"
    Then the call succeeds
    And the session is still stored
    And no sign-out event is emitted

  Scenario Template: Sign-out with scope <scope> clears all stored auth state
    Given a signed-in user
    And an unfinished PKCE sign-in has left its code verifier in storage
    When the app signs out with scope "<scope>"
    Then the call succeeds
    And no session is stored
    And no PKCE code verifier is stored
    And no separately stored copy of the user object is left

    Examples:
      | id                       | scope  |
      | local_clears_auth_state  | local  |
      | global_clears_auth_state | global |

  # Logout answers a local stack can produce

  # The server answers 403 user_not_found.
  Scenario Template: A deleted user is already signed out under <scope>
    Given a signed-in user
    And the user was deleted through the admin API
    When the app signs out with scope "<scope>"
    Then the call succeeds
    And no session is stored
    And the sign-out event is emitted once

    Examples:
      | id                    | scope  |
      | local_user_not_found  | local  |
      | global_user_not_found | global |

  @id:others_user_not_found
  Scenario: Sign-out of the other sessions succeeds for a deleted user
    Given a signed-in user
    And the user was deleted through the admin API
    When the app signs out with scope "others"
    Then the call succeeds
    And the session is still stored
    And no sign-out event is emitted

  # The server answers 403 session_not_found.
  @id:local_session_not_found
  Scenario: Local sign-out succeeds when another device ended the session
    Given a user signed in on two devices
    And the second device has signed out with scope "others"
    When the first device signs out with scope "local"
    Then the call succeeds
    And no session is stored on the first device
    And the sign-out event is emitted once on the first device

  Scenario Template: Sign-out with scope <scope> fails when another device ended the session
    Given a user signed in on two devices
    And the second device has signed out with scope "others"
    When the first device signs out with scope "<scope>"
    Then the call fails with the server's error 403 session_not_found
    And the session is still stored on the first device
    And no sign-out event is emitted on the first device

    Examples:
      | id                       | scope  |
      | global_session_not_found | global |
      | others_session_not_found | others |

  @id:global_session_not_found_then_local
  Scenario: Local sign-out signs the device out after a global sign-out failed
    Given a user signed in on two devices
    And the second device has signed out with scope "others"
    And the first device has signed out with scope "global", which failed with 403 session_not_found
    When the first device signs out with scope "local"
    Then the call succeeds
    And no session is stored on the first device

  @id:local_user_banned
  Scenario: Local sign-out of a banned user fails and stays signed out
    Given a signed-in user
    And the user was banned through the admin API
    When the app signs out with scope "local"
    Then the call fails with the server's error 403 user_banned
    And no session is stored

  Scenario Template: Sign-out with scope <scope> of a banned user keeps the session
    Given a signed-in user
    And the user was banned through the admin API
    When the app signs out with scope "<scope>"
    Then the call fails with the server's error 403 user_banned
    And the session is still stored
    And no sign-out event is emitted

    Examples:
      | id                 | scope  |
      | global_user_banned | global |
      | others_user_banned | others |

  # Logout answers and failures a local stack cannot produce

  @mock
  Scenario Template: Local sign-out stays signed out when logout answers <answer>
    Given a signed-in user
    And the server answers the logout request with <answer>
    When the app signs out with scope "local"
    Then the call fails with the server's error
    And no session is stored

    Examples:
      | id                         | answer               |
      | local_403_bad_jwt          | 403 bad_jwt          |
      | local_400_bad_jwt          | 400 bad_jwt          |
      | local_401_no_authorization | 401 no_authorization |
      | local_404                  | 404                  |
      | local_500                  | 500                  |

  @mock
  Scenario Template: Sign-out with scope <scope> keeps the session when logout answers <answer>
    Given a signed-in user
    And the server answers the logout request with <answer>
    When the app signs out with scope "<scope>"
    Then the call fails with the server's error
    And the session is still stored
    And no sign-out event is emitted

    Examples: global
      | id                          | scope  | answer               |
      | global_403_bad_jwt          | global | 403 bad_jwt          |
      | global_400_bad_jwt          | global | 400 bad_jwt          |
      | global_401_no_authorization | global | 401 no_authorization |
      | global_404                  | global | 404                  |
      | global_500                  | global | 500                  |

    Examples: others
      | id                          | scope  | answer               |
      | others_403_bad_jwt          | others | 403 bad_jwt          |
      | others_400_bad_jwt          | others | 400 bad_jwt          |
      | others_401_no_authorization | others | 401 no_authorization |
      | others_404                  | others | 404                  |
      | others_500                  | others | 500                  |

  @id:local_network_failure @mock
  Scenario: Local sign-out stays signed out on a network failure
    Given a signed-in user
    And the logout request fails with a network failure
    When the app signs out with scope "local"
    Then the call fails with the SDK's retryable network error
    And no session is stored

  @mock
  Scenario Template: Sign-out with scope <scope> keeps the session on a network failure
    Given a signed-in user
    And the logout request fails with a network failure
    When the app signs out with scope "<scope>"
    Then the call fails with the SDK's retryable network error
    And the session is still stored
    And no sign-out event is emitted

    Examples:
      | id                     | scope  |
      | global_network_failure | global |
      | others_network_failure | others |

  @id:global_retry_after_failure @mock
  Scenario: A failed global sign-out can be retried
    Given a signed-in user
    And the server answers the first logout request with 500 and the second with 204
    When the app signs out with scope "global" twice
    Then the first call fails with the server's error
    And the second call succeeds
    And no session is stored

  # An expired access token: the refresh before the logout request

  @id:local_expired_token
  Scenario: Local sign-out refreshes an expired access token without storing the new session
    Given a signed-in user
    And the stored access token has expired
    When the app signs out with scope "local"
    Then the call succeeds
    And exactly one token refresh was sent
    And the logout request contained the access token from that refresh
    And no session is stored
    And the sign-out event is the only auth event emitted

  @id:global_expired_token @mock
  Scenario: Global sign-out stores the refreshed session and keeps it when logout fails
    Given a signed-in user
    And the stored access token has expired
    And the server answers the token refresh with a new session
    And the server answers the logout request with 500
    When the app signs out with scope "global"
    Then the logout request contained the access token of the new session
    And the call fails with the server's error
    And the new session is stored

  @id:others_expired_token
  Scenario: Sign-out of the other sessions refreshes an expired access token first
    Given a signed-in user
    And the stored access token has expired
    When the app signs out with scope "others"
    Then the call succeeds
    And the logout request carried the access token from a token refresh
    And the session from that refresh is stored

  # A refresh the server rejects, on a local stack.
  # The server answers 400 refresh_token_not_found.

  @id:local_refresh_token_not_found
  Scenario: Local sign-out succeeds when its refresh finds the session ended
    Given a user signed in on two devices
    And the second device has signed out with scope "others"
    And the access token stored on the first device has expired
    When the first device signs out with scope "local"
    Then the call succeeds
    And no logout request is sent
    And no session is stored on the first device

  @id:global_refresh_token_not_found
  Scenario: Global sign-out removes the session when its refresh finds the session ended
    Given a user signed in on two devices
    And the second device has signed out with scope "others"
    And the access token stored on the first device has expired
    When the first device signs out with scope "global"
    Then the call fails with the refresh error 400 refresh_token_not_found
    And no logout request is sent
    And no session is stored on the first device
    And the sign-out event is emitted once on the first device, with the user-initiated reason

  @id:others_refresh_token_not_found
  Scenario: Sign-out of the other sessions removes the session when its refresh finds it ended
    Given a user signed in on two devices
    And the second device has signed out with scope "others"
    And the access token stored on the first device has expired
    When the first device signs out with scope "others"
    Then the call fails with the refresh error 400 refresh_token_not_found
    And no logout request is sent
    And no session is stored on the first device
    And the sign-out event is emitted once on the first device, with the session-expired reason

  # A refresh the server rejects, on a local stack with a setting that differs
  # from the default. The first step of each scenario names the setting.
  # The server answers 400 session_expired.

  @id:local_refresh_session_expired
  Scenario: Local sign-out succeeds when its refresh finds the session timed out
    Given the Auth server has a session inactivity timeout
    And a signed-in user
    And the session has been inactive for longer than the timeout
    And the stored access token has expired
    When the app signs out with scope "local"
    Then the call succeeds
    And no logout request is sent
    And no session is stored

  @id:global_refresh_session_expired
  Scenario: Global sign-out removes the session when its refresh finds the session timed out
    Given the Auth server has a session inactivity timeout
    And a signed-in user
    And the session has been inactive for longer than the timeout
    And the stored access token has expired
    When the app signs out with scope "global"
    Then the call fails with the refresh error 400 session_expired
    And no logout request is sent
    And no session is stored
    And the sign-out event is emitted once, with the user-initiated reason

  @id:others_refresh_session_expired
  Scenario: Sign-out of the other sessions removes the session when its refresh finds it timed out
    Given the Auth server has a session inactivity timeout
    And a signed-in user
    And the session has been inactive for longer than the timeout
    And the stored access token has expired
    When the app signs out with scope "others"
    Then the call fails with the refresh error 400 session_expired
    And no logout request is sent
    And no session is stored
    And the sign-out event is emitted once, with the session-expired reason

  # The server answers 400 refresh_token_already_used. It accepts the refresh
  # token that came just before the current one again, so the stored refresh
  # token has to be two refreshes old.

  @id:local_refresh_token_already_used
  Scenario: Local sign-out stays signed out when its refresh token was already used
    Given the refresh token reuse interval is 0 seconds
    And a signed-in user
    And a second client has refreshed the session twice, starting from the stored refresh token
    And the stored access token has expired
    When the app signs out with scope "local"
    Then the call fails with the refresh error 400 refresh_token_already_used
    And no logout request is sent
    And no session is stored

  @id:global_refresh_token_already_used
  Scenario: Global sign-out removes the session when its refresh token was already used
    Given the refresh token reuse interval is 0 seconds
    And a signed-in user
    And a second client has refreshed the session twice, starting from the stored refresh token
    And the stored access token has expired
    When the app signs out with scope "global"
    Then the call fails with the refresh error 400 refresh_token_already_used
    And no logout request is sent
    And no session is stored
    And the sign-out event is emitted once, with the user-initiated reason

  @id:others_refresh_token_already_used
  Scenario: Sign-out of the other sessions removes the session when its refresh token was already used
    Given the refresh token reuse interval is 0 seconds
    And a signed-in user
    And a second client has refreshed the session twice, starting from the stored refresh token
    And the stored access token has expired
    When the app signs out with scope "others"
    Then the call fails with the refresh error 400 refresh_token_already_used
    And no logout request is sent
    And no session is stored
    And the sign-out event is emitted once, with the session-expired reason

  # Refresh answers and failures a local stack cannot produce. A local stack
  # applies no rate limit to a token refresh, whatever its settings, so it never
  # answers 429.

  @id:local_refresh_session_not_found @mock
  Scenario: Local sign-out succeeds when the refresh answers 400 session_not_found
    Given a signed-in user
    And the stored access token has expired
    And the server answers the token refresh with 400 session_not_found
    When the app signs out with scope "local"
    Then the call succeeds
    And no logout request is sent
    And no session is stored

  @mock
  Scenario Template: Local sign-out stays signed out when the refresh fails with <failure>
    Given a signed-in user
    And the stored access token has expired
    And the token refresh fails with <failure>
    When the app signs out with scope "local"
    Then the call fails with the refresh error
    And no logout request is sent
    And no session is stored

    Examples:
      | id                            | failure           |
      | local_refresh_429             | 429               |
      | local_refresh_500             | 500               |
      | local_refresh_network_failure | a network failure |

  @mock
  Scenario Template: Global sign-out removes the session on refresh answer <answer>
    Given a signed-in user
    And the stored access token has expired
    And the server answers the token refresh with <answer>
    When the app signs out with scope "global"
    Then the call fails with the refresh error
    And no logout request is sent
    And no session is stored
    And the sign-out event is emitted once, with the user-initiated reason

    Examples:
      | id                               | answer                |
      | global_refresh_session_not_found | 400 session_not_found |

  @mock
  Scenario Template: Sign-out of the other sessions removes the session on refresh answer <answer>
    Given a signed-in user
    And the stored access token has expired
    And the server answers the token refresh with <answer>
    When the app signs out with scope "others"
    Then the call fails with the refresh error
    And no logout request is sent
    And no session is stored
    And the sign-out event is emitted once, with the session-expired reason

    Examples:
      | id                               | answer                |
      | others_refresh_session_not_found | 400 session_not_found |

  @mock
  Scenario Template: Sign-out with scope <scope> keeps the session if the refresh fails with <failure>
    Given a signed-in user
    And the stored access token has expired
    And the token refresh fails with <failure>
    When the app signs out with scope "<scope>"
    Then the call fails with the refresh error
    And no logout request is sent
    And the session is still stored
    And no sign-out event is emitted

    Examples:
      | id                                           | scope  | failure           |
      | global_refresh_rate_limited                  | global | 429               |
      | global_refresh_500_keeps_session             | global | 500               |
      | global_refresh_network_failure_keeps_session | global | a network failure |
      | others_refresh_rate_limited                  | others | 429               |
      | others_refresh_500_keeps_session             | others | 500               |
      | others_refresh_network_failure_keeps_session | others | a network failure |

  # A token refresh that overlaps the sign-out

  Scenario Template: A token refresh in flight does not restore the session under <scope>
    Given a signed-in user
    And a token refresh is sent and its answer is held
    When the app starts to sign out with scope "<scope>"
    And the held answer is released
    Then the sign-out call succeeds
    And no session is stored

    Examples:
      | id                       | scope  |
      | local_refresh_in_flight  | local  |
      | global_refresh_in_flight | global |

  @id:global_refresh_during_logout
  Scenario: A token refresh during a global sign-out does not keep the device signed in
    Given a signed-in user
    And the logout request is held
    When the app starts to sign out with scope "global"
    And the app starts a token refresh while the logout request is held
    And the logout request is released
    Then the sign-out call succeeds
    And no session is stored
    And the sign-out event is emitted once

  # A sign-in that overlaps the sign-out

  Scenario Template: A sign-in during a global sign-out as <user> stays
    Given a signed-in user
    And the logout request is held
    When the app starts to sign out with scope "global"
    And the app starts to sign in with a password as <user> while the logout request is held
    And the logout request is released
    And every call the app started has finished
    Then the sign-out call succeeds
    And the stored session is the one the sign-in returned
    And the last event is SIGNED_IN with that session

    Examples:
      | id                                  | user          |
      | global_sign_in_other_user_in_flight | another user  |
      | global_sign_in_same_user_in_flight  | the same user |

  # A storage failure

  @id:local_storage_remove_fails
  Scenario: Local sign-out does not apply when the session cannot be removed
    Given a signed-in user
    And storage fails every removal of a session
    When the app signs out with scope "local"
    Then the call fails with an error that carries the storage error
    And no request is sent
    And the client still holds the session
    And no sign-out event is emitted

  # What the server ends

  Scenario Template: Sign-out with scope <scope> on one of two devices
    Given a user signed in on two devices
    When the first device signs out with scope "<scope>"
    Then a token refresh on the second device <second_device>

    Examples:
      | id                           | scope  | second_device |
      | local_ends_only_this_session | local  | succeeds      |
      | global_ends_every_session    | global | fails         |

  @id:others_ends_every_other_session
  Scenario: Sign-out of the other sessions ends them on the server and keeps this one
    Given a user signed in on two devices
    When the first device signs out with scope "others"
    Then a token refresh on the second device fails
    And a token refresh on the first device succeeds
```
