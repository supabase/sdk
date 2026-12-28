# Filter Or

## API

Spec:
[PostgREST Documentation: Logical Operators](https://docs.postgrest.org/en/latest/references/api/tables_views.html#logical-operators)

- `GET`, `HEAD`, `PATCH`, or `DELETE /{relation}?or=({filters})`

## Behavior

**The key.** The SDK sends the group under the key `or`, or `not.or` when it is
negated. With a referenced table, the key is the table's embed path followed by
`.or`, such as `instruments.or`, and the group filters the rows of that embedded
resource instead of the top-level ones.

**A group the caller writes.** When the caller gives the filters as a string,
the SDK sends `(`, the string unchanged, then `)`. It neither quotes nor escapes
anything inside: nested `and(...)` and `or(...)` groups, `not.` prefixes,
columns, and values are the caller's.

**A group the SDK builds.** When the SDK builds the group from filters the
caller gives as values, each filter is `{column}.{operator}.{operand}`,
separated by `,`, and a nested group is `and(...)` or `or(...)`, prefixed with
`not.` when negated. The column is sent as the caller gave it, since a column
inside a group is not a parameter key (see [Filter Equal](eq.md#behavior)). The
operand text is the one [Filter Equal](eq.md#behavior) defines. Inside a group,
the server reads an operand up to the next `,` or `)`, unless it is
double-quoted or is an array literal
([handler](https://github.com/PostgREST/postgrest/blob/d6945b9a662768ec3ad1057fed3654218592945a/src/library/PostgREST/ApiRequest/QueryParams.hs#L887-L895)),
so the SDK quotes each operand, and each element of an `in` list, by the
[Filter In](in.md#behavior) element rule, and also quotes an operand that starts
with `{`. A null operand is rejected as [Filter Equal](eq.md#errors) defines.

## Related

- [Filter Equal](eq.md): the operand text and the column key rule
- [Filter In](in.md): the quoting rule a group uses
- [Filter Not](not.md): negating one filter instead of a group
- Embed Related Rows (`database.using_modifiers.relationship_embed`): the embed
  paths a referenced table names

## Tests

```gherkin
Feature: database.using_filters.or

  Background:
    Given a table "items" with an int column "id" and a text column "name"
    And the rows:
      | id | name |
      | 1  | a,b  |
      | 2  | c    |
      | 3  | d    |

  @id:caller_string_sent_unchanged
  Scenario: A group the caller writes is sent unchanged
    When the app selects from "items" with the or filter string 'name.eq."a,b",name.eq.c'
    Then the result is exactly the rows with "id" 1 and 2

  # built_operand_is_quoted applies to SDKs that build a group from filter values.

  @id:built_operand_is_quoted
  Scenario: An operand the SDK builds into a group is quoted
    When the app selects from "items" where "name" equals "a,b" or "name" equals "c"
    Then the result is exactly the rows with "id" 1 and 2
```
