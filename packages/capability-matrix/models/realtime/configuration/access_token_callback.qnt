// Realtime access token path, from
// specs/realtime/configuration/access_token_callback.md (SDK side) and the
// server throttle described in its Notes section.
// Scope: one joined channel, the app signing in and out, overlapping
// callback calls, a FIFO socket, and the server's access_token throttle.
// The spec's state diagram is generated from `phase` and `transition`.
module realtime_token {
  // Tokens: "apikey" is the API key, "u1", "u2" are user tokens.
  const THROTTLE: int          // ticks between two applied tokens
  const SERVER_THROTTLES: bool // false models a server without the throttle

  var appUser: str             // what the app holds: "none" or a user token
  var nextUser: int
  var sdkToken: str            // the SDK's stored token ("none" when cleared)
  var started: int             // id of the latest callback call started
  var inflight: Set[{ id: int, result: str }] // result is "fail" for a failure
  var socket: List[str]        // access_token messages, in order
  var chanToken: str           // the token the server channel applies
  var held: str                // token the server holds back ("" for none)
  var lastApply: int
  var now: int

  // Diagram: the state the spec's diagram shows, and the label of the step
  // that led to it ("" for a step the diagram leaves out).
  var phase: str
  var transition: str

  pure def phaseOf(token: str): str = if (token == "none") "NoToken" else "Token"

  action diagramUnchanged = all { phase' = phase, transition' = "" }

  action init = all {
    appUser' = "none", nextUser' = 1, sdkToken' = "none",
    started' = 0, inflight' = Set(), socket' = [],
    chanToken' = "apikey", held' = "", lastApply' = 0, now' = 0,
    phase' = phaseOf("none"), transition' = "",
  }

  action appSignIn = all {
    appUser == "none", nextUser <= 2,
    appUser' = if (nextUser == 1) "u1" else "u2", nextUser' = nextUser + 1,
    sdkToken' = sdkToken, started' = started, inflight' = inflight,
    socket' = socket, chanToken' = chanToken, held' = held,
    lastApply' = lastApply, now' = now, diagramUnchanged,
  }

  action appSignOut = all {
    appUser != "none",
    appUser' = "none",
    nextUser' = nextUser, sdkToken' = sdkToken, started' = started,
    inflight' = inflight, socket' = socket, chanToken' = chanToken,
    held' = held, lastApply' = lastApply, now' = now, diagramUnchanged,
  }

  // The SDK calls the callback. The callback reads the app's state now.
  action startCallback = {
    nondet fails = Bool.oneOf()
    all {
      started < 6,
      started' = started + 1,
      inflight' = inflight.union(Set({
        id: started + 1,
        result: if (fails) "fail" else appUser,
      })),
      appUser' = appUser, nextUser' = nextUser, sdkToken' = sdkToken,
      socket' = socket, chanToken' = chanToken, held' = held,
      lastApply' = lastApply, now' = now, diagramUnchanged,
    }
  }

  // A callback returns. Only the latest started call counts.
  action callbackReturns = {
    nondet c = inflight.oneOf()
    val latest = c.id == started
    val applies = latest and c.result != "fail"
    val newToken = if (applies) c.result else sdkToken
    all {
      inflight' = inflight.exclude(Set(c)),
      sdkToken' = newToken,
      // A string is pushed when it changes the token. Clearing a stored
      // token sends the API key to the joined channel.
      socket' =
        if (applies and newToken != sdkToken)
          socket.append(if (newToken == "none") "apikey" else newToken)
        else socket,
      phase' = phaseOf(newToken),
      transition' =
        if (not(latest)) "result of an earlier call, discarded"
        else if (c.result == "fail")
          (if (sdkToken == "none") "failure" else "failure, token kept")
        else if (c.result == "none") "null result"
        else "string result",
      appUser' = appUser, nextUser' = nextUser, started' = started,
      chanToken' = chanToken, held' = held, lastApply' = lastApply, now' = now,
    }
  }

  // The server reads the next access_token message.
  action serverReceives = all {
    socket.length() > 0,
    val m = socket.head()
    if (m == chanToken) all {
      // Equal to the applied token: ignored, the held token stays.
      chanToken' = chanToken, held' = held, lastApply' = lastApply,
    } else if (SERVER_THROTTLES and now - lastApply < THROTTLE) all {
      chanToken' = chanToken, held' = m, lastApply' = lastApply,
    } else all {
      chanToken' = m, held' = "", lastApply' = now,
    },
    socket' = socket.tail(),
    appUser' = appUser, nextUser' = nextUser, sdkToken' = sdkToken,
    started' = started, inflight' = inflight, now' = now, diagramUnchanged,
  }

  action tick = all {
    now < 8,
    now' = now + 1,
    if (held != "" and now + 1 - lastApply >= THROTTLE) all {
      chanToken' = held, held' = "", lastApply' = now + 1,
    } else all {
      chanToken' = chanToken, held' = held, lastApply' = lastApply,
    },
    appUser' = appUser, nextUser' = nextUser, sdkToken' = sdkToken,
    started' = started, inflight' = inflight, socket' = socket,
    diagramUnchanged,
  }

  action step = any {
    appSignIn, appSignOut, startCallback, callbackReturns, serverReceives, tick,
  }

  // --- Properties ---

  // The diagram's state always follows the SDK's token.
  val phaseMatchesToken = phase == phaseOf(sdkToken)

  // The token the channel should apply: the SDK's token, or the API key
  // once the SDK has cleared it.
  val sdkExpected = if (sdkToken == "none") "apikey" else sdkToken

  // End to end: once everything settles, the channel applies the token the
  // SDK holds. The spec's Notes say this can fail; the checker shows how.
  val quiescent = inflight == Set() and socket == [] and held == ""
  val channelMatchesSdk = quiescent implies chanToken == sdkExpected
}

module rt_throttled {
  import realtime_token(THROTTLE = 2, SERVER_THROTTLES = true).*
}

module rt_unthrottled {
  import realtime_token(THROTTLE = 2, SERVER_THROTTLES = false).*
}
