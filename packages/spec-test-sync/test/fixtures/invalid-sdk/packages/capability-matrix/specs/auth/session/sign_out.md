# Sign Out

A fixture: a scenario with no id, which the test checker rejects.

## Tests

```gherkin
Feature: auth.session.sign_out

  Scenario: Local sign-out without a stored session
    Given no session is stored
    When the app signs out with scope "local"
    Then the call succeeds
```
