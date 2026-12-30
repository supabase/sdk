# Date and Time Encoding

Encode a date or time value that the caller passes in as an ISO 8601 string, so
the service receives the same value whatever the device's time zone.

## API

Spec:
[PostgreSQL Documentation: Date/Time Input](https://www.postgresql.org/docs/current/datatype-datetime.html#DATATYPE-DATETIME-INPUT)

The encoding applies wherever an SDK turns a value of the language's date or
time types into text:

- PostgREST filter and range values, such as `GET /{relation}?col=gte.{value}`
- PostgREST request bodies: the rows of `POST /{relation}` and
  `PATCH /{relation}`, and the arguments of `POST /rpc/{function}`
- Realtime `postgres_changes` filters
- Edge Function query parameters and JSON request bodies

## Behavior

### Kinds of value

The encoding depends on what the value holds:

- **A point in time:** a value that is only an instant, or one that carries a
  time zone or an offset, including UTC and the device's local time zone.
- **A date and time without a zone:** a value that names a wall-clock date and
  time and no time zone.
- **A date only, or a time of day only.**

### Target type

The SDK picks the encoding by the type of the column or function argument the
value is compared with or written to:

- **`timestamptz`, `timestamp`, or an Edge Function query parameter or body:**
  the instant in UTC, ending in `Z`, as in `2026-10-22T08:30:00Z`. A date and
  time without a zone sent to a `timestamp` column keeps its wall-clock fields
  instead, without an offset and without converting to UTC, as in
  `2026-10-22T10:30:00`.
- **Type unknown:** the wall-clock date and time with its UTC offset, joined by
  a space, as in `2026-10-22 10:30:00+02:00`.
- **`date`:** the wall-clock date, as in `2026-10-22`. A value created for
  midnight on 22 October stays 22 October.
- **`time`:** the wall-clock time of day, without an offset, as in `10:30:00`.
- **`timetz`:** the wall-clock time of day with its UTC offset, as in
  `10:30:00+02:00`.

When the type is known, PostgreSQL ignores the `Z` when it reads a value for a
`timestamp` column, so a point in time is stored as its UTC date and time. That
is the value a `now()` default stores in a database whose time zone is UTC, the
default on Supabase, so rows written by the SDK and rows filled in by the
database agree, whatever the device's time zone. The unknown-type rule below
stores the wall-clock date and time instead. An Edge Function has no column type
to go by, so it receives one format whatever the device's time zone.

The type is unknown for every filter, row and function argument whose PostgreSQL
type the SDK does not have at run time. PostgreSQL reads the instant for
`timestamptz`, the wall-clock date for `date`, the wall-clock time of day for
`time`, and the wall-clock time of day with its offset for `timetz`, so one
string stores what the known-type rule stores for each of those types. The space
is what makes it so: `time` and `timetz` reject a date and time joined by `T`. A
`timestamp` column ignores the offset and stores the wall-clock date and time,
where the known-type rule stores the UTC date and time. A caller who wants the
UTC date and time there passes a point in time in UTC or uses an API that gives
the SDK the column's type.

The type is known only when the SDK has the PostgreSQL type of the column or
argument at run time, from generated code that carries it or from a typed query
builder. Generated types that exist only at compile time, or that map several
PostgreSQL types to one language type, such as `timestamp` and `timestamptz` to
one date and time type, do not make it known, so the SDK uses the unknown-type
rule. Each bound of a range is encoded on its own by the range's element type,
so a `tstzrange` bound follows the `timestamptz` rule.

### Wall clock and offset

The `date`, `time`, `timetz` and unknown-type rules take the wall-clock fields
and the offset from the value:

- A point in time that carries a time zone or an offset, including UTC, uses
  that zone.
- A point in time that is only an instant uses the device's local time zone at
  that instant.
- A date and time without a zone uses its own fields, with the offset of the
  device's local time zone at that date and time for `timetz` and the unknown
  type.

To get the instant of a date and time without a zone, for every rule that sends
a UTC instant, the SDK reads it as wall-clock time in the device's local time
zone. When a daylight saving change repeats that wall-clock time, the SDK takes
the earlier of the two offsets. When the change skips it, the SDK uses the
offset before the change, which names the same instant as moving the time
forward by the length of the gap, so `02:30` in a skipped hour is the instant of
`03:30` after the change. The `timetz` and unknown-type rules keep the value's
own fields with that offset, as in `02:30:00+01:00`, so a `time` or `timetz`
column stores the same time of day whether the type is known or not.

### Format

- A date is `YYYY-MM-DD` and a time of day is `HH:MM:SS`, joined by `T`, or by a
  space when the type is unknown.
- A year after `9999` is `+` and six digits, as in `+275760-09-13T00:00:00Z`.
  A year before `0000` is `-` and four or six digits, as in `-0001` or
  `-000001`.
- Fractional seconds follow the seconds after a `.`, with at most six digits.
  Precision finer than a microsecond is truncated, never rounded, so a value
  never moves into the next second, day or year. The SDK may write trailing
  zeros and may leave a zero fraction out with its `.`, so half a second is `.5`
  or `.500`, since the services read both as the same value and the language's
  own formatter can then write it. A test that compares a date or time value the
  SDK encoded with a string ignores trailing zeros and a zero fraction, but
  still fails a fraction of more than six digits. A string the caller passed is
  compared exactly.
- An offset is `+HH:MM` or `-HH:MM`, and `+HH:MM:SS` or `-HH:MM:SS` when it has
  a seconds part, as historical local mean time offsets do. An offset of zero is
  written `Z`.

A value that holds only a date is sent as `YYYY-MM-DD`, and one that holds only
a time of day as `HH:MM:SS`, whatever the target type, since neither has an
instant to convert. PostgreSQL places a date-only value sent to a `timestamptz`
column, and a time-only value sent to a `timetz` column, in the session's time
zone, not the device's. It rejects a date-only value sent to a `time` or
`timetz` column, and a time-only value sent to a `timestamptz`, `timestamp` or
`date` column, with SQLSTATE `22007`. The SDK sends such a value unchanged and
returns the server's error, since
[validation belongs to the service](../../../../../docs/principles.md#validation-belongs-to-the-service).

### Strings and special values

The encoding applies to the language's date and time types only. A string the
caller passes is sent unchanged.

The special values are `now`, `infinity` and `-infinity`. The caller can pass
them as strings or through a typed form the SDK offers. PostgREST and Realtime
always get them as those exact strings.

An Edge Function has no PostgreSQL type to read them. So for Edge Functions:

- A typed `infinity` or `-infinity` that the language stores as its latest or
  earliest instant is encoded as that instant.
- Any other typed special value, such as `now`, is sent as its exact string.

### Query strings

In a URL, the SDK percent-encodes the `+` of an offset as `%2B`, since a server
that decodes the query string as form data reads a bare `+` as a space, and the
space between date and time as `%20`.

## Related

- [Server Time in Typed Writes](../../database/generated_types/server_time.md):
  sends `now`, which this encoding leaves unchanged
- [Typed Table Queries](../../database/generated_types/typed_queries.md): the
  generated types, which tell the SDK the column type when they carry it at run
  time
- [Typed Function Calls](../../database/generated_types/typed_rpc.md): the
  generated types, which tell the SDK the argument type when they carry it at
  run time
- [Insert Rows](../../database/mutate/insert.md): a request body this encoding
  applies to
- [Upsert Rows](../../database/mutate/upsert.md): a request body this encoding
  applies to
- [Call Function (RPC)](../../database/query/rpc.md): function arguments this
  encoding applies to
- Postgres Changes Row Filter
  (`realtime.subscriptions.postgres_changes_filter`): a filter this encoding
  applies to
- Invoke Function (`functions.invocation.invoke`): query parameters and bodies
  this encoding applies to

## Tests

```gherkin
Feature: client.request_configuration.date_time_encoding

  Background:
    Given the device's local time zone is "Europe/Berlin"
    And a table "public.events" with a column "id" of type bigint as an identity primary key and columns "ts" of type timestamptz, "tsn" of type timestamp, "d" of type date, "t" of type time, and "ttz" of type timetz, all nullable
    And the table "public.events" has row level security disabled

  Scenario Template: A point in time written to a <type> column whose type the SDK knows
    Given the SDK knows the PostgreSQL type of each column of "public.events"
    When the app inserts a row with "<column>" set to the point in time <value> in "Europe/Berlin"
    Then the request body's "<column>" is the string "<sent>"
    And the row's "<column>" cast to text in SQL is "<stored>"

    Examples: Known types
      | id                 | type        | column | value               | sent                 | stored                 |
      | typed_timestamptz  | timestamptz | ts     | 2026-10-22 10:30:00 | 2026-10-22T08:30:00Z | 2026-10-22 08:30:00+00 |
      | typed_timestamp    | timestamp   | tsn    | 2026-10-22 10:30:00 | 2026-10-22T08:30:00Z | 2026-10-22 08:30:00    |
      | typed_date         | date        | d      | 2026-10-22 00:30:00 | 2026-10-22           | 2026-10-22             |
      | typed_time         | time        | t      | 2026-10-22 10:30:00 | 10:30:00             | 10:30:00               |
      | typed_timetz       | timetz      | ttz    | 2026-10-22 10:30:00 | 10:30:00+02:00       | 10:30:00+02            |

  Scenario Template: A point in time written to a <type> column whose type the SDK does not know
    Given the SDK does not know the PostgreSQL type of any column
    When the app inserts a row with "<column>" set to the point in time <value> in "Europe/Berlin"
    Then the request body's "<column>" is the string "<sent>"
    And the row's "<column>" cast to text in SQL is "<stored>"

    Examples: Unknown types
      | id                  | type        | column | value               | sent                      | stored                 |
      | untyped_timestamptz | timestamptz | ts     | 2026-10-22 10:30:00 | 2026-10-22 10:30:00+02:00 | 2026-10-22 08:30:00+00 |
      | untyped_timestamp   | timestamp   | tsn    | 2026-10-22 10:30:00 | 2026-10-22 10:30:00+02:00 | 2026-10-22 10:30:00    |
      | untyped_date        | date        | d      | 2026-10-22 00:30:00 | 2026-10-22 00:30:00+02:00 | 2026-10-22             |
      | untyped_time        | time        | t      | 2026-10-22 10:30:00 | 2026-10-22 10:30:00+02:00 | 10:30:00               |
      | untyped_timetz      | timetz      | ttz    | 2026-10-22 10:30:00 | 2026-10-22 10:30:00+02:00 | 10:30:00+02            |

  @id:untyped_timestamp_utc
  Scenario: A point in time in UTC written to a timestamp column whose type the SDK does not know
    Given the SDK does not know the PostgreSQL type of any column
    When the app inserts a row with "tsn" set to the point in time 2026-10-22 08:30:00 in "UTC"
    Then the request body's "tsn" is the string "2026-10-22 08:30:00Z"
    And the row's "tsn" cast to text in SQL is "2026-10-22 08:30:00"

  @id:zoneless_to_timestamp
  Scenario: A date and time without a zone keeps its fields in a timestamp column
    Given the SDK knows the PostgreSQL type of each column of "public.events"
    When the app inserts a row with "tsn" set to the date and time without a zone 2026-10-22 10:30:00
    Then the request body's "tsn" is the string "2026-10-22T10:30:00"
    And the row's "tsn" cast to text in SQL is "2026-10-22 10:30:00"

  Scenario Template: A date and time without a zone sent as an instant reads the device's zone
    Given the SDK knows the PostgreSQL type of each column of "public.events"
    When the app inserts a row with "ts" set to the date and time without a zone <value>
    Then the request body's "ts" is the string "<sent>"

    Examples: Daylight saving changes in Europe/Berlin
      | id                   | value               | sent                 |
      | zoneless_instant     | 2026-10-22 10:30:00 | 2026-10-22T08:30:00Z |
      | zoneless_repeated    | 2026-10-25 02:30:00 | 2026-10-25T00:30:00Z |
      | zoneless_skipped     | 2026-03-29 02:30:00 | 2026-03-29T01:30:00Z |

  Scenario Template: A date and time without a zone in a skipped hour written to a <type> column whose type the SDK does not know
    Given the SDK does not know the PostgreSQL type of any column
    When the app inserts a row with "<column>" set to the date and time without a zone 2026-03-29 02:30:00
    Then the request body's "<column>" is the string "2026-03-29 02:30:00+01:00"
    And the row's "<column>" cast to text in SQL is "<stored>"

    Examples: A skipped hour in Europe/Berlin
      | id                            | type        | column | stored                 |
      | zoneless_skipped_untyped      | timestamptz | ts     | 2026-03-29 01:30:00+00 |
      | zoneless_skipped_untyped_time | time        | t      | 02:30:00               |

  Scenario Template: Fractional seconds are sent
    Given the SDK knows the PostgreSQL type of each column of "public.events"
    When the app inserts a row with "ts" set to the point in time 2026-10-22 10:30:00 in "Europe/Berlin" plus <fraction> seconds
    Then the request body's "ts" is the string "<sent>"

    Examples: Fractions
      | id                | fraction | sent                     |
      | fraction_zero     | 0        | 2026-10-22T08:30:00Z     |
      | fraction_half     | 0.5      | 2026-10-22T08:30:00.5Z   |
      | fraction_quarter  | 0.25     | 2026-10-22T08:30:00.25Z  |
      | fraction_milli    | 0.001    | 2026-10-22T08:30:00.001Z |

  @id:date_only_any_target
  Scenario: A date-only value is sent as its date whatever the target type
    Given the SDK knows the PostgreSQL type of each column of "public.events"
    When the app inserts a row with "ts" set to the date-only value 2026-10-22
    Then the request body's "ts" is the string "2026-10-22"
    And the row's "ts" cast to text in SQL is "2026-10-22 00:00:00+00"

  @id:time_only
  Scenario: A time-only value is sent as its time of day
    Given the SDK knows the PostgreSQL type of each column of "public.events"
    When the app inserts a row with "t" set to the time-only value 10:30:00
    Then the request body's "t" is the string "10:30:00"
    And the row's "t" cast to text in SQL is "10:30:00"

  @id:time_only_to_timestamptz
  Scenario: A time-only value sent to a timestamptz column returns the server's error
    Given the SDK knows the PostgreSQL type of each column of "public.events"
    When the app inserts a row with "ts" set to the time-only value 10:30:00
    Then the request body's "ts" is the string "10:30:00"
    And the call fails with the server's error, with status 400 and code "22007"
    And no row is stored

  Scenario Template: A string is sent unchanged
    Given the SDK does not know the PostgreSQL type of any column
    When the app inserts a row with "ts" set to the string "<value>"
    Then the request body's "ts" is the string "<value>"

    Examples: Strings and special values
      | id               | value                     |
      | string_now       | now                       |
      | string_infinity  | infinity                  |
      | string_minus_inf | -infinity                 |
      | string_verbatim  | 2026-10-22T10:30:00+02:00 |

  @id:filter_unknown_type
  Scenario: A point in time in a filter on a column whose type the SDK does not know
    Given the SDK does not know the PostgreSQL type of any column
    And a row in "public.events" with "ts" set by SQL to '2026-10-22 08:30:00+00'
    When the app selects from "public.events" with a "gte" filter on "ts" with the point in time 2026-10-22 10:30:00 in "Europe/Berlin"
    Then the query string's "ts" value decodes to "gte.2026-10-22 10:30:00+02:00"
    And the space in that value is percent-encoded as %20
    And the plus sign in that value is percent-encoded as %2B
    And the row is returned

  @id:filter_timetz_offset
  Scenario: The plus sign of an offset in a filter is percent-encoded
    Given the SDK knows the PostgreSQL type of each column of "public.events"
    And a row in "public.events" with "ttz" set by SQL to '10:30:00+02'
    When the app selects from "public.events" with an "eq" filter on "ttz" with the point in time 2026-10-22 10:30:00 in "Europe/Berlin"
    Then the query string's "ttz" value decodes to "eq.10:30:00+02:00"
    And the plus sign in that value is percent-encoded as %2B
    And the row is returned

  @id:rpc_date_argument
  Scenario: A function argument of type date whose type the SDK knows
    Given a function "public.day_of(d date) returns date" that returns its argument
    And the SDK knows the PostgreSQL type of each argument of "public.day_of"
    When the app calls "day_of" with "d" set to the point in time 2026-10-22 00:30:00 in "Europe/Berlin"
    Then the request body's "d" is the string "2026-10-22"
    And the call returns the string "2026-10-22"

  @id:realtime_filter
  Scenario: A point in time in a Postgres changes filter
    Given the table "public.events" is in the publication "supabase_realtime"
    And a channel with a binding for event "INSERT" on schema "public" and table "events" with a "gte" filter on "ts" with the point in time 2026-10-22 10:30:00 in "Europe/Berlin"
    When the app subscribes to the channel
    Then the join's binding has the filter "ts=gte.2026-10-22 10:30:00+02:00"

  @id:function_query_parameter
  Scenario: A point in time in an Edge Function query parameter
    Given an Edge Function "echo" that answers with the query string it received
    When the app invokes "echo" with the query parameter "at" set to the point in time 2026-10-22 10:30:00 in "Europe/Berlin"
    Then the function receives "at" as "2026-10-22T08:30:00Z"

  @id:function_body
  Scenario: A point in time in an Edge Function body
    Given an Edge Function "echo" that answers with the JSON body it received
    When the app invokes "echo" with the JSON body field "at" set to the point in time 2026-10-22 10:30:00 in "Europe/Berlin"
    Then the function receives "at" as the string "2026-10-22T08:30:00Z"
```
