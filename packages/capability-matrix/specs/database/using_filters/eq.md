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

## Related

- Filter Not Equal (`database.using_filters.neq`): takes a column and follows
  the same rule
- Filter Or (`database.using_filters.or`): builds the `or` group whose key is
  never quoted
- Embed Related Rows (`database.using_modifiers.relationship_embed`): the source
  of the embedded paths that this rule quotes the last segment of
