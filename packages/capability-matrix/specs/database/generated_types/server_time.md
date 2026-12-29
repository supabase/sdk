# Server Time in Typed Writes

Let the generated insert and update types set a date or time column to the
database server's current time.

## API

Spec:
[PostgreSQL Documentation: Special Date/Time Inputs](https://www.postgresql.org/docs/current/datatype-datetime.html#DATATYPE-DATETIME-SPECIAL-VALUES)

- `POST /{relation}` and `PATCH /{relation}` with the JSON string `"now"` as the
  value of a column

## Behavior

PostgREST passes a JSON string to PostgreSQL as text, and PostgreSQL reads the
text `now` as the current time when it casts it to `date`, `time`, `timetz`,
`timestamp` or `timestamptz`. The generated types therefore need no new wire
format to ask for the server's time, only a way to express `"now"` where they
otherwise accept a typed date or time value.

For every column of type `date`, `time`, `timetz`, `timestamp` or `timestamptz`,
the generated insert type and the generated update type accept a value that the
SDK sends as the JSON string `"now"`, in the same place in the body where a
client-supplied value of that column would go. The same applies to each row of a
bulk insert or upsert.

The value is a dedicated, typed form that accepts no other string. A generated
type does not widen the column to an arbitrary string to make room for it, since
that would let any string through to the service unchecked. Generated types that
already type these columns as strings accept `"now"` without change.

The SDK sends `"now"` exactly as written. It does not replace it with the
client's clock, and it does not apply the
[date and time encoding](../../client/request_configuration/date_time_encoding.md)
it applies to a client-supplied date or time value.

The generated row type, the type a read returns, is unchanged.

## Notes

PostgreSQL evaluates `now` at the start of the transaction, so every column and
every row of one request that sends `"now"` receives the same value.

A column left out of an insert gets its database default, which may also be
`now()`. Sending `"now"` is for a column without that default, and for update,
where a column left out keeps its value.

## Related

- [Insert Rows](../mutate/insert.md): the request this value is sent in
- Update Rows (`database.mutate.update`): the request this value is sent in
- [Upsert Rows](../mutate/upsert.md): the request this value is sent in
- Typed Table Queries (`database.generated_types.typed_queries`): the generated
  insert and update types this capability extends
