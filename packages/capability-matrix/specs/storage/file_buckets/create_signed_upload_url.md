# Create Signed Upload URL

## API

Spec: [https://supabase.github.io/storage/](https://supabase.github.io/storage/)

- `POST /object/upload/sign/{bucketName}/{wildcard}`: a signed upload URL

## Behavior

**The URL.** `url` in the response is the path of the signed upload URL with the
query that carries the token. The SDK builds the full URL from it exactly as
[Create Signed URL](./create_signed_url.md) defines, without the `download` and
`cacheNonce` options.

**The token.** The token the SDK returns is the value of the `token` parameter
in the query of `url`, percent-decoded. The SDK reads it from the URL and not
from the `token` field of the body, which servers older than
[storage#461](https://github.com/supabase/storage/pull/461) do not send.

## Errors

- A `url` whose query has no `token` parameter is answered with HTTP 200, so no
  server error code applies. The SDK raises its own error that says the response
  carried no token, and returns no URL.

## Related

- [Create Signed URL](./create_signed_url.md): how the URL is built
- [Access Bucket](./access_bucket.md): how the SDK encodes the key in the
  request path of this call
- Upload with Signed URL (`storage.file_buckets.upload_with_signed_url`): uses
  the token this call returns
