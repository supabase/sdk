# Filter Raw

## API

Spec:
[PostgREST Documentation: Horizontal Filtering](https://docs.postgrest.org/en/latest/references/api/tables_views.html#horizontal-filtering)

- `GET`, `HEAD`, `PATCH`, or `DELETE /{relation}?{column}={operator}.{value}`

## Behavior

The raw filter is the escape hatch with no encoding. The SDK sends
`{operator}.{value}` under the column key, with the operator and the value
unchanged: it does not quote, escape, or build a list or a literal from them,
and it does not reject a null or the text `null`. The caller writes the value in
the form the operator reads, such as `("a,b",c)` for `in`. The column key still
follows the [column key rule](eq.md#behavior), and the parameter value is
percent-encoded as [Filter Equal](eq.md#behavior) defines.

## Related

- [Filter Equal](eq.md): the column key rule and the percent-encoding
- [Filter In](in.md): the quoting a raw `in` value has to follow

## Tests

```gherkin
Feature: database.using_filters.raw

  Background:
    Given a table "items" with an int column "id" and a text column "name"
    And the rows:
      | id | name |
      | 1  | a,b  |
      | 2  | c    |
      | 3  | d    |

  @id:value_sent_unchanged
  Scenario: The value is sent as the caller wrote it
    When the app selects from "items" with the raw filter on "name" with operator "in" and value '("a,b",c)'
    Then the request carries the filter value 'in.("a,b",c)' unchanged
    And the result is exactly the rows with "id" 1 and 2
```
