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

### Target type

The SDK picks the encoding by the type of the column or function argument the
value is compared with or written to:

- **`timestamptz`, or an Edge Function query parameter or body:** the instant in
  UTC, ending in `Z`, as in `2026-10-22T08:30:00Z`. A function has no column
  type to go by, so it receives one format whatever the device's time zone.
- **`timestamp`:** the wall-clock date and time, without an offset and without
  converting to UTC, as in `2026-10-22T10:30:00`.
- **`date`:** the wall-clock date, as in `2026-10-22`. A value created for
  midnight on 22 October stays 22 October.
- **`time`:** the wall-clock time of day, without an offset, as in `10:30:00`.
- **`timetz`:** the wall-clock time of day with its UTC offset, as in
  `10:30:00+02:00`.
- **Type unknown:** the wall-clock date and time with its UTC offset, joined by
  a space instead of `T`, as in `2026-10-22 10:30:00+02:00`. This is the case
  for every filter, row and function argument sent to the database without
  generated types. PostgreSQL reads the instant from it for `timestamptz`, the
  time of day and offset for `timetz`, and ignores the offset, and the date
  where it does not belong, for `timestamp`, `date` and `time`, so one string is
  correct for every type. The space is what makes it so: `time` and `timetz`
  reject a date and time joined by `T`.

The type is known when the SDK has it from generated types or a typed query
builder. Each bound of a range is encoded on its own by the range's element
type, so a `tstzrange` bound follows the `timestamptz` rule.

### Wall clock and offset

The wall-clock fields and the offset come from the value:

- A value that carries a time zone or an offset, including UTC, uses that zone.
  A UTC value sent to a `timestamp` column keeps its UTC fields.
- A value that is only an instant uses the device's local time zone at that
  instant.
- A date and time without a zone is read as wall-clock time in the device's
  local time zone. When a daylight saving change repeats that wall-clock time,
  the SDK takes the earlier of the two offsets. When the change skips it, the
  SDK moves the time forward by the length of the gap and uses the offset after
  the change, so `02:30` in a skipped hour becomes `03:30`.

### Format

- A date is `YYYY-MM-DD` and a time of day is `HH:MM:SS`, joined by `T`, or by a
  space when the type is unknown.
- Fractional seconds follow the seconds after a `.`, with at most six digits.
  Precision finer than a microsecond is truncated, never rounded, so a value
  never moves into the next second, day or year. Trailing zeros are removed, so
  half a second is `.5`, and a zero fraction is left out with its `.`.
- An offset is `+HH:MM` or `-HH:MM`, and `+HH:MM:SS` or `-HH:MM:SS` when it has
  a seconds part, as historical local mean time offsets do. An offset of zero is
  written `Z`.

A value that holds only a date is sent as `YYYY-MM-DD`, and one that holds only
a time of day as `HH:MM:SS`, whatever the target type, since neither has an
instant to convert. PostgreSQL places such a value sent to a `timestamptz` or
`timetz` column in the session's time zone, not the device's.

### Strings and special values

The encoding applies to the language's date and time types only. A string the
caller passes is sent unchanged. The special values `now`, `infinity` and
`-infinity`, whether the caller passes them as strings or through a typed form
the SDK offers, are sent as those exact strings and are never converted.

### Query strings

In a URL, the SDK percent-encodes the `+` of an offset as `%2B`, since a server
that decodes the query string as form data reads a bare `+` as a space, and the
space between date and time as `%20`.

## Related

- [Server Time in Typed Writes](../../database/generated_types/server_time.md):
  sends `now`, which this encoding leaves unchanged
- [Typed Table Queries](../../database/generated_types/typed_queries.md): the
  generated types that tell the SDK the column type
- [Typed Function Calls](../../database/generated_types/typed_rpc.md): the
  generated types that tell the SDK the function argument type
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
