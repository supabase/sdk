# Distributed Trace Context Propagation

An SDK forwards the application's active
[W3C Trace Context](https://www.w3.org/TR/trace-context/) on every HTTP request
it sends to a Supabase host, so the Supabase logs of that request carry the
trace id of the span that made it.

## Behavior

```mermaid
flowchart TD
    A["Request"] --> B{"Host is a Supabase host?"}
    B -- no --> N["No trace headers"]
    B -- yes --> C{"Active trace context<br/>has a traceparent?"}
    C -- no --> O["Trace Origination"]
    C -- yes --> D{"Valid traceparent?"}
    D -- no --> N
    D -- yes --> E{"Sampled, or withholding<br/>turned off?"}
    E -- yes --> F["traceparent, tracestate, baggage"]
    E -- no --> G["traceparent only"]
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

A header the application set on the request or through the client's global
headers, matched case-insensitively, is sent as it is, and the rules below apply
only to the headers the SDK adds. A request that already carries a `traceparent`
gets no trace header from the SDK at all, so the request never pairs the
application's trace with the `tracestate` or `baggage` of another one.
Otherwise, the SDK adds each of `traceparent`, `tracestate` and `baggage` only
when the request does not carry that header already.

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
  sent without the context's `tracestate` and `baggage`, the vendor and
  application data channels, so the logs still get a trace id while nothing
  downstream records the request. A client setting sends both on unsampled
  traces as well. By default they are withheld.
- A `traceparent` that the
  [W3C parsing rules](https://www.w3.org/TR/trace-context/#traceparent-header)
  reject, such as one with uppercase hexadecimal digits, an all-zero trace id or
  parent id, version `ff`, or a version `00` value with more than four fields,
  is not sent, and neither are `tracestate` and `baggage`. The SDK originates no
  trace in its place, so the mistake in the application's tracing stays visible.
  The SDK reports it once per client through
  [Diagnostic Logging](diagnostic_logging.md).

When the active context has no `traceparent`, or there is none, the request
carries no trace headers from this capability, and
[Trace Origination](trace_origination.md) decides whether it gets one.

## Notes

The capability covers HTTP requests. The Realtime WebSocket connection carries
no trace context under it.

## Related

- [Trace Origination](trace_origination.md): the `traceparent` a request gets
  when there is no active trace
- [Diagnostic Logging](diagnostic_logging.md): where the SDK reports a
  `traceparent` it does not send
- Global Request Headers (`client.request_configuration.global_headers`): a
  trace header set there is sent as it is
