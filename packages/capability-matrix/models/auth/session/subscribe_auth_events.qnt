// Auth session and auth events, from
// specs/auth/session/subscribe_auth_events.md and sign_out.md.
// Scope: one client, one subscription, sign in, scheduled refresh,
// authorized calls that can get 403 session_not_found, and local sign-out.
module auth_session {
  type Event = INITIAL_SESSION | SIGNED_IN | SIGNED_OUT | TOKEN_REFRESHED

  // A session is a generation number. 0 means no session.
  var session: int
  var nextGen: int
  var initialized: bool
  // Whether INITIAL_SESSION carried a session.
  var initialSigned: bool
  var events: List[Event]
  // Refreshes in flight: the session each one read when it started.
  var refreshes: Set[int]
  // Authorized calls in flight: the session each one used.
  var calls: Set[int]
  // The guard that sign_out.md requires. Set false to see the bug.
  const GUARD_STALE_WRITES: bool

  action init = all {
    nondet stored = Set(0, 1).oneOf()
    session' = stored,
    nextGen' = 2,
    initialized' = false,
    initialSigned' = false,
    events' = [],
    refreshes' = Set(),
    calls' = Set(),
  }

  action finishInit = all {
    not(initialized),
    initialized' = true,
    initialSigned' = session != 0,
    events' = events.append(INITIAL_SESSION),
    session' = session, nextGen' = nextGen, refreshes' = refreshes, calls' = calls,
  }

  action signIn = all {
    initialized,
    session' = nextGen,
    nextGen' = nextGen + 1,
    events' = events.append(SIGNED_IN),
    initialized' = initialized, initialSigned' = initialSigned, refreshes' = refreshes, calls' = calls,
  }

  action startRefresh = all {
    initialized, session != 0,
    refreshes' = refreshes.union(Set(session)),
    session' = session, nextGen' = nextGen, initialized' = initialized, initialSigned' = initialSigned,
    events' = events, calls' = calls,
  }

  // A refresh that succeeds writes the new session, unless the guard is on
  // and the client no longer holds the session the refresh started from.
  action refreshSucceeds = {
    nondet r = refreshes.oneOf()
    val stale = r != session
    all {
      if (stale and GUARD_STALE_WRITES) all {
        session' = session, nextGen' = nextGen, events' = events,
      } else all {
        session' = nextGen, nextGen' = nextGen + 1,
        events' = events.append(TOKEN_REFRESHED),
      },
      refreshes' = refreshes.exclude(Set(r)),
      initialized' = initialized, initialSigned' = initialSigned, calls' = calls,
    }
  }

  action startCall = all {
    initialized, session != 0,
    calls' = calls.union(Set(session)),
    session' = session, nextGen' = nextGen, initialized' = initialized, initialSigned' = initialSigned,
    events' = events, refreshes' = refreshes,
  }

  // 403 session_not_found: sign out only while the client holds the session
  // the call used (subscribe_auth_events.md, Errors).
  action callGets403 = {
    nondet c = calls.oneOf()
    all {
      if (c == session) all {
        session' = 0, events' = events.append(SIGNED_OUT),
      } else all {
        session' = session, events' = events,
      },
      calls' = calls.exclude(Set(c)),
      nextGen' = nextGen, initialized' = initialized, initialSigned' = initialSigned, refreshes' = refreshes,
    }
  }

  action signOutLocal = all {
    initialized, session != 0,
    session' = 0,
    events' = events.append(SIGNED_OUT),
    nextGen' = nextGen, initialized' = initialized, initialSigned' = initialSigned,
    refreshes' = refreshes, calls' = calls,
  }

  action step = any {
    finishInit, signIn, startRefresh, refreshSucceeds,
    startCall, callGets403, signOutLocal,
  }

  // --- Properties ---

  // INITIAL_SESSION comes first, and only once.
  val initialFirst =
    events.indices().forall(i => (events[i] == INITIAL_SESSION) iff (i == 0))

  // Replaying the events gives a signed-in flag. TOKEN_REFRESHED and
  // SIGNED_OUT happen only while signed in, and the final flag matches the
  // client. (INITIAL_SESSION carries the session, so it sets the flag.)
  pure def replay(evs: List[Event], start: bool): { ok: bool, signedIn: bool } =
    evs.foldl({ ok: true, signedIn: start }, (acc, e) => match e {
      | INITIAL_SESSION => acc
      | SIGNED_IN => { ok: acc.ok, signedIn: true }
      | TOKEN_REFRESHED => { ok: acc.ok and acc.signedIn, signedIn: true }
      | SIGNED_OUT => { ok: acc.ok and acc.signedIn, signedIn: false }
    })

  // No refresh writes a session back after sign-out: once the event stream
  // says signed out, the client holds no session.
  val eventsMatchState =
    not(initialized) or {
      val r = replay(events, initialSigned)
      r.ok and (r.signedIn iff session != 0)
    }
}

module auth_guarded {
  import auth_session(GUARD_STALE_WRITES = true).*
}

module auth_unguarded {
  import auth_session(GUARD_STALE_WRITES = false).*
}
