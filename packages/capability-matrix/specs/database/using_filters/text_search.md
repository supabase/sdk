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
      | id | body                |
      | 1  | the fat cat, sat    |
      | 2  | a dog               |

  Scenario Template: Each search type sends its operator and config
    When the app searches "body" in "items" for <query> with type <type> and config "english"
    Then the result is exactly the row with "id" 1

    Examples:
      | id              | type       | query        |
      | default_type    | none       | fat & cat    |
      | plain_type      | plain      | fat cat      |
      | phrase_type     | phrase     | fat cat      |
      | websearch_type  | web search | "fat cat"    |

  @id:query_with_comma_unquoted
  Scenario: A query with a comma and parentheses is sent unchanged
    When the app searches "body" in "items" for "(cat, sat)" with type plain and no config
    Then the result is exactly the row with "id" 1
```
