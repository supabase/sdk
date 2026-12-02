# Trace Origination

When the application has no active trace, an SDK originates a
[W3C Trace Context](https://www.w3.org/TR/trace-context/) `traceparent` for
every HTTP request it sends to a Supabase host, so the Supabase logs of every
request carry a trace id, also in an application without a tracer.

## Behavior

### Origination

A request to one of the hosts that
[Distributed Trace Context Propagation](trace_propagation.md#hosts) lists, for
which the application's active trace context is absent or has no `traceparent`,
gets one the SDK originates:

```
traceparent: 00-<trace-id>-<parent-id>-00
```

- `trace-id` is 16 bytes and `parent-id` is 8 bytes from a cryptographically
  secure random source, written as 32 and 16 lowercase hexadecimal digits. A
  value of all zeros is drawn again.
- `trace-flags` is `00`, not sampled. The SDK creates no span for an originated
  trace and exports nothing to a collector, so nothing downstream treats the
  request as sampled.
- The SDK sends no `tracestate` or `baggage` with an originated trace.
- An active `traceparent` that the SDK does not send because it is not valid is
  not replaced by an originated one.
- A request that already carries a `traceparent` header, matched
  case-insensitively, keeps it and gets no originated one.

Each request gets a trace of its own, except that the attempts of a retried
request share one: every attempt carries the trace id of the first and a
`parent-id` of its own. A request the SDK sends on its own account, such as a
session refresh before the request that needed it, is a request of its own with
its own trace, even when it is retried inside another request's attempt.

Origination is on by default, and a client setting turns it off. With
origination off, the SDK still forwards an active trace, and a request without
one carries no trace headers.

### Browsers

In a browser, a `traceparent` is not a
[CORS-safelisted request header](https://fetch.spec.whatwg.org/#cors-safelisted-request-header),
so a cross-origin request that carries one is preceded by a preflight. An Edge
Function answers that preflight itself, and fails it when its
`Access-Control-Allow-Headers` does not list `traceparent`, as described in the
[Edge Functions CORS guide](https://supabase.com/docs/guides/functions/cors). So
in a browser, the SDK originates no trace for a request whose URL starts with
the client's Edge Functions URL, `<project URL>/functions/v1/`, unless a
separate client setting turns origination on for Edge Functions. Requests to
every other service originate as they do outside a browser.

### Trace id on errors

An error the SDK raises for a failed request exposes the trace id of the
`traceparent` the request was sent with, originated or forwarded, next to the
request id, since an application without a tracer has no other way to learn an
originated trace id. It is present when no response arrived, such as on a
network failure, and absent when the request carried no `traceparent`. For a
retried request, it is the trace id the attempts share.

## Notes

The capability covers HTTP requests. The Realtime WebSocket connection carries
no trace context under it.

## Related

- [Distributed Trace Context Propagation](trace_propagation.md): the active
  trace, which takes precedence over an originated one, and the hosts that get
  trace headers
- [Automatic Retry with Backoff](../../database/configuration/auto_retry.md):
  the retried requests whose attempts share a trace
