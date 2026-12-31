# Call Function (RPC)

Invoke a database function via the PostgREST RPC interface.

## API

Spec:
[PostgREST Documentation: Functions as RPC](https://docs.postgrest.org/en/latest/references/api/functions.html)

- `POST /rpc/{function}` with the arguments as a JSON object body
- `GET /rpc/{function}` with each argument as a query parameter
- `HEAD /rpc/{function}` with each argument as a query parameter, for a
  count-only call

## Behavior

A call is sent as `POST`, with the arguments as the JSON body, unless the caller
asks for a read-only call on that call. The SDK never switches a call to `GET`
on its own: not from the volatility the function declares, not because every
argument can reach the function as a query parameter, and not to make the call
retryable. Generated function calls (`database.generated_types.typed_rpc`)
follow the same rule, whatever volatility the generated types record for the
function. The SDK does switch a read-only call to `POST` on its own when any
argument cannot reach the function as a query parameter, as listed below.

The SDK leaves the choice of `GET` to the caller because a `GET` changes what
the call observes and where its arguments travel:

- PostgREST runs a `GET` in a read-only transaction whatever the function's
  volatility
  ([Access Mode on Functions](https://docs.postgrest.org/en/latest/references/transactions.html#access-mode-on-functions)),
  so a `VOLATILE` function that writes answers HTTP 405 with code `25006` over
  `GET` and succeeds over `POST`.
- The Supabase API load balancer sends `GET` requests to read replicas
  ([Read Replicas](https://supabase.com/docs/guides/platform/read-replicas)), so
  a `GET` sent right after a write can read a replica that has not applied the
  write yet.
- The arguments of a `GET` are part of the URL, which access logs and proxies
  record.

A read-only call is sent as `GET`, with each argument as a query parameter named
after the argument. Sent that way it is retried like any other `GET` (see
[Automatic Retry with Backoff](../configuration/auto_retry.md)).

A read-only call is sent as `POST` instead, the same request a call without the
option sends, when any argument cannot reach the function as a query parameter:

- Its name is one PostgREST reads as an option of the request: `select`
  ([Vertical Filtering](https://docs.postgrest.org/en/latest/references/api/tables_views.html#vertical-filtering)),
  `columns`
  ([Specifying Columns](https://docs.postgrest.org/en/latest/references/api/tables_views.html#specify-columns)),
  `on_conflict`
  ([On Conflict](https://docs.postgrest.org/en/latest/references/api/tables_views.html#on-conflict)),
  `order`
  ([Ordering](https://docs.postgrest.org/en/latest/references/api/tables_views.html#ordering)),
  `limit` and `offset`
  ([Limits and Pagination](https://docs.postgrest.org/en/latest/references/api/pagination_count.html#limits-and-pagination)),
  or `and` and `or`
  ([Logical Operators](https://docs.postgrest.org/en/latest/references/api/tables_views.html#logical-operators)).
- Its name contains a `.`, which PostgREST reads as the path of an embedded
  resource
  ([Embedded Filters](https://docs.postgrest.org/en/latest/references/api/resource_embedding.html#embedded-filters)).
- Its value is `null`, which a query parameter can only carry as the text
  `null`.
- Its value is a JSON array or object. As a query parameter it travels as text
  whose form depends on the parameter's type, which the SDK does not know: an
  array parameter such as `int[]` takes an array literal such as `{1,2}`, while
  a `json` or `jsonb` parameter takes JSON text such as `[1,2]`. A `POST` body
  needs neither, since PostgREST converts each JSON value to the type of its
  parameter.
- Its value, written as a query parameter, starts with `not.`, or starts like a
  filter: one of the operators `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `like`,
  `ilike`, `match`, `imatch`, `cs`, `cd`, `ov`, `sl`, `sr`, `nxl`, `nxr`, `adj`,
  `in`, `is`, `isdistinct`, `fts`, `plfts`, `phfts`, `wfts`, optionally followed
  by a parenthesised modifier such as `(english)` or `(any)`, then a `.`
  ([Operators](https://docs.postgrest.org/en/latest/references/api/tables_views.html#operators),
  [Operator Modifiers](https://docs.postgrest.org/en/latest/references/api/tables_views.html#operator-modifiers)).
  PostgREST parses such a parameter as a filter on the result rather than
  passing it to the function
  ([Table-Valued Functions](https://docs.postgrest.org/en/latest/references/api/functions.html#table-valued-functions)).
  Over `GET` the argument is then lost, so a function without a default for it
  answers HTTP 404 with code `PGRST202` and one with a default runs with the
  default. When the rest of the value is not a valid filter, as in
  `not.available`, the request fails instead, with HTTP 400 and code `PGRST100`.

Argument values are runtime data, so for a read-only call a value that cannot
travel as a query parameter changes the method rather than failing the call. A
call sent as `POST` this way is not retried. The read-only option asks for a
`GET` and does not prevent the function from writing: over `POST`, PostgREST
runs the call in a read-only transaction only when the function is declared
`STABLE` or `IMMUTABLE`
([Access Mode on Functions](https://docs.postgrest.org/en/latest/references/transactions.html#access-mode-on-functions)).

A count-only call, one that reads the row count and no rows, is sent as `HEAD`,
read-only or not. A `HEAD` has no body, so each argument travels as a query
parameter, as in a read-only call sent as `GET`, and PostgREST runs it in a
read-only transaction
([Access Mode on Functions](https://docs.postgrest.org/en/latest/references/transactions.html#access-mode-on-functions)).
It has no `POST` fallback: over `POST`, a `VOLATILE` function runs in a
transaction that can write, which a count-only call does not ask for. A count
asked for on a call that also reads its rows is not count-only: it keeps the
call's method and adds the count to it.

```mermaid
flowchart TD
  A["rpc call"] --> B{"Count-only?"}
  B -- yes --> C{"Every argument fits<br/>a query parameter?"}
  C -- yes --> D["HEAD, arguments in the query"]
  C -- no --> E["Argument error, nothing sent"]
  B -- no --> F{"Read-only?"}
  F -- no --> G["POST, arguments in the body"]
  F -- yes --> H{"Every argument fits<br/>a query parameter?"}
  H -- yes --> I["GET, arguments in the query"]
  H -- no --> G
```

## Errors

- A count-only call with an argument that cannot reach the function as a query
  parameter, as listed above, is rejected before any request is sent, as the
  SDK's own argument error. A `HEAD` has no body to carry the argument, and a
  `POST` would let a `VOLATILE` function write.
- A read-only or count-only call whose arguments are not a JSON object of named
  arguments, such as the whole body a function with a single unnamed `json` or
  `jsonb` parameter takes, is rejected before any request is sent, as the SDK's
  own argument error. A query string carries only named arguments, so such a
  body has no `GET` or `HEAD` form.

## Related

- [Automatic Retry with Backoff](../configuration/auto_retry.md): retries a
  read-only call sent as `GET` and a count-only call sent as `HEAD`, never a
  call sent as `POST`
- Typed Function Calls (`database.generated_types.typed_rpc`): follows the
  method rule above
