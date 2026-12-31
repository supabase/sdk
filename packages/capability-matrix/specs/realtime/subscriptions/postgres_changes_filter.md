# Postgres Changes Row Filter

## API

Spec: [Realtime protocol](https://supabase.com/docs/guides/realtime/protocol)

- `phx_join` (client to server): the `filter` field of an object in
  `config.postgres_changes`

## Behavior

The app passes a filter as one string, `column=operator.value`. The SDK sends
the string unchanged as the binding's `filter` and does not parse or check it:
the server parses it
([`parse_subscription_params`](https://github.com/supabase/realtime/blob/8d705a888a168101ff4e3abb2dc3fa65417491bb/lib/extensions/postgres_cdc_rls/subscriptions.ex#L362))
and rejects a filter it cannot read, as
[Subscribe to Postgres Changes](postgres_changes.md#server-errors) defines.

The filter is part of the binding, so two bindings that differ only in their
filter strings are two bindings, even when the filters match the same rows.

### Building a filter from values

An SDK that also builds the string from a column, an operator, and typed values
produces this form, so that the server reads back the values the app passed:

- The operator is one of `eq`, `neq`, `lt`, `lte`, `gt`, `gte`, `in`, `like`,
  `ilike`, `is`, `match`, `imatch`, and `isdistinct`. A negated condition puts
  `not.` before the operator.
- A value is written as its text: `true` and `false` for booleans. A text that
  contains `,`, `(`, `)`, `"`, or `\`, or that starts or ends with whitespace,
  is wrapped in `"`, with each `\` and `"` in it escaped by a `\`.
- The value of `in` is `(` followed by the values, each written as above and
  separated by `,`, followed by `)`. The server reads it as a Postgres array, so
  a text that is empty, contains `{` or `}`, or equals `null` in any letter case
  is also wrapped in `"`.
- The value of `is` is one of `null`, `true`, `false`, and `unknown`, never
  quoted. `is` is the only operator that takes a null value.

## Related

- [Subscribe to Postgres Changes](postgres_changes.md): the binding the filter
  belongs to
- [Multiple Postgres Changes Row Filters](postgres_changes_multiple_filters.md):
  more than one condition in one filter string

## Tests

```gherkin
Feature: realtime.subscriptions.postgres_changes_filter

  Background:
    Given a table "public.items" with a column "id" of type bigint as an identity primary key and a column "name" of type text
    And the table "public.items" is in the publication "supabase_realtime"
    And the table "public.items" has row level security disabled

  @id:filter_sent_unchanged
  Scenario: The filter string goes into the join unchanged
    Given a channel with a binding for event "INSERT" on schema "public" and table "items" with filter "name=eq.a b"
    When the app subscribes to the channel
    Then the join's "config.postgres_changes" entry has filter "name=eq.a b"

  Scenario Template: The filter string <filter> delivers only matching rows
    Given a channel with a binding for event "INSERT" on schema "public" and table "items" with the filter string <filter>
    And the channel got the server's "system" message with extension "postgres_changes" and status "ok"
    When rows with names "a", "b", "a,b", and "c" are inserted into "public.items" in that order
    Then the callback is called with the rows named <delivered>, in that order

    Examples: Operators
      | id               | filter        | delivered       |
      | filter_eq        | name=eq.a     | "a"             |
      | filter_not_eq    | name=not.eq.a | "b", "a,b", "c" |
      | filter_in        | name=in.(a,c) | "a", "c"        |
      | filter_quoted_eq | name=eq."a,b" | "a,b"           |

  @id:filter_rejected_by_server
  Scenario: The server's rejection of a filter reaches the app
    Given a channel with a binding for event "INSERT" on schema "public" and table "items" with filter "name=foo.a"
    When the app subscribes to the channel
    Then the join's "config.postgres_changes" entry has filter "name=foo.a"
    And the app gets an error whose message starts with "Error parsing `filter` params"
```
