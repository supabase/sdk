# Subscribe to Broadcast

## API

Spec: [Realtime protocol](https://supabase.com/docs/guides/realtime/protocol)

- `broadcast` (server to client), as a text frame or as a binary User Broadcast
  frame

## Behavior

### Listeners

The app registers a broadcast listener with an event name. A listener receives
every broadcast on the channel whose event name equals its own, compared exactly
and with case. A listener for `*` receives every broadcast on the channel. The
SDK calls every matching listener once per message, in the order the app
registered them.

The join payload does not depend on broadcast listeners, so the app adds and
removes them at any time, before or after subscribe. A listener added to a
joined channel receives from the next message on. Listeners stay registered
across rejoins and fire again once the channel is joined again. The SDK does not
recover broadcasts sent while the channel was away; the app that needs them uses
Broadcast Message Replay.

The server does not send a client its own broadcasts unless the channel sets
`broadcast.self` (`realtime.subscriptions.broadcast_self`), so by default no
listener fires for a message this client sent.

### Message

The SDK hands each listener the same message for a text frame and for a binary
User Broadcast frame:

- `event`: the event name.
- `payload`: the user payload. In a text frame it is the `payload` value. In a
  binary frame with payload encoding 1, it is the user payload decoded as JSON.
  With any other payload encoding, it is the user payload bytes, unchanged.
- `meta`: the frame's `meta` object, or the decoded metadata of a binary frame,
  when present. The SDK exposes its `id` and `replayed` fields. A message
  without `meta`, or a `meta` without `replayed`, is not an error.

A JSON payload is any JSON value, not only an object, so the SDK accepts an
array, a string, a number, a boolean, or `null` as the payload.

The SDK does not reshape the payload. A broadcast the database sends, such as
one from `realtime.broadcast_changes`, reaches the listener with the payload the
database built, including its `operation`, `record`, and `old_record` fields.
Unlike Postgres Changes, the SDK maps none of those fields.

The SDK ignores a binary frame whose first byte is a frame type it does not
know, and raises no error.

## Related

- [Subscribe](../channel/subscribe.md): the rejoin after which listeners fire
  again
- Broadcast Message (`realtime.channel.broadcast`): sends what these listeners
  receive, over the websocket
- [Broadcast via HTTP](../channel/broadcast_http.md): sends what these listeners
  receive, over HTTP
- Broadcast Self-Delivery (`realtime.subscriptions.broadcast_self`): delivers
  this client's own broadcasts
- Broadcast Message Replay (`realtime.subscriptions.broadcast_replay`): delivers
  stored broadcasts on join, marked with `meta.replayed`
- Private Channel (RLS) (`realtime.subscriptions.private_channel`): on a private
  channel, receiving broadcasts needs a policy that allows reading them
