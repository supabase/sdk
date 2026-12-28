# List Iceberg Tables

## API

Spec:
[https://github.com/apache/iceberg/blob/main/open-api/rest-catalog-open-api.yaml](https://github.com/apache/iceberg/blob/main/open-api/rest-catalog-open-api.yaml)

- `GET /iceberg/v1/{prefix}/namespaces/{namespace}/tables`

## Behavior

The service pages the list only when the request has `pageToken`
([listing](https://github.com/supabase/storage/blob/cb2149c/src/storage/protocols/iceberg/catalog/tenant-catalog.ts#L402-L449)).
It ignores a `pageSize` sent without `pageToken` and answers every table. So
when the app sets `pageSize` and no `pageToken`, the SDK sends `pageToken` as an
empty string, which asks for the first page. Otherwise the SDK sends `pageSize`
and `pageToken` only when the app sets them.

The SDK returns `next-page-token` to the app, which passes it as `pageToken` to
get the next page. The last page, and a response without paging, has no token:
the value is `null` or absent.

A missing namespace answers HTTP 404 with type `NoSuchNamespaceException`.

## Related

- [List Iceberg Namespaces](list_namespaces.md): no paging at all
