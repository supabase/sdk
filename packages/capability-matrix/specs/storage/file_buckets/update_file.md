# Update File

## API

Spec: [https://supabase.github.io/storage/](https://supabase.github.io/storage/)

- `PUT /object/{bucketName}/{wildcard}`: replaces the object

## Behavior

**The request.** The SDK builds the request as [Upload File](./upload.md)
defines, with the same body, key, options, content type, and custom headers,
except for upsert. The route always writes the object whatever the key holds and
ignores `x-upsert`, so update takes no upsert option and sends no `x-upsert`
header.

**The result.** The SDK returns the result [Upload File](./upload.md) defines.
In a versioned bucket the version ID is the one the update created, not the one
it replaced.

## Related

- [Upload File](./upload.md): the request and the result this call shares
- [Bucket Versioning Status](./bucket_versioning_status.md): what happens to the
  replaced version

## Tests

```gherkin
Feature: storage.file_buckets.update_file

  # Every scenario runs against a bucket "uploads" whose policies let the
  # client insert, update and read objects. "The stored content type" is what
  # File Info (storage.file_buckets.file_info) returns for the object.

  @id:replaces_object
  Scenario: Update replaces the bytes and returns a new version
    Given the key "a.txt" holds the bytes "first", written with version id V1
    When the app updates the key "a.txt" with the bytes "second"
    Then the call succeeds
    And the result's key is "a.txt"
    And the result's full path is "uploads/a.txt"
    And the result's version id is not empty and differs from V1
    And downloading "a.txt" returns the bytes "second"

  @id:content_type
  Scenario: The content type option applies to the replacing object
    Given the key "a.bin" holds the bytes "first" stored with the content type "text/plain"
    When the app updates the key "a.bin" with the bytes "second" and the content type "image/png"
    Then the stored content type of "a.bin" is "image/png"
```
