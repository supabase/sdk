# MFA Get Authenticator Assurance Level

Report the session's current and next authenticator assurance level (AAL), and
the methods used to sign in.

## API

Spec:
[https://github.com/supabase/auth/blob/master/openapi.yaml](https://github.com/supabase/auth/blob/master/openapi.yaml)

- `GET /user`

## Behavior

The SDK decodes the current access token locally, without verifying its
signature, and reads two claims:

- `aal` gives `currentLevel`, `aal1` or `aal2`. An unknown value is returned as
  sent. A token without `aal` yields no current level.
- `amr` gives `currentAuthenticationMethods`, a list of `{method, timestamp}`
  entries. An entry may also be a bare string, as a custom access token hook can
  emit; the SDK turns it into `{method: <string>, timestamp: <token's iat>}`. A
  token without `amr` yields an empty list.

`nextLevel` is `aal2` when the user has at least one verified factor, and
otherwise equals `currentLevel`. The SDK reads the factors from a fresh
`GET /user`, sent with the current access token, the same request as
[List Factors](list_factors.md). It does not read the user cached in the stored
session, because the cache goes stale after an enroll or verify on another
device. The call does not update the stored session.

An application compares the two levels to decide whether to prompt for a second
factor: `currentLevel` is `aal1` and `nextLevel` is `aal2`.

## Prerequisites

A stored session. When there is none, the SDK must signal the missing session,
either as a session-missing error or as absent levels (no `currentLevel`, no
`nextLevel`, an empty method list). It must not report a level.

## Errors

- A token that is not three base64url segments carrying a JSON header and a JSON
  payload is a malformed-token error: the SDK reports no level and sends no
  request. The SDK reads the claims before it can report a level, so it fails
  here instead of waiting for the server's 403 `bad_jwt`.
- A non-2xx answer from `GET /user` (for example `bad_jwt` or
  `session_not_found`) is returned as the server error.

## Notes

- The signature is not checked, so the result is advisory for UI flow.
  Authorization decisions belong to the server.

## Related

- [MFA Verify](verify.md): raises the session to `aal2`
- [MFA List Factors](list_factors.md): the factor list behind `nextLevel`
- [Get Claims](../session/get_claims.md): verified access to the same token
  claims
