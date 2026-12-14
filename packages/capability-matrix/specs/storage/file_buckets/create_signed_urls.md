# Create Signed URLs (batch)

## API

Spec: [https://supabase.github.io/storage/](https://supabase.github.io/storage/)

- `POST /object/sign/{bucketName}`: one signed URL per key

## Behavior

**Each URL is built like a single one.** The SDK builds the URL of each entry
from its `signedURL` exactly as [Create Signed URL](./create_signed_url.md)
defines, with the same `download` and `cacheNonce` options appended to every
entry. An entry whose `signedURL` is `null` has no URL.

**Keys travel in the body.** The keys go in the `paths` array of the request
body as the caller passed them. They are not part of a URL, so the SDK does not
percent-encode them as [Access Bucket](./access_bucket.md) defines for request
paths.

## Related

- [Create Signed URL](./create_signed_url.md): how each URL is built
- [Access Bucket](./access_bucket.md): how the SDK encodes the bucket ID in the
  request path of this call
