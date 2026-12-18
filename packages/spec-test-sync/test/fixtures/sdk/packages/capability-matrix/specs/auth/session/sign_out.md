# Sign Out

A fixture: the shape of a spec file with tests, not the real spec.

## Tests

```gherkin
Feature: auth.session.sign_out

  @id:local_no_session
  Scenario: Local sign-out without a stored session
    Given no session is stored
    When the app signs out with scope "local"
    Then the call succeeds

  @mock
  Scenario Template: Local sign-out stays signed out on <answer>
    Given a signed-in user
    And the server answers the logout request with <answer>
    When the app signs out with scope "local"
    Then the call fails with the server's error

    Examples:
      | id        | answer |
      | local_404 | 404    |
      | local_500 | 500    |
```
