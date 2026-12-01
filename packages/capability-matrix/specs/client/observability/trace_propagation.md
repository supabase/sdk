# Distributed Trace Context Propagation

Every HTTP request an SDK sends to a Supabase host carries a
[W3C Trace Context](https://www.w3.org/TR/trace-context/) `traceparent` header,
so the Supabase logs of that request carry a trace id. The SDK forwards the
application's active trace when there is one, and originates a trace of its own
when there is none.

## Behavior

```mermaid
flowchart TD
    A["Request"] --> B{"Host is a Supabase host?"}
    B -- no --> N["No trace headers"]
    B -- yes --> C{"Active trace context<br/>has a traceparent?"}
    C -- yes --> D{"Valid traceparent?"}
    D -- no --> N
    D -- yes --> E{"Sampled, or withholding<br/>turned off?"}
    E -- yes --> F["traceparent, tracestate, baggage"]
    E -- no --> G["traceparent only"]
    C -- no --> H{"Origination on for this request?"}
    H -- no --> N
    H -- yes --> I["Originated traceparent,<br/>flags 00"]
```

### Hosts

The SDK adds trace headers only to a request whose URL host is one of:

- the host of the project URL the client was created with,
- a host that ends in `.supabase.co` or `.supabase.in`,
- `localhost`, `127.0.0.1` or `::1`.

A request to any other host gets no trace header from the SDK, so a trace never
reaches a third party. A redirect does not carry the headers to another host,
since
[Redirects stay on the origin](../../../../../docs/principles.md#redirects-stay-on-the-origin).

The SDK adds each of `traceparent`, `tracestate` and `baggage` only when the
request does not carry that header already, matched case-insensitively, so a
header the application set on the request or through the client's global headers
is sent as it is.

### Active trace

Before each request, the SDK reads the application's active trace context: from
the ecosystem's tracing API where it has an ambient context, such as the
OpenTelemetry global context, and otherwise from a callback the application
configures on the client. The SDK never starts a trace in the application's
tracer.

When the active context has a `traceparent`, the SDK sends it unchanged, trace
flags included, together with the context's `tracestate` and `baggage` when
present. Two exceptions apply:

- A `traceparent` whose sampled flag, bit `0x01` of `trace-flags`, is `0` is
  sent without `tracestate` and `baggage`, the vendor and application data
  channels, so the logs still get a trace id while nothing downstream records
  the request. A client setting sends both on unsampled traces as well. By
  default they are withheld.
- A `traceparent` that the
  [W3C parsing rules](https://www.w3.org/TR/trace-context/#traceparent-header)
  reject, such as one with uppercase hexadecimal digits, an all-zero trace id or
  parent id, version `ff`, or a version `00` value with more than four fields,
  is not sent, and neither are `tracestate` and `baggage`. The SDK originates no
  trace in its place, so the mistake in the application's tracing stays visible.
  The SDK reports it once per client through
  [Diagnostic Logging](diagnostic_logging.md).

### Origination

When there is no active context, or it has no `traceparent`, the SDK originates
one:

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
every other service originate as they do outside a browser. An active trace is
forwarded to Edge Functions either way.

### Trace id on errors

An error the SDK raises for a failed request exposes the trace id of the
`traceparent` the request was sent with, forwarded or originated, next to the
request id. It is present when no response arrived, such as on a network
failure, and absent when the request carried no `traceparent`. For a retried
request, it is the trace id the attempts share.

## Notes

The capability covers HTTP requests. The Realtime WebSocket connection carries
no trace context under it.

## Related

- [Diagnostic Logging](diagnostic_logging.md): where the SDK reports a
  `traceparent` it does not send
- [Automatic Retry with Backoff](../../database/configuration/auto_retry.md):
  the retried requests whose attempts share a trace
- Global Request Headers (`client.request_configuration.global_headers`): a
  trace header set there is sent as it is
