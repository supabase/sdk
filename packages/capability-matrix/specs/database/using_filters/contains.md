# Filter Contains

## API

Spec:
[PostgREST Documentation: Horizontal Filtering](https://docs.postgrest.org/en/latest/references/api/tables_views.html#horizontal-filtering)

- `GET`, `HEAD`, `PATCH`, or `DELETE /{relation}?{column}=cs.{value}`

## Behavior

**The operand.** The operand is one value, sent unquoted as
[Filter Equal](eq.md#behavior) defines, in the form the column type reads:

| Value the caller gives                    | Operand                                             |
| ----------------------------------------- | --------------------------------------------------- |
| A list                                    | The [array literal](eq.md#behavior): `cs.{a,"b c"}` |
| A map                                     | Its JSON text: `cs.{"a":1}`                         |
| A string, such as a range literal `[1,5)` | The string unchanged                                |

`contained_by` (`cd`) and `overlaps` (`ov`) send their operand the same way.

**Ranges.** The range filters (`sl`, `sr`, `nxl`, `nxr`, `adj`) and a range
operand of the containment filters send a Postgres range literal. A literal the
caller gives as a string is sent unchanged. When the SDK builds the literal from
separate bounds, a null bound is sent empty, which Postgres reads as unbounded,
and any other bound is double-quoted when it is empty, contains whitespace, or
contains one of `,` `(` `)` `[` `]` `"` `\`, with each `\` and `"` inside the
quotes preceded by a `\`.

## Related

- Filter Contained By (`database.using_filters.contained_by`): the same operand
- Filter Overlaps (`database.using_filters.overlaps`): the same operand
- Filter Range Greater Than (`database.using_filters.range_gt`) and the other
  range filters: the range literal

## Tests

```gherkin
Feature: database.using_filters.contains

  Background:
    Given a table "items" with an int column "id", a text[] column "tags" and a jsonb column "data"
    And the rows:
      | id | tags            | data           |
      | 1  | {"a,b",c}       | {"k": "v"}     |
      | 2  | {a,b}           | {"k": "w"}     |
      | 3  | {"NULL"}        | {}             |
      | 4  | {"x y","{z}"}   | {}             |

  @id:comma_element_stays_one
  Scenario: An element with a comma is one element
    When the app selects from "items" where "tags" contains the list of the string "a,b"
    Then the result is exactly the row with "id" 1

  @id:null_string_element_is_text
  Scenario: The string NULL is text, not SQL NULL
    When the app selects from "items" where "tags" contains the list of the string "NULL"
    Then the result is exactly the row with "id" 3

  @id:space_and_braces_are_quoted
  Scenario: Elements with a space or braces are quoted
    When the app selects from "items" where "tags" contains the list of the strings "x y" and "{z}"
    Then the result is exactly the row with "id" 4

  @id:map_is_json
  Scenario: A map operand is sent as JSON
    When the app selects from "items" where "data" contains the map with "k" set to "v"
    Then the result is exactly the row with "id" 1
```
