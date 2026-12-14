# Create Signed URL

## API

Spec: [https://supabase.github.io/storage/](https://supabase.github.io/storage/)

- `POST /object/sign/{bucketName}/{wildcard}`: one signed URL

## Behavior

**The server returns a path.** `signedURL` in the response is the path of the
signed URL relative to the storage URL, with the query that carries the token,
for example `/object/sign/avatars/folder/what%3F.png?token=…`. The SDK returns
the storage URL the client was configured with, without a trailing `/`, followed
by that path. It never parses the path into a bucket and a key, never rebuilds
it from the key the caller passed, and never decodes it.

**Characters the path holds raw.** The server puts the key in the path with
every `?` encoded as `%3F` and every other character as it is, so a key with a
space holds a raw space, which a URL cannot. In the part of `signedURL` before
its first `?`, the SDK percent-encodes every character that RFC 3986 does not
allow in a path, that is, every character other than an unreserved character, a
sub-delimiter, `:`, `@`, `/`, and `%`, as the uppercase percent-encoded bytes of
its UTF-8 encoding. It keeps every `%` as it is, so an escape the server put in
the path, such as `%3F`, is never encoded a second time. Over the characters an
object key can hold
([`VALID_OBJECT_KEY`](https://github.com/supabase/storage/blob/master/src/storage/limits.ts)),
this changes only a space, to `%20`.

**The query.** The part of `signedURL` after its first `?` is the query the
server returned, and the SDK keeps it as it is: it never decodes, re-encodes, or
reorders it. The options the SDK adds go after it, each preceded by `&`, in this
order:

- `download`: when the caller asks for the file to be downloaded, `download=`
  with an empty value to keep the object's name, or `download={name}` with the
  file name the caller gives
- `cacheNonce`: `cacheNonce={nonce}`, when the caller passes a nonce

Each added value is percent-encoded byte by byte over its UTF-8 encoding, every
byte other than an RFC 3986 unreserved character as `%` and two uppercase
hexadecimal digits, so a value never holds a raw `+`, `&`, or space. Without
these options the URL ends with the server's query.

## Related

- [Create Signed URLs](./create_signed_urls.md): the batch variant, which builds
  each URL by this rule
- [Create Signed Upload URL](./create_signed_upload_url.md): builds the upload
  URL by this rule
- [Access Bucket](./access_bucket.md): how the SDK encodes the key in the
  request path of this call
- URL Cache Invalidation Nonce (`storage.file_buckets.url_cache_nonce`): the
  `cacheNonce` option
- Download with Image Transform
  (`storage.file_buckets.download_with_transform`): a request with a
  transformation is answered with a `/render/image/sign/` path, which the SDK
  uses as it uses any other
