# Subscribe to Postgres Changes

## API

Spec: [Realtime protocol](https://supabase.com/docs/guides/realtime/protocol)

- `phx_join` (client to server): `config.postgres_changes` lists the channel's
  bindings
- `phx_reply` to the join (server to client): `response.postgres_changes` lists
  the bindings with their ids
- `postgres_changes` (server to client): one change, as `ids` and `data`
- `system` (server to client): the outcome of creating the subscriptions

## Behavior

A binding is one `event`, an optional `schema`, an optional `table`, and an
optional `filter`, with one callback. `event` is one of `*`, `INSERT`, `UPDATE`,
and `DELETE`. [Postgres Changes Row Filter](postgres_changes_filter.md) defines
`filter`.

### Join

At subscribe, the SDK puts one object per distinct binding into
`config.postgres_changes`, in the order the app registered them. The object
carries `event`, and `schema`, `table`, and `filter` only when the app set them:
the server applies its own defaults to an absent field. Two bindings are the
same when their `event`, `schema`, `table`, and `filter` are equal. They share
one object, and every callback registered with them fires for each change. A
channel without bindings sends an empty list.

The SDK sends the same list on every rejoin of that subscription.

### Ids

The join reply's `response.postgres_changes` holds one entry per object the SDK
sent, in the same order. Each entry repeats the object's fields and adds `id`, a
JSON integer. The SDK compares entry `i` with object `i`: their `event`,
`schema`, `table`, and `filter` must be equal, where an absent field and `null`
are equal. When every entry matches, binding `i` takes the `id` of entry `i`.
The SDK maps the ids again from the reply of every rejoin.

The reply lacks a binding when it has fewer entries than the SDK sent, when an
entry differs from its object, or when it has no `postgres_changes` field while
the SDK sent at least one object. The SDK then leaves the channel, does not
rejoin it, and reports a channel error to the app. A subscribe call that waits
for the join fails with that error.

### Routing

A `postgres_changes` message carries `ids`, the ids of every binding the change
matches. The SDK calls the callback of each binding whose id is in `ids`, once
per change, even when `ids` lists the id more than once. It does not compare
`event`, `schema`, `table`, or `filter` itself: the server computes the id from
all four
([`add_id_to_postgres_changes`](https://github.com/supabase/realtime/blob/8d705a888a168101ff4e3abb2dc3fa65417491bb/lib/realtime_web/channels/realtime_channel.ex#L918-L923)).
A binding without an id gets no changes.

`data.type` is a closed set: `INSERT`, `UPDATE`, or `DELETE`. The SDK drops a
change with any other `type`.

### Payload

The callback gets:

- the event type, from `data.type`
- the schema and the table, from `data.schema` and `data.table`
- the commit timestamp, from `data.commit_timestamp`, an ISO 8601 UTC string: as
  the language's standard type for an instant, or as the string in a language
  without one
- the new record, from `data.record`, for `INSERT` and `UPDATE`
- the old record, from `data.old_record`, for `UPDATE` and `DELETE`
- the errors, from `data.errors`: a list of strings, or none when the server
  sends `null`

A payload type that has both records for every event type sets the record that
the event does not carry to an empty map. A payload type per event type has only
the records that event carries.

### Column values

`data.columns` lists the table's columns as `name` and `type`, where `type` is
the Postgres type name (`pg_type.typname`, for example `int4` or `_int4`). The
SDK decodes each value of a record by the type of the column with the same name.
A value whose column is not listed, and every `null`, stays as it is.

| Column type                                       | Value from the server                                                                                  | Value the callback gets                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `bool`                                            | `"t"` or `"f"`                                                                                         | `true` or `false`                                                         |
| `int2`, `int4`, `int8`, `oid`                     | a string of an optional sign and decimal digits                                                        | an integer                                                                |
| `float4`, `float8`, `numeric`                     | a string that is a decimal number, with an optional exponent                                           | a floating point number                                                   |
| `json`, `jsonb`                                   | a string that parses as JSON                                                                           | the parsed JSON value                                                     |
| `timestamp`                                       | a string                                                                                               | the string with its first space replaced by `T`                           |
| a name that starts with `_`, an array of the rest | a string in the [Postgres array syntax](https://www.postgresql.org/docs/current/arrays.html#ARRAYS-IO) | a list, nested per dimension, of the elements decoded by the element type |
| any other type                                    | any                                                                                                    | unchanged                                                                 |

Any other value stays as it is, including a JSON number or boolean the server
already sent typed, and a string that does not have the form in its row. In an
array, an unquoted `NULL` element is `null`, and a quoted element loses its
quotes and backslash escapes before it is decoded.

### Server errors

The server answers the join before it creates the subscriptions, so the join
reply does not show whether they exist. It then sends a `system` message whose
`extension` is `postgres_changes`: `status` `ok` when every binding streams, and
`status` `error` with a `message` when it cannot create them. One rejected
binding ends all postgres changes bindings of the channel. The SDK reports a
`status` `error` message to the app with its `message` string, and keeps the
channel joined, so broadcast and presence on it keep working. It does not rejoin
or resend: the server retries the errors that its parameters do not cause
([`handle_postgres_subscribe_error`](https://github.com/supabase/realtime/blob/8d705a888a168101ff4e3abb2dc3fa65417491bb/lib/realtime_web/channels/realtime_channel.ex#L1135-L1155)).
[Wait for Postgres Changes Confirmation](postgres_changes_wait.md) makes the
subscribe call wait for this outcome.

```mermaid
sequenceDiagram
    participant App
    participant SDK
    participant Server
    App->>SDK: subscribe with bindings
    SDK->>Server: phx_join, config.postgres_changes
    Server-->>SDK: phx_reply ok, postgres_changes with ids
    SDK->>SDK: match entry i to binding i
    Server-->>SDK: system, extension postgres_changes, status ok or error
    Server-->>SDK: postgres_changes, ids and data
    SDK->>App: callbacks of the bindings in ids, with the decoded payload
```

## Errors

- A binding added while the channel is joining or joined: the SDK raises its own
  error and does not register the binding. The server reads the bindings only
  from the join, so the binding would get no changes, and it would make the next
  rejoin's reply lack a binding.

## Notes

- The old record holds only the replica identity columns unless the table has
  `REPLICA IDENTITY FULL`, as
  [Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes#receiving-old-records)
  states.

## Related

- [Postgres Changes Row Filter](postgres_changes_filter.md): the `filter` of a
  binding
- [Multiple Postgres Changes Row Filters](postgres_changes_multiple_filters.md):
  more than one condition in one `filter`
- [Wait for Postgres Changes Confirmation](postgres_changes_wait.md): delays the
  subscribed state until the server confirms the bindings
- [Subscribe](../channel/subscribe.md): the join and rejoin that carry the
  bindings

## Tests

```gherkin
Feature: realtime.subscriptions.postgres_changes

  Background:
    Given a table "public.items" with a column "id" of type bigint as an identity primary key and a column "name" of type text
    And the table "public.items" is in the publication "supabase_realtime"
    And the table "public.items" has row level security disabled

  @id:insert_payload
  Scenario: An insert reaches an INSERT binding with the new record
    Given a channel with a binding for event "INSERT" on schema "public" and table "items"
    And the channel is subscribed
    When a row with name "a" is inserted into "public.items"
    Then the callback is called once
    And the payload has event type "INSERT", schema "public", and table "items"
    And the new record is the row's "id" as an integer and name "a"
    And the old record is empty

  @id:update_payload
  Scenario: An update with full replica identity carries both records
    Given the table "public.items" has replica identity full
    And a row with name "a" in "public.items"
    And a channel with a binding for event "UPDATE" on schema "public" and table "items"
    And the channel is subscribed
    When the row's name is updated to "b"
    Then the callback is called once with event type "UPDATE"
    And the new record has name "b"
    And the old record has name "a"

  @id:delete_payload
  Scenario: A delete carries the old record only
    Given a row with name "a" in "public.items"
    And a channel with a binding for event "DELETE" on schema "public" and table "items"
    And the channel is subscribed
    When the row is deleted
    Then the callback is called once with event type "DELETE"
    And the old record holds the row's "id"
    And the new record is empty

  @id:wildcard_event
  Scenario: A binding for every event gets all three in order
    Given a channel with a binding for event "*" on schema "public" and table "items"
    And the channel is subscribed
    When a row is inserted into "public.items", then updated, then deleted
    Then the callback is called three times, with event types "INSERT", "UPDATE", and "DELETE" in that order

  @id:route_by_event
  Scenario: A change reaches only the bindings for its event
    Given a channel with a binding A for event "INSERT" and a binding B for event "DELETE", both on schema "public" and table "items"
    And the channel is subscribed
    When a row is inserted into "public.items"
    Then the callback of binding A is called once
    And the callback of binding B is not called

  @id:route_by_table
  Scenario: A change reaches only the bindings for its table
    Given a table "public.others" with a column "id" of type bigint as an identity primary key, in the publication "supabase_realtime", with row level security disabled
    And a channel with a binding A for event "INSERT" on table "items" and a binding B for event "INSERT" on table "others", both on schema "public"
    And the channel is subscribed
    When a row is inserted into "public.items"
    Then the callback of binding A is called once
    And the callback of binding B is not called

  @id:duplicate_binding_one_entry
  Scenario: Two identical bindings share one join entry and both fire
    Given a channel with two callbacks registered for event "INSERT" on schema "public" and table "items"
    When the app subscribes to the channel
    Then the join's "config.postgres_changes" has one entry
    And the subscribe call succeeds
    When a row is inserted into "public.items"
    Then each callback is called once

  @id:reply_lacks_binding @mock
  Scenario: A join reply without the sent binding ends the subscription
    Given a channel with a binding for event "INSERT" on schema "public" and table "items"
    And the server answers the join with status "ok" and an empty "postgres_changes" list
    When the app subscribes to the channel
    Then the subscribe call fails with a channel error
    And the SDK sends "phx_leave" for the channel
    And the SDK does not rejoin the channel

  @id:server_rejects_binding
  Scenario: A binding the server cannot create is reported and the channel stays joined
    Given a channel with a binding for event "INSERT" on schema "public" and table "missing"
    When the app subscribes to the channel
    Then the subscribe call succeeds
    And the app gets an error with the "message" of the server's "system" message with extension "postgres_changes" and status "error"
    And the channel is still subscribed

  @id:binding_after_subscribe
  Scenario: Adding a binding to a subscribed channel fails
    Given a subscribed channel
    When the app adds a binding for event "INSERT" on schema "public" and table "items"
    Then the call fails with the SDK's own error
    And no message is sent

  Scenario Template: A <type> column value is decoded
    Given a table "public.typed" with a column "id" of type bigint as an identity primary key and a column "v" of type <type>
    And the table "public.typed" is in the publication "supabase_realtime"
    And the table "public.typed" has row level security disabled
    And a channel with a binding for event "INSERT" on schema "public" and table "typed"
    And the channel is subscribed
    When a row with "v" set to the SQL literal <literal> is inserted into "public.typed"
    Then the new record's "v" is <decoded>

    Examples: Column types
      | id                    | type      | literal               | decoded                                    |
      | decode_bool           | bool      | true                  | the boolean true                           |
      | decode_int8           | int8      | 9007199254740         | the integer 9007199254740                  |
      | decode_jsonb          | jsonb     | '{"a": [1, "b"]}'     | the object with "a" set to the list 1, "b" |
      | decode_jsonb_string   | jsonb     | '"12"'                | the string "12"                            |
      | decode_timestamp      | timestamp | '2024-01-02 03:04:05' | the string "2024-01-02T03:04:05"           |
      | decode_int4_array     | int4[]    | '{1,2}'               | the list of integers 1, 2                  |
      | decode_bool_array     | bool[]    | '{t,f}'               | the list of booleans true, false           |
      | decode_nested_array   | int4[]    | '{{1,2},{3,4}}'       | the list of lists 1, 2 and 3, 4            |
      | decode_text_array     | text[]    | '{"a,b",NULL}'        | the list of the string "a,b" and null      |
      | decode_text_unchanged | text      | 'NULL'                | the string "NULL"                          |
```
