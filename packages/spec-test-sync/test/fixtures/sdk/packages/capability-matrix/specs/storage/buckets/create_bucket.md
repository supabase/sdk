# Create Bucket

A fixture: a spec file of a second area.

## Tests

```gherkin
Feature: storage.buckets.create_bucket

  @id:creates_a_private_bucket
  Scenario: A new bucket is private
    Given a signed-in user
    When the app creates a bucket
    Then the bucket is private
```
