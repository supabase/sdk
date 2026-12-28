# Filter In

## API

Spec:
[PostgREST Documentation: Horizontal Filtering](https://docs.postgrest.org/en/latest/references/api/tables_views.html#horizontal-filtering)

- `GET`, `HEAD`, `PATCH`, or `DELETE /{relation}?{column}=in.({values})`

## Behavior

**The list.** The SDK sends `in.(`, the elements separated by `,`, then `)`. An
empty list is sent as `in.()`, which matches no row. `not_in` sends `not.in.(`
with the same elements. The column key follows the
[column key rule](eq.md#behavior).

**Elements.** Each element is its operand text, as [Filter Equal](eq.md) defines
it, double-quoted when it is empty, starts or ends with whitespace, or contains
one of `,` `(` `)` `"` `\`. Inside the quotes, each `\` and `"` is preceded by a
`\`. The server reads an element up to the next `,` or `)`, drops the leading
whitespace of the first one, and reads `()` as the empty list
([handler](https://github.com/PostgREST/postgrest/blob/d6945b9a662768ec3ad1057fed3654218592945a/src/library/PostgREST/ApiRequest/QueryParams.hs#L728-L740)).

The server quotes every element itself when it builds the array it compares with
([handler](https://github.com/PostgREST/postgrest/blob/d6945b9a662768ec3ad1057fed3654218592945a/src/library/PostgREST/Query/SqlFragment.hs#L174-L181)),
so the array literal rules do not apply: the element `NULL` is sent bare and
matches the text `NULL`. A null element can never match, and the SDK rejects it
as [Filter Equal](eq.md#errors) defines.

## Related

- Filter Not In (`database.using_filters.not_in`): the same list, negated
- [Filter Or](or.md): the same quoting inside a group

## Tests

```gherkin
Feature: database.using_filters.in

  # Gherkin reads \\ in a table cell as one backslash.

  Background:
    Given a table "items" with an int column "id" and a text column "name"
    And the rows:
      | id | name   |
      | 1  | a,b    |
      | 2  | (c)    |
      | 3  | d"e\\f |
      | 4  | NULL   |
      | 5  | x      |
    And a row with "id" 6 and "name" ""
    And a row with "id" 7 and "name" " y"

  Scenario Template: A reserved element matches only the row that holds it
    When the app selects from "items" where "name" is in the list of the string <value> and the string "x"
    Then the result is exactly the rows with "id" <row> and 5

    Examples:
      | id                  | value   | row |
      | comma_is_quoted     | a,b     | 1   |
      | parens_are_quoted   | (c)     | 2   |
      | quote_is_escaped    | d"e\\f  | 3   |
      | null_string_is_text | NULL    | 4   |

  @id:empty_string_is_quoted
  Scenario: The empty string is an element, not the empty list
    When the app selects from "items" where "name" is in the list of the empty string
    Then the result is exactly the row with "id" 6

  @id:leading_whitespace_kept
  Scenario: A leading space of the first element is kept
    When the app selects from "items" where "name" is in the list of the string " y"
    Then the result is exactly the row with "id" 7

  @id:empty_list_matches_nothing
  Scenario: An empty list matches no row
    When the app selects from "items" where "name" is in an empty list
    Then the result is empty

  @id:null_element_is_rejected
  Scenario: A null element fails before any request
    When the app selects from "items" where "name" is in the list of the string "x" and a null element
    Then the call fails with the SDK's argument error
    And no request is sent
```
