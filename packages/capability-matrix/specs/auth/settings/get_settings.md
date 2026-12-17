# Get Settings

## API

Spec:
[https://github.com/supabase/auth/blob/master/openapi.yaml](https://github.com/supabase/auth/blob/master/openapi.yaml)

- `GET /settings`

The API spec leaves out the `passkeys_enabled` and
`saml_private_key_next_configured` fields that the
[handler](https://github.com/supabase/auth/blob/18b398b544fc7f898ddfb0a00d5a2854b05355cb/internal/api/settings.go)
returns.

<!-- Delete the paragraph above once the settings entry in supabase/auth's openapi.yaml lists both fields. -->

## Behavior

The route authenticates no user, so the SDK sends the request whether or not it
holds a session. It does not read, wait for, or refresh a stored session before
the call, and the absence of a session is not an error. The request carries the
client's API key like every other Auth request.

The SDK does not cache the response. Every call sends one request, so a change
to the project's Auth configuration shows on the next call.

The SDK decodes `external` as a map from provider name to boolean, not as a
fixed set of fields. A provider that the service adds later reaches the app
without an SDK release, and a provider that an older service does not know is
absent from the map.

Services released before `passkeys_enabled` and
`saml_private_key_next_configured` existed leave them out of the response, so
the SDK decodes each one as absent when it is missing, not as `false`.

The SDK decodes `sms_provider` as a string, not as a closed set of providers.

## Related

- Sign In with OAuth (`auth.sign_in.sign_in_with_oauth`): available for the
  providers that `external` reports as enabled
- Sign In with SSO (`auth.sign_in.sign_in_with_sso`): available when
  `saml_enabled` is `true`
- Sign Up (`auth.sign_in.sign_up`): closed to new users when `disable_signup` is
  `true`
