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

## Tests

```gherkin
Feature: auth.settings.get_settings

  @id:no_session
  Scenario: Settings without a session
    Given no session is stored
    When the app gets the settings
    Then the call succeeds
    And one "GET /settings" request is sent with the publishable key in the "apikey" header
    And "disable_signup" is false
    And "external" has "email" set to true

  @id:expired_session_not_refreshed
  Scenario: An expired stored session is not refreshed first
    Given a stored session whose access token has expired
    When the app gets the settings
    Then the call succeeds
    And no "POST /token" request is sent
    And the stored session is unchanged

  @id:no_cache
  Scenario: Every call sends a request
    When the app gets the settings twice
    Then both calls succeed
    And two "GET /settings" requests are sent

  @id:unknown_provider @mock
  Scenario: A provider the SDK does not know is kept
    Given the server answers "GET /settings" with 200 and the body of a default local stack, except that "external" also has "new_provider" set to true
    When the app gets the settings
    Then the call succeeds
    And "external" has "new_provider" set to true

  @id:missing_provider @mock
  Scenario: A provider the response leaves out is absent
    Given the server answers "GET /settings" with 200 and the body of a default local stack, except that "external" has no "zoom" key
    When the app gets the settings
    Then the call succeeds
    And "external" has no "zoom" entry

  Scenario Template: A missing <field> is absent, not false
    Given the server answers "GET /settings" with 200 and the body of a default local stack without the "<field>" key
    When the app gets the settings
    Then the call succeeds
    And "<field>" is absent

    @mock
    Examples: Fields older services leave out
      | id                                       | field                            |
      | missing_passkeys_enabled                 | passkeys_enabled                 |
      | missing_saml_private_key_next_configured | saml_private_key_next_configured |

  @id:unknown_sms_provider @mock
  Scenario: An SMS provider the SDK does not know is returned as a string
    Given the server answers "GET /settings" with 200 and the body of a default local stack, except that "sms_provider" is "new_sms_provider"
    When the app gets the settings
    Then the call succeeds
    And "sms_provider" is the string "new_sms_provider"
```
