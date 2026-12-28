# Filter Full-Text Search

## API

Spec:
[PostgREST Documentation: Full-Text Search](https://docs.postgrest.org/en/latest/references/api/tables_views.html#full-text-search)

- `GET`, `HEAD`, `PATCH`, or
  `DELETE /{relation}?{column}={operator}({config}).{query}`

## Behavior

The search type picks the operator:

| Search type | Operator | Postgres function      |
| ----------- | -------- | ---------------------- |
| None        | `fts`    | `to_tsquery`           |
| Plain       | `plfts`  | `plainto_tsquery`      |
| Phrase      | `phfts`  | `phraseto_tsquery`     |
| Web search  | `wfts`   | `websearch_to_tsquery` |

With a config, the SDK sends it in parentheses right after the operator, such as
`wfts(english).cat dog`. Without a config, it sends no parentheses. The config
and the query are sent unchanged: the query is a single-value operand, as
[Filter Equal](eq.md#behavior) defines, and the server accepts only letters,
digits, `_`, `$`, and spaces in a config
([handler](https://github.com/PostgREST/postgrest/blob/d6945b9a662768ec3ad1057fed3654218592945a/src/library/PostgREST/ApiRequest/QueryParams.hs#L708-L717)),
so a config has nothing to quote. A config with any other character, such as
`pg_catalog.english`, is answered with 400 and code `PGRST100`, and the SDK
returns that error.

## Related

- [Filter Equal](eq.md): the operand and the column key rule

## Tests

```gherkin
Feature: database.using_filters.text_search

  Background:
    Given a table "items" with an int column "id" and a text column "body"
    And the rows:
      | id | body           |
      | 1  | the fat cat    |
      | 2  | a fat rat      |
      | 3  | the cat is fat |
      | 4  | one cat fat    |

  Scenario Template: Each search type sends its own operator and the config
    When the app searches "body" in "items" for <query> with type <type> and config "english"
    Then the result is exactly the rows with "id" <rows>

    Examples:
      | id             | type       | query           | rows    |
      | default_type   | none       | fat & !rat      | 1, 3, 4 |
      | plain_type     | plain      | fat rat         | 2       |
      | phrase_type    | phrase     | cat fat         | 4       |
      | websearch_type | web search | "fat cat" -rat  | 1       |

  @id:query_sent_unquoted
  Scenario: A query with a comma is sent without added quotes
    When the app searches "body" in "items" for "fat, -rat" with type web search and config "english"
    Then the result is exactly the rows with "id" 1, 3 and 4
```
