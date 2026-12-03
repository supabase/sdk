# Access Bucket

## Behavior

**Bucket IDs and object keys in URL paths.** Every URL the SDK builds whose path
carries a bucket ID or an object key builds that part of the path the same way.
The bucket ID is one segment. The key is split at every `/`, and each part is
one segment. Each segment is percent-encoded byte by byte over its UTF-8
encoding: every byte other than an RFC 3986 unreserved character (`A` to `Z`,
`a` to `z`, `0` to `9`, `-`, `.`, `_`, and `~`) becomes `%` followed by two
uppercase hexadecimal digits. The segments are joined with `/`. The key
`reports/what? Q1.pdf` in the bucket `my files` becomes
`my%20files/reports/what%3F%20Q1.pdf`. The server decodes each segment, so it
reads the bucket ID and the key the caller passed, and a `?` in a key never ends
the path.

**The key is never decoded first.** The SDK encodes the key the caller passes as
it is. A `%` in it is sent as `%25`, never read as the start of an escape. A
leading, trailing, or doubled `/` gives an empty segment, which the SDK keeps.

**Where the rule applies.** The rule applies to every path parameter that holds
a bucket ID or an object key, on the object, bucket, image transformation, and
signed upload routes alike, and to the public URLs the SDK builds without a
request. It does not apply to keys sent in a request body, which are not part of
a URL, or to the signed URLs the server returns, which
[Create Signed URL](./create_signed_url.md) covers.

## Errors

- A bucket ID or a key segment that is `.` or `..` is rejected before any
  request is sent, as the SDK's own argument error and never as the storage
  error type. Percent-encoding leaves `.` as it is, and HTTP clients and proxies
  remove dot segments from a path
  ([RFC 3986, section 5.2.4](https://www.rfc-editor.org/rfc/rfc3986#section-5.2.4)),
  some of them also when the dots are encoded as `%2E`. The key `a/../b.png`
  would reach the server as `b.png`, and the call would read, overwrite, or
  delete another object than the one the caller named, with a success status.
  The server accepts `.` and `..` as bucket names, but such a bucket cannot be
  reached through every HTTP stack, so the check rejects them too and the same
  call fails the same way on every platform.

## Related

- [Create Signed URL](./create_signed_url.md): how the SDK uses a signed URL the
  server returns, which already holds the encoded key
- Get Public URL (`storage.file_buckets.get_public_url`): the public URL is
  built by this rule
- Upload with Signed URL (`storage.file_buckets.upload_with_signed_url`): the
  key in the signed upload path is encoded by this rule
