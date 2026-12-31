# Filter Not

## API

Spec:
[PostgREST Documentation: Logical Operators](https://docs.postgrest.org/en/latest/references/api/tables_views.html#logical-operators)

- `GET`, `HEAD`, `PATCH`, or
  `DELETE /{relation}?{column}=not.{operator}.{value}`

## Behavior

The SDK sends `not.` followed by the filter it negates, under that filter's
column key. When the negated filter is one the SDK builds, such as `in` or
`contains`, its operand is encoded exactly as that filter encodes it, so a
negated `in` list is `not.in.(...)` with the [Filter In](in.md) quoting. The
server accepts one `not.` only, so negating a filter the SDK builds whose value
already starts with `not.` removes that prefix instead: a negated `not_in` is
sent as `in.(...)`, and a negated `is_distinct` with a null value, which
[Filter Equal](eq.md#behavior) sends as `not.is.null`, is sent as `is.null`.
When the caller gives the operator as a string, the SDK sends `not.`, then the
operator and the value unchanged, even when the operator itself starts with
`not.`, with no quoting, escaping, or null check, as [Filter Raw](raw.md) does:
a null value is the text `null`, so the operator `is` with a null value sends
`not.is.null`. A negated group is a key, not a value: `not.or` and `not.and`, as
[Filter Or](or.md) defines.

## Related

- [Filter Equal](eq.md): the operand and the column key rule
- [Filter In](in.md): the list a negated `in` sends
- [Filter Or](or.md): negating a group
- [Filter Raw](raw.md): the operand the caller gives as text

## Tests

```gherkin
Feature: database.using_filters.not

  Background:
    Given a table "items" with an int column "id" and a text column "name"
    And the rows:
      | id | name |
      | 1  | a,b  |
      | 2  | c    |
    And a row with "id" 3 and "name" NULL

  @id:negated_in_is_quoted
  Scenario: A negated in list is quoted like an in list
    When the app selects from "items" where "name" is not in the list of the string "a,b"
    Then the result is exactly the row with "id" 2

  @id:string_operator_null_is_text
  Scenario: A null value with an operator given as a string is the text null
    When the app selects from "items" where "name" is negated with the operator "is" and a null value
    Then the result is exactly the rows with "id" 1 and 2

  @id:raw_operand_sent_unchanged
  Scenario: An operator and value given as strings are sent unchanged
    When the app selects from "items" where "name" is negated with the operator "in" and the value '("a,b")'
    Then the result is exactly the row with "id" 2
```
