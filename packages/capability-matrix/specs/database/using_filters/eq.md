# Filter Equal

## API

Spec:
[PostgREST Documentation: Horizontal Filtering](https://docs.postgrest.org/en/latest/references/api/tables_views.html#horizontal-filtering)

- `GET`, `HEAD`, `PATCH`, or `DELETE /{relation}?{column}=eq.{value}`

## Behavior

**Column keys that the server reads as request options.** The server reads a
query parameter as a request option, never as a filter, when its whole key is
`select`, `columns`, or `on_conflict`, or when the last `.`-separated segment of
its key is `order`, `limit`, `offset`, `and`, or `or`
([handler](https://github.com/PostgREST/postgrest/blob/d6945b9a662768ec3ad1057fed3654218592945a/src/library/PostgREST/ApiRequest/QueryParams.hs#L188-L196)).
A filter on a column with one of those names, sent as `limit=eq.100`, is
therefore dropped without any error, and an update or delete that carries it
matches every row. The server accepts a double-quoted field name as the key of a
filter
([handler](https://github.com/PostgREST/postgrest/blob/d6945b9a662768ec3ad1057fed3654218592945a/src/library/PostgREST/ApiRequest/QueryParams.hs#L385-L389)),
and a quoted key is neither one of the whole keys nor does its last segment
equal one of the segment names, so the SDK sends the column double-quoted in
these cases:

| Column key the caller gives                                                                           | Key the SDK sends                                                                     |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| One of `select`, `columns`, `on_conflict`, `order`, `limit`, `offset`, `and`, `or`                    | The key in double quotes: `"limit"=eq.100`                                            |
| A path of embedded resources whose last segment is one of `order`, `limit`, `offset`, `and`, `or`     | The last segment in double quotes, the path before it unchanged: `plans."order"=eq.1` |
| Any other key, including an embedded path whose last segment is `select`, `columns`, or `on_conflict` | The key unchanged                                                                     |

The SDK matches the names exactly and in lower case, and it applies the rule to
the column key of every filter that takes a column: the comparison, pattern,
`is`, `in`, containment, range, full-text search, and `match` filters, a filter
negated with `not`, and the generic filter that takes an operator string. A
`match` filter applies it to each of its columns. A key that is already
double-quoted by the caller is sent unchanged.

**Keys the SDK builds itself.** A key that the SDK builds as a request option is
never quoted: `select`, `columns`, `on_conflict`, `order`, `limit`, `offset`,
the `or` and `and` groups, and their embedded forms, such as `{embed}.or`,
`{embed}.order`, and `{embed}.limit`. The server reads those as request options
on purpose.

**Inside a group.** The columns inside an `or=(...)` or `and(...)` group are not
parameter keys, so the server never reads them as request options and the SDK
sends them as the caller gave them.

**The operand.** The server reads everything after the operator and its `.` as
the operand, verbatim
([handler](https://github.com/PostgREST/postgrest/blob/d6945b9a662768ec3ad1057fed3654218592945a/src/library/PostgREST/ApiRequest/QueryParams.hs#L725-L726)),
so the SDK never quotes or escapes it: `eq."a,b"` compares the column with the
five characters `"a,b"`. The SDK percent-encodes the whole parameter value as a
query component, with `+` as `%2B`, because the server decodes a bare `+` as a
space
([handler](https://github.com/PostgREST/postgrest/blob/d6945b9a662768ec3ad1057fed3654218592945a/src/library/PostgREST/ApiRequest/QueryParams.hs#L177)).
This rule covers the operand of every filter that takes one value: the
comparison, pattern, regex, `is_distinct`, full-text search, containment, and
range filters, each also when negated with `not`. An operator and a value the
caller gives as strings are the exception: [Filter Raw](raw.md) sends them
unchanged.

The SDK turns the caller's value into the operand text by the first row of this
table that matches:

| Value the caller gives                                | Operand text                                       |
| ----------------------------------------------------- | -------------------------------------------------- |
| Null                                                  | None: the SDK raises its argument error (Errors)   |
| A full-text search query                              | The string unchanged                               |
| Any other value on a key whose last JSON step is `->` | The value as JSON text, so the string `a` is `"a"` |
| A string, including `"null"`, `"true"` and `""`       | The string unchanged                               |
| A boolean                                             | `true` or `false`                                  |
| A list                                                | The array literal defined below                    |

**Null.** The server reads the operand `null` as the text `null`, never as SQL
`NULL`
([handler](https://github.com/PostgREST/postgrest/blob/d6945b9a662768ec3ad1057fed3654218592945a/src/library/PostgREST/Query/SqlFragment.hs#L426-L431)),
so the string `"null"` and a null value would send the same request. The string
is sent as `null` and matches the text `null`, or as `"null"` on a `->` JSON
path, where it matches the JSON string `"null"` and not the JSON `null`. A null
value as the operand of any filter this section covers, or as an element of an
`in` or `not_in` list, is rejected before the wire (Errors), and the caller
filters on `NULL` with `is`. `is_distinct` with a null value is the one
exception: the SDK sends it as `not.is.null`, its exact equivalent.

**Array literals.** A list operand is sent as a Postgres array literal: `{`, the
elements separated by `,`, then `}`. A null element is the bare text `NULL`, and
a list element is a nested array literal. Any other element is its operand text
from the table above, double-quoted when it is empty, equals `NULL` in any
letter case, contains whitespace, or contains one of `,` `{` `}` `"` `\`. Inside
the quotes, each `\` and `"` is preceded by a `\`. So `["a,b", "NULL", null]` is
sent as `{"a,b","NULL",NULL}`. The same literal is the operand of the
containment filters and of the `like_all`, `like_any`, `ilike_all`, and
`ilike_any` pattern lists.

## Errors

- A null value as the operand of a filter that **The operand** covers, other
  than `is_distinct`, or as an element of an `in` or `not_in` list: the SDK
  raises its argument error, which names `is` as the filter for `NULL`, and
  sends no request. The server would read the value as the text `null`. On a
  column whose type reads that text, such as `text` or `jsonb`, it answers 200
  with the rows that hold the string or the JSON `null`, which the caller did
  not ask for. On a type that does not, such as `int` or `uuid`, it answers 400
  with code `22P02`, which does not say that the null was the cause.

## Related

- Filter Not Equal (`database.using_filters.neq`): takes a column and follows
  the same rules
- [Filter In](in.md): the list encoding, which differs from an array literal
- [Filter Contains](contains.md): the containment and range operands
- [Filter Or](or.md): the encoding inside a group
- Embed Related Rows (`database.using_modifiers.relationship_embed`): the source
  of the embedded paths that the column key rule quotes the last segment of

## Tests

```gherkin
Feature: database.using_filters.eq

  Background:
    Given a table "items" with an int column "id", a text column "name", a text[] column "tags" and a jsonb column "data"
    And the rows:
      | id | name    | tags          | data          |
      | 1  | a,b (c) | {x}           | {"k": "null"} |
      | 2  | a+b     | {y}           | {"k": null}   |
      | 3  | a b     | {z}           | {}            |
      | 4  | null    | {"a,b",NULL}  | {}            |
      | 5  | "q"     | {"NULL"}      | {}            |
    And a row with "id" 6, "name" NULL, "tags" {w} and "data" {}

  Scenario Template: A string operand matches only the row that holds it
    When the app selects from "items" where "name" equals the string <value>
    Then the result is exactly the row with "id" <row>

    Examples:
      | id                       | value   | row |
      | reserved_characters_sent | a,b (c) | 1   |
      | plus_is_not_a_space      | a+b     | 2   |
      | null_string_is_text      | null    | 4   |
      | quotes_are_not_stripped  | "q"     | 5   |

  @id:null_value_is_rejected
  Scenario: A null operand fails before any request
    When the app selects from "items" where "name" equals a null value
    Then the call fails with the SDK's argument error
    And no request is sent

  @id:list_is_quoted_array_literal
  Scenario: A list operand is sent as a quoted array literal
    When the app selects from "items" where "tags" equals the list of the string "a,b" and a null element
    Then the result is exactly the row with "id" 4

  @id:null_string_element_is_text
  Scenario: The string NULL in a list operand is text, not SQL NULL
    When the app selects from "items" where "tags" equals the list of the string "NULL"
    Then the result is exactly the row with "id" 5

  @id:json_path_null_string_is_json_string
  Scenario: The string null on a -> JSON path is the JSON string, not JSON null
    When the app selects from "items" where "data->k" equals the string "null"
    Then the result is exactly the row with "id" 1
```
