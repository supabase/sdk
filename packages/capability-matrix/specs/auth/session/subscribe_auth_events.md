# Subscribe to Auth Events

Deliver every change of the client's auth state to the app, in the order the
client applied it, as an event together with the session the client holds after
the change.

This is a client-side capability. It makes no HTTP call of its own; the
operations listed below make the calls, and this file defines the event each one
produces.

## Behavior

### Events

The SDK defines these events, and no others:

- `INITIAL_SESSION`
- `SIGNED_IN`
- `SIGNED_OUT`
- `TOKEN_REFRESHED`
- `USER_UPDATED`
- `PASSWORD_RECOVERY`
- `MFA_CHALLENGE_VERIFIED`

An SDK spells and represents each event the way its language does: an enum, a
sealed type, a string constant, or a type of its own. It may expose the set as
closed, so that adding an event is a breaking change of the SDK, or as open. The
SDK does not define an event that no row of
[Event per operation](#event-per-operation) emits.

### Subscription

- A subscription receives every change the client applies after the subscribe
  call returns, whether or not the app has started reading from it. The SDK
  buffers changes for a subscription that has not read them yet and drops none.
- The first event of every subscription is `INITIAL_SESSION`, carrying the
  session the client holds, or no session. When initialization removed a stored
  session, it also carries a sign-out reason, as
  [Sign-Out Reason](sign_out_reason.md) defines, for every subscription created
  before the first change of the held session or the first sign-out with scope
  `global` or `local`, whichever comes first. The `INITIAL_SESSION` of a later
  subscription carries no reason. The SDK delivers it once client initialization
  has finished: the stored session has been read, and when it was expired, one
  refresh attempt has finished. A subscription created before initialization
  finishes receives `INITIAL_SESSION` when it finishes, before any other event.
- When that refresh attempt fails without a rejection of the refresh token (for
  example no network, or a 5xx answer), `INITIAL_SESSION` carries the expired
  stored session. When the server rejects the refresh token with one of the
  codes under [Errors](#errors), the SDK removes the stored session and
  `INITIAL_SESSION` carries no session and the session-expired reason. The SDK
  emits no `SIGNED_OUT` for that rejection: the subscription receives
  `INITIAL_SESSION` alone. The refresh rows of
  [Event per operation](#event-per-operation) apply only to refreshes that start
  after initialization finishes.
- When storage holds a session that the SDK cannot read, or that lacks data the
  SDK needs, the SDK removes it, and `INITIAL_SESSION` carries no session and
  the session-missing reason. When storage holds no session, `INITIAL_SESSION`
  carries no session and no reason.
- When storage cannot be read yet (for example a device keychain before the
  first unlock), initialization has not finished, and the SDK delivers nothing
  until storage is read.
- After `INITIAL_SESSION`, each change the client applies produces exactly one
  event, in the order the client applied the changes. The SDK persists the new
  state before it delivers the event. When storage fails to persist it, the
  change does not apply, as [A storage failure](#a-storage-failure) defines.
- An event's session is fixed when its change applies. A change that applies
  later does not alter an event the SDK has produced, whether or not it has been
  delivered.
- The session carried by an event is the one the client holds after the change.
  `SIGNED_OUT` carries no session.
- The SDK never delivers an error through a subscription. A failure that ends
  the session is delivered as `SIGNED_OUT`, or as `INITIAL_SESSION` during
  initialization, with the reason defined in
  [Sign-Out Reason](sign_out_reason.md).
- When the app ends a subscription, the SDK stops delivering to it and releases
  what it holds for it. A subscription does not keep the client alive. When the
  client is released, every subscription ends.

```mermaid
sequenceDiagram
    participant App
    participant SDK
    participant Auth as Auth service

    App->>SDK: subscribe
    Note over SDK: initialization: read the stored session
    alt stored session expired
        SDK->>Auth: refresh once
        alt refresh token rejected
            Note over SDK: remove the stored session
            SDK-->>App: INITIAL_SESSION (no session, session-expired), no SIGNED_OUT
        else refresh succeeded or failed without rejection
            SDK-->>App: INITIAL_SESSION (refreshed or expired stored session)
        end
    else stored session cannot be read
        Note over SDK: remove the stored session
        SDK-->>App: INITIAL_SESSION (no session, session-missing)
    else stored session valid
        SDK-->>App: INITIAL_SESSION (session, no reason)
    else no stored session
        SDK-->>App: INITIAL_SESSION (no session, no reason)
    end
    Note over SDK,App: every later change: one event, in order
    SDK-->>App: SIGNED_IN, TOKEN_REFRESHED, USER_UPDATED, ...
    App->>SDK: end the subscription
    Note over SDK: stop delivering, release buffers
```

### Event per operation

| Operation                                                                                                                                                    | Event                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Subscribe                                                                                                                                                    | `INITIAL_SESSION`, to the new subscription only, once initialization finishes |
| Sign up that returns a session                                                                                                                               | `SIGNED_IN`                                                                   |
| Sign up that returns no session (confirmation required)                                                                                                      | none                                                                          |
| Sign in with password, ID token, Web3, passkey, or anonymously                                                                                               | `SIGNED_IN`                                                                   |
| Exchange a PKCE code for a flow the SDK started with a password reset request                                                                                | `PASSWORD_RECOVERY`                                                           |
| Exchange a PKCE code for a flow the SDK started with an email change or link-identity request, for the user the client holds                                 | `USER_UPDATED`                                                                |
| Exchange a PKCE code for a flow the SDK started with an email change or link-identity request, while the client holds another user or none                   | `SIGNED_IN`                                                                   |
| Detect a session in a redirect URL whose `type` is `recovery`                                                                                                | `PASSWORD_RECOVERY`                                                           |
| Detect a session in a redirect URL whose `type` is `email_change`, for the user the client holds                                                             | `USER_UPDATED`                                                                |
| Detect a session in a redirect URL whose `type` is `email_change`, while the client holds another user or none                                               | `SIGNED_IN`                                                                   |
| Exchange a PKCE code for any other flow, or detect a session in any other redirect URL                                                                       | `SIGNED_IN`                                                                   |
| Verify an OTP of type `recovery`                                                                                                                             | `PASSWORD_RECOVERY`                                                           |
| Verify an OTP of type `email_change` or `phone_change` that returns a session for the user the client holds                                                  | `USER_UPDATED`                                                                |
| Verify an OTP of type `email_change` or `phone_change` that returns a session while the client holds another user or none                                    | `SIGNED_IN`                                                                   |
| Verify an OTP of any other type that returns a session                                                                                                       | `SIGNED_IN`                                                                   |
| Verify an OTP that returns no session                                                                                                                        | none                                                                          |
| Set a session from an access token and a refresh token                                                                                                       | `SIGNED_IN`, once, even when setting it refreshed the session                 |
| A refresh of the stored session's refresh token, scheduled or on demand, that succeeds                                                                       | `TOKEN_REFRESHED`                                                             |
| A refresh of the stored session's refresh token that fails without a rejection of the refresh token                                                          | none                                                                          |
| A refresh of the stored session's refresh token rejected with a code under [Errors](#errors), while the held access token has more than 30 s left            | none                                                                          |
| A refresh of the stored session's refresh token rejected with a code under [Errors](#errors), while the held access token has 30 s or less left              | `SIGNED_OUT`                                                                  |
| A refresh of a refresh token the app supplies, other than the stored session's, that succeeds for the stored session's user                                  | `TOKEN_REFRESHED`                                                             |
| A refresh of a refresh token the app supplies, other than the stored session's, that succeeds for another user or with no stored session                     | `SIGNED_IN`                                                                   |
| A refresh of a refresh token the app supplies, other than the stored session's, that fails                                                                   | none                                                                          |
| A refresh another capability runs without reading or writing the stored session                                                                              | none                                                                          |
| A refresh whose answer the SDK discards, under [A refresh that overlaps another change](#a-refresh-that-overlaps-another-change)                             | none                                                                          |
| Update the user, while the client holds a session of that user when the answer arrives                                                                       | `USER_UPDATED`                                                                |
| Update the user, while the client holds another user or none when the answer arrives                                                                         | none                                                                          |
| Link an identity with an ID token                                                                                                                            | `USER_UPDATED`                                                                |
| Unlink an identity                                                                                                                                           | none                                                                          |
| Verify an MFA challenge or an MFA recovery code                                                                                                              | `MFA_CHALLENGE_VERIFIED`                                                      |
| An MFA verification or an identity link whose answer the SDK discards, under [Another answer that overlaps a change](#another-answer-that-overlaps-a-change) | none                                                                          |
| Sign out with scope `global` or `local`                                                                                                                      | `SIGNED_OUT`                                                                  |
| Sign out with scope `global`, when the session it used was replaced by another sign-in or removed before the logout answer arrived                           | none                                                                          |
| Any operation whose change storage fails to persist, after initialization finishes                                                                           | none                                                                          |
| Sign out with scope `others`                                                                                                                                 | none                                                                          |

Detecting a session in a recovery redirect produces `PASSWORD_RECOVERY` alone,
not `SIGNED_IN` followed by `PASSWORD_RECOVERY`.

A PKCE redirect carries only a `code`, not a `type`. So when the SDK starts a
PKCE flow, it stores the flow's purpose with its code verifier, and the exchange
reads that purpose to choose the event.

```mermaid
flowchart TD
    R[Refresh rejected with a code under Errors] --> I{Did it run during initialization?}
    I -- yes --> I1[INITIAL_SESSION with no session and session-expired, no SIGNED_OUT]
    I -- no --> H{Did no other change of the held session apply while it ran?}
    H -- no --> D[No event, the held session stays]
    H -- yes --> T{Does the held access token have 30 s or less left?}
    T -- yes --> S[SIGNED_OUT with a sign-out reason]
    T -- no --> N[No event, the session stays]
```

### A refresh that overlaps another change

A refresh that starts after initialization finishes applies its answer only when
no other change of the held session applied while it ran. A change of the held
session is a step that stores a session with another refresh token, or removes
the held session: a sign-in, a sign-up or verification that returns a session,
setting a session, a code exchange, an MFA verification, a sign-out with scope
`global` or `local`, and a refresh by another client that shares the same
storage. A step that keeps the refresh token, such as an update of the user, is
not a change. Neither is a step that stores nothing, such as a sign-up that
returns no session or a sign-out with scope `others`. A change counts even when
a later one brings the client back to the state the refresh started from: a
refresh that started with no session, during which the app signed in and then
signed out, still discards its answer. When another change applied, the SDK
discards the answer:

- After a success, the SDK stores nothing and emits no event. The session the
  client holds stays, and so does the event its change produced.
- After a rejection with a code under [Errors](#errors), the SDK removes nothing
  and emits no event, whatever time the held access token has left.
- The call that ran the refresh fails: a refresh the app called, or an operation
  that refreshes first, such as a sign-out with scope `global` or `others`.
  After a success it fails with the session-changed error: an error of the SDK's
  own, not the server's error type, that tells the app the session changed while
  the request ran. After a rejection it fails with the server's error.

The comparison and the write of the answer are one step: no other change of the
held session applies between them. SDKs that serialize session operations behind
a lock meet this by running both under it. An SDK that runs the whole refresh,
request included, before it starts another change of the held session never sees
an overlap: the refresh applies its answer and emits its event, and the next
change then replaces the session. The refreshes this rule does not cover are
those that never write the stored session, such as the one
[Sign Out](sign_out.md) runs under scope `local` to authenticate a revocation.

### Another answer that overlaps a change

Every session the client holds comes from one sign-in. A refresh of the held
session, an MFA verification, and an identity link with an ID token keep the
sign-in the held session comes from. Every other step that stores a session
starts a new sign-in, also for the same user.

An answer to a call that the SDK authorized with the held session's access token
can arrive after that session was replaced or removed:

- An MFA verification or an identity link with an ID token applies its answer
  only while the client holds a session from the same sign-in as the one the
  call used. A refresh that applied meanwhile does not stop it. Otherwise the
  SDK stores nothing, emits no event, and the call fails with the
  session-changed error.
- An update of the user applies its answer only while the client holds a session
  of the user in the answer. The SDK then stores that user in the session the
  client holds when the answer arrives, and keeps that session's tokens.
  Otherwise the SDK stores nothing and emits no event. The call returns the
  updated user in both cases, because the server has applied the update.
- [Sign Out](sign_out.md) defines the logout answer under scope `global`.

As for a refresh, the comparison and the write are one step.

### A storage failure

When storage fails to write a session or to remove it, the change does not
apply: the client holds the session it held before, the SDK emits no event, and
the call that made the change fails with an error that carries the storage
error. When a server error caused the removal, such as a rejected refresh, the
call fails with the server's error instead. A scheduled refresh has no call to
fail, so a later refresh tries again with the refresh token the client still
holds.

Initialization is the exception, because every subscription waits for it. When
storage fails to remove a session that initialization rejects, initialization
finishes all the same: the client holds no session, and `INITIAL_SESSION`
carries no session and the reason of the removal. When storage fails to write
the session that the refresh during initialization returned, `INITIAL_SESSION`
carries the expired stored session.

## Errors

- A rejected refresh: a `400` answer to a refresh with one of these codes, which
  means the server judged the refresh token and refused it. The SDK applies the
  refresh rows of the table above.
  - `refresh_token_not_found`
  - `refresh_token_already_used`
  - `session_not_found`
  - `session_expired`
  - `user_banned`
  - `validation_failed`

  Any other answer to a refresh is a failure without a rejection. The one
  exception is the refresh that [Sign Out](sign_out.md) runs before
  `POST /logout` under `global` or `others`: there any `4xx` (other than 429)
  ends the session and emits `SIGNED_OUT`, with the reason Sign Out defines per
  scope, unless another change of the held session applied while it ran. When
  Refresh Session (`auth.session.refresh_session`) defines this list, it takes
  the list over, and this file links to it.

- `session_not_found` or `user_not_found` (`403`) on any call the SDK authorized
  with the held session's access token, other than `POST /logout`: the SDK
  removes that session and emits `SIGNED_OUT`, but only while it still holds the
  session the call used. A session signed in after the call went out stays.
  [Sign Out](sign_out.md) defines the answers to `POST /logout`.

## Related

- [Sign-Out Reason](sign_out_reason.md): the reason carried by `SIGNED_OUT` and
  `INITIAL_SESSION`
- Sign Out (`auth.session.sign_out`): produces the `SIGNED_OUT` with a
  user-initiated reason
- Refresh Session (`auth.session.refresh_session`): produces `TOKEN_REFRESHED`,
  and `SIGNED_OUT` on a rejected expired session

## Tests

```gherkin
Feature: auth.session.subscribe_auth_events

  # A token refresh that overlaps another change of the held session

  Scenario Template: A token refresh that overlaps the app <change> never replaces the newer session
    Given a user signed in with a password
    And the app starts a token refresh and its answer is held
    When the app <change>
    And the held answer is released
    And every call the app started has finished
    Then the stored session is the one the app's last call returned
    And the last event is SIGNED_IN with that session
    And the refresh call either succeeded with its TOKEN_REFRESHED event before that SIGNED_IN, or failed with the session-changed error and emitted no TOKEN_REFRESHED event

    Examples:
      | id                                 | change                                                                                  |
      | refresh_after_sign_in_other_user   | starts to sign in with a password as another user                                       |
      | refresh_after_sign_in_same_user    | starts to sign in with a password again as the same user                                |
      | refresh_after_set_session          | starts to set a session from another user's access token and refresh token              |

  # Another answer that overlaps a change of the held session.
  # An answer that is "held" is paused by the test until a later step releases it.

  @id:mfa_verify_after_sign_in
  Scenario: An MFA verification that overlaps a sign-in never replaces the newer session
    Given a user signed in with a password, with a verified TOTP factor and an open challenge for it
    And the app starts to verify the challenge with a valid code and the answer is held
    When the app starts to sign in with a password as another user
    And the held answer is released
    And every call the app started has finished
    Then the stored session is the one the sign-in returned
    And the last event is SIGNED_IN with that session
    And the verify call either succeeded with its MFA_CHALLENGE_VERIFIED event before that SIGNED_IN, or failed with the session-changed error and emitted no MFA_CHALLENGE_VERIFIED event

  @id:mfa_verify_after_sign_out
  Scenario: An MFA verification that overlaps a sign-out does not sign the user back in
    Given a user signed in with a password, with a verified TOTP factor and an open challenge for it
    And the app starts to verify the challenge with a valid code and the answer is held
    When the app starts to sign out with scope "local"
    And the held answer is released
    And every call the app started has finished
    Then no session is stored
    And the last event is SIGNED_OUT

  @id:mfa_verify_during_refresh
  Scenario: A token refresh does not discard an MFA verification
    Given a user signed in with a password, with a verified TOTP factor and an open challenge for it
    And the app starts to verify the challenge with a valid code and the answer is held
    When the app starts a token refresh
    And the held answer is released
    And every call the app started has finished
    Then the verify call succeeds
    And MFA_CHALLENGE_VERIFIED is emitted once

  @id:user_update_after_sign_in_other_user
  Scenario: A user update that overlaps a sign-in as another user leaves the newer session alone
    Given a user signed in with a password
    And the app starts to update the user's metadata and the answer is held
    When the app starts to sign in with a password as another user
    And the held answer is released
    And every call the app started has finished
    Then the update call returns the first user with the new metadata
    And the stored session is the one the sign-in returned, with the other user
    And the last event is SIGNED_IN with that session

  @id:user_update_after_sign_out
  Scenario: A user update that overlaps a sign-out does not sign the user back in
    Given a user signed in with a password
    And the app starts to update the user's metadata and the answer is held
    When the app starts to sign out with scope "local"
    And the held answer is released
    And every call the app started has finished
    Then the update call returns the user with the new metadata
    And no session is stored
    And the last event is SIGNED_OUT

  # A storage failure

  @id:storage_write_fails_on_sign_in
  Scenario: A sign-in whose session cannot be stored does not apply
    Given no session is stored
    And a subscription that has received INITIAL_SESSION
    And storage fails every write of a session
    When the app signs in with a password
    Then the call fails with an error that carries the storage error
    And the client holds no session
    And no further event is emitted

  @id:storage_remove_fails_on_initialization
  Scenario: Initialization finishes when an unreadable session cannot be removed
    Given storage holds a session that the SDK cannot read
    And storage fails every removal of a session
    When the app creates a client and subscribes
    Then the first event is INITIAL_SESSION with no session and the session-missing reason
    And the client holds no session

  # How long INITIAL_SESSION carries a reason

  @id:initial_reason_for_every_subscription
  Scenario: Every subscription gets the reason until the session changes
    Given storage holds a session that the SDK cannot read
    When the app creates a client and subscribes twice, the second time after the first subscription received INITIAL_SESSION
    Then both subscriptions receive INITIAL_SESSION with no session and the session-missing reason

  Scenario Template: The reason ends when the app <action>
    Given storage holds a session that the SDK cannot read
    And the app has created a client and received INITIAL_SESSION with the session-missing reason
    When the app <action>
    And the app subscribes again
    Then the new subscription receives INITIAL_SESSION with no session and no reason

    Examples:
      | id                                 | action                                                            |
      | initial_reason_ends_after_sign_in  | signs in with a password and then signs out with scope "local"    |
      | initial_reason_ends_after_sign_out | signs out with scope "local"                                      |
```
