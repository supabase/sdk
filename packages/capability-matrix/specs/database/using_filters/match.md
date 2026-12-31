# Filter Match Object

## API

Spec:
[PostgREST Documentation: Horizontal Filtering](https://docs.postgrest.org/en/latest/references/api/tables_views.html#horizontal-filtering)

- `GET`, `HEAD`, `PATCH`, or `DELETE /{relation}?{column}=eq.{value}&...`

## Behavior

The SDK sends one `eq` filter per entry of the map, as its own query parameter,
with the column key and the operand encoded as [Filter Equal](eq.md) defines,
and a null value rejected as [Filter Equal](eq.md#errors) defines. The
parameters are combined with AND, so their order does not matter.

## Related

- [Filter Equal](eq.md): each entry is one equal filter

## Tests

```gherkin
Feature: database.using_filters.match

  Background:
    Given a table "items" with an int column "id", a text column "name" and a text column "kind"
    And the rows:
      | id | name | kind |
      | 1  | a,b  | x    |
      | 2  | a,b  | y    |
      | 3  | c    | x    |

  @id:each_entry_is_an_eq
  Scenario: Every entry must match
    When the app selects from "items" matching "name" "a,b" and "kind" "x"
    Then the result is exactly the row with "id" 1

  @id:null_value_is_rejected
  Scenario: A null value fails before any request
    When the app selects from "items" matching "name" "a,b" and "kind" null
    Then the call fails with the SDK's argument error
    And no request is sent
```
