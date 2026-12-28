# Upload File

## API

Spec: [https://supabase.github.io/storage/](https://supabase.github.io/storage/)

- `POST /object/{bucketName}/{wildcard}`: creates the object

The API spec does not list the request headers the route reads. They come from
the handler:
[https://github.com/supabase/storage/blob/master/src/storage/uploader.ts](https://github.com/supabase/storage/blob/master/src/storage/uploader.ts).

## Behavior

**One request, raw body.** The SDK sends the file as the raw body of one
request, never as `multipart/form-data`. It accepts the file in the forms its
platform idiomatically uses for bytes, a stream, and a file on disk. When its
HTTP stack can send a streamed request body, it sends a stream without reading
it into memory first. It never switches to
[Resumable Upload](./resumable_upload.md) on its own, whatever the size of the
file.

**The key.** The SDK encodes the bucket ID and the key into the path as
[Access Bucket](./access_bucket.md) defines. It sends the key exactly as the
caller passed it and never trims, collapses, or adds a `/`.

**Options.** Each option the caller sets becomes one request header. An option
the caller leaves unset sends no header, so the service applies its own default.

| Option           | Header             | Value                                                                                                                                              |
| ---------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| content type     | `Content-Type`     | the value as given                                                                                                                                 |
| cache control    | `Cache-Control`    | `max-age={seconds}` for a number of seconds, or for a string of decimal digits only. Any other string is sent as given                             |
| metadata         | `x-metadata`       | the JSON object serialized as UTF-8, then encoded in base64 with padding ([RFC 4648, section 4](https://www.rfc-editor.org/rfc/rfc4648#section-4)) |
| content encoding | `Content-Encoding` | the value as given. The SDK sends the body bytes as they are and does not compress them                                                            |
| upsert           | `x-upsert`         | `true` or `false`                                                                                                                                  |

**Content type.** Without a content type option the SDK sends the media type the
body carries itself, when the platform's file or blob type holds a non-empty
one. Otherwise the request has no `Content-Type` header. The SDK never derives a
content type from the key or from a file name. An SDK whose HTTP stack adds its
own `Content-Type` for the body's type, such as `text/plain` for a string, sends
`application/octet-stream` in its place, which is the type the server stores for
a request without the header.

**Custom headers.** Headers the caller passes for the call are sent on the
request. Each one replaces any header of the same name, compared
case-insensitively, that the SDK set from an option or from the client.

**The result.** The response body holds `Key`, the bucket ID and the key joined
with `/`, and, when the server sends them, `Id` and `version`. The SDK returns
the key as the caller passed it, `Key` as the full path, `Id` as the object ID,
and `version` as the version ID the version-specific calls take. `Id` or
`version` missing from the body leaves that field of the result empty and is not
an error.

**An existing key.** Without upsert, an upload to a key that holds an object is
answered with HTTP 400 and a body whose `statusCode` is `409`, `code` is
`KeyAlreadyExists`, and `message` is `The resource already exists`. The SDK
raises it as the storage error with that code and status, as
[Download File as Stream](./download_as_stream.md) defines under non-2xx
responses. It does not retry the call and does not fall back to
[Update File](./update_file.md).

## Errors

- `KeyAlreadyExists`: see "An existing key" above.
- A check before the wire: metadata is accepted only as a JSON object the SDK
  serializes itself, never as caller-supplied text, and any other value is
  rejected as the SDK's own argument error before any request is sent. The
  server answers an `x-metadata` value it cannot decode as base64 JSON with
  success and stores the object without `user_metadata`, so the check is the
  only thing that keeps the caller's metadata from being lost silently.

## Notes

- Browser HTTP stacks send a streamed request body only in some browsers, and
  only over HTTP/2. A browser SDK reads a stream into memory before it sends it
  when the browser cannot stream it. That is compliant, since a caller with a
  file too large for memory uses [Resumable Upload](./resumable_upload.md).

## Related

- [Access Bucket](./access_bucket.md): how the bucket ID and the key are encoded
  in the path
- [Update File](./update_file.md): the same request, sent to replace an object
- [Resumable Upload](./resumable_upload.md): the chunked upload the caller
  chooses for large files, with the same content type rule and the same error
  for an existing key
- [Transfer Progress](./transfer_progress.md): progress reporting for this
  upload
- Upload with Custom Metadata (`storage.file_buckets.upload_with_metadata`): the
  metadata, cache control, and content type options above
- Upload with Signed URL (`storage.file_buckets.upload_with_signed_url`): the
  same upload, authorized by a signed upload token

## Tests

```gherkin
Feature: storage.file_buckets.upload

  # Every scenario runs against a bucket "uploads" whose policies let the
  # client insert, update and read objects. "The stored content type",
  # "the stored cache control" and "the stored metadata" are what File Info
  # (storage.file_buckets.file_info) returns for the object.

  @id:returns_path_id_and_version
  Scenario: A successful upload returns the key, the full path, the id and the version
    When the app uploads the bytes "hello" to the key "folder/a.txt"
    Then the call succeeds
    And the result's key is "folder/a.txt"
    And the result's full path is "uploads/folder/a.txt"
    And the result's object id is not empty
    And the result's version id is not empty
    And downloading "folder/a.txt" returns the bytes "hello"

  @id:key_is_encoded_not_trimmed
  Scenario: A key with reserved characters reaches the server unchanged
    When the app uploads the bytes "hello" to the key "reports/what? Q1+&.txt"
    Then the call succeeds
    And the result's full path is "uploads/reports/what? Q1+&.txt"
    And listing the folder "reports" returns the name "what? Q1+&.txt"

  @id:existing_key_without_upsert
  Scenario: Uploading to an existing key without upsert fails with KeyAlreadyExists
    Given the key "a.txt" holds the bytes "first"
    When the app uploads the bytes "second" to the key "a.txt" without upsert
    Then the call fails with the storage error with code "KeyAlreadyExists" and status "409"
    And downloading "a.txt" returns the bytes "first"

  @id:upsert_overwrites
  Scenario: Upsert replaces an existing object
    Given the key "a.txt" holds the bytes "first"
    When the app uploads the bytes "second" to the key "a.txt" with upsert
    Then the call succeeds
    And downloading "a.txt" returns the bytes "second"

  @id:no_content_type
  Scenario: Bytes uploaded without a content type are stored as application/octet-stream
    When the app uploads the bytes "hello" to the key "a.png" without a content type
    Then the stored content type of "a.png" is "application/octet-stream"

  @id:content_type
  Scenario: The content type option is stored as given
    When the app uploads the bytes "hello" to the key "a.bin" with the content type "image/png"
    Then the stored content type of "a.bin" is "image/png"

  Scenario Template: The cache control option is sent as <stored>
    When the app uploads the bytes "hello" to the key "a.txt" with the cache control <option>
    Then the stored cache control of "a.txt" is "<stored>"

    Examples:
      | id                     | option     | stored        |
      | cache_control_seconds  | "3600"     | max-age=3600  |
      | cache_control_verbatim | "no-store" | no-store      |
      | cache_control_unset    | unset      | no-cache      |

  @id:metadata
  Scenario: The metadata option is stored as the object's user metadata
    When the app uploads the bytes "hello" to the key "a.txt" with the metadata {"owner": "ana", "ünïcode": "✓"}
    Then the stored metadata of "a.txt" is {"owner": "ana", "ünïcode": "✓"}

  @id:custom_header_replaces_option
  Scenario: A custom header replaces the header an option sets
    When the app uploads the bytes "hello" to the key "a.txt" with the content type "text/plain" and the custom header "content-type: text/csv"
    Then the stored content type of "a.txt" is "text/csv"
```
