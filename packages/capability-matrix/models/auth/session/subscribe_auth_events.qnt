// Auth session and auth events, from
// specs/auth/session/subscribe_auth_events.md and sign_out.md.
// Scope: one client, one subscription, sign in, scheduled refresh,
// authorized calls that can get 403 session_not_found, and local sign-out.
module auth_session {
  type Event = INITIAL_SESSION | SIGNED_IN | SIGNED_OUT | TOKEN_REFRESHED

  // A session is a generation number. 0 means no session.
  var session: int
  var nextGen: int
  // The sign-in the held session comes from: refreshing a session keeps
  // it. 0 with no session.
  var lineage: int
  // The latest sign-in, or 0 once the client signed out after it.
  var latestSignIn: int
  var initialized: bool
  // Whether INITIAL_SESSION carried a session.
  var initialSigned: bool
  var events: List[Event]
  // Refreshes in flight: the session each one read when it started.
  var refreshes: Set[{ gen: int, lineage: int }]
  // Authorized calls in flight: the session each one used.
  var calls: Set[int]
  // When a refresh that succeeds discards its result:
  //   "full": when the client no longer holds the session the refresh
  //     started from, whether a sign-out or a sign-in replaced it.
  //   "signOutOnly": only when the client holds no session, the case
  //     sign_out.md names.
  //   "none": never.
  const GUARD: str

  action init = {
    nondet stored = Set(0, 1).oneOf()
    all {
      session' = stored,
      nextGen' = 2,
      lineage' = stored,
      latestSignIn' = stored,
      initialized' = false,
      initialSigned' = false,
      events' = [],
      refreshes' = Set(),
      calls' = Set(),
    }
  }

  action finishInit = all {
    not(initialized),
    initialized' = true,
    initialSigned' = session != 0,
    events' = events.append(INITIAL_SESSION),
    session' = session, nextGen' = nextGen, lineage' = lineage,
    latestSignIn' = latestSignIn, refreshes' = refreshes, calls' = calls,
  }

  action signIn = all {
    initialized,
    session' = nextGen,
    nextGen' = nextGen + 1,
    lineage' = nextGen,
    latestSignIn' = nextGen,
    events' = events.append(SIGNED_IN),
    initialized' = initialized, initialSigned' = initialSigned,
    refreshes' = refreshes, calls' = calls,
  }

  action startRefresh = all {
    initialized, session != 0,
    refreshes' = refreshes.union(Set({ gen: session, lineage: lineage })),
    session' = session, nextGen' = nextGen, lineage' = lineage,
    latestSignIn' = latestSignIn, initialized' = initialized,
    initialSigned' = initialSigned, events' = events, calls' = calls,
  }

  // A refresh that succeeds writes the new session, unless the guard
  // discards the result.
  action refreshSucceeds = {
    nondet r = refreshes.oneOf()
    val discard =
      if (GUARD == "full") r.gen != session
      else if (GUARD == "signOutOnly") session == 0
      else false
    all {
      if (discard) all {
        session' = session, nextGen' = nextGen, lineage' = lineage,
        events' = events,
      } else all {
        session' = nextGen, nextGen' = nextGen + 1, lineage' = r.lineage,
        events' = events.append(TOKEN_REFRESHED),
      },
      refreshes' = refreshes.exclude(Set(r)),
      latestSignIn' = latestSignIn, initialized' = initialized,
      initialSigned' = initialSigned, calls' = calls,
    }
  }

  action startCall = all {
    initialized, session != 0,
    calls' = calls.union(Set(session)),
    session' = session, nextGen' = nextGen, lineage' = lineage,
    latestSignIn' = latestSignIn, initialized' = initialized,
    initialSigned' = initialSigned, events' = events, refreshes' = refreshes,
  }

  // 403 session_not_found: sign out only while the client holds the session
  // the call used (subscribe_auth_events.md, Errors).
  action callGets403 = {
    nondet c = calls.oneOf()
    all {
      if (c == session) all {
        session' = 0, lineage' = 0, latestSignIn' = 0,
        events' = events.append(SIGNED_OUT),
      } else all {
        session' = session, lineage' = lineage, latestSignIn' = latestSignIn,
        events' = events,
      },
      calls' = calls.exclude(Set(c)),
      nextGen' = nextGen, initialized' = initialized,
      initialSigned' = initialSigned, refreshes' = refreshes,
    }
  }

  action signOutLocal = all {
    initialized, session != 0,
    session' = 0,
    lineage' = 0,
    latestSignIn' = 0,
    events' = events.append(SIGNED_OUT),
    nextGen' = nextGen, initialized' = initialized,
    initialSigned' = initialSigned, refreshes' = refreshes, calls' = calls,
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

  // A stale refresh leaves the current session alone: the client holds a
  // session only when it comes from the latest sign-in, so a refresh that
  // started before a sign-out or a sign-in never replaces what followed.
  val sessionFromLatestSignIn = session == 0 or lineage == latestSignIn
}

module auth_guarded {
  import auth_session(GUARD = "full").*
}

// Discards a stale refresh only after a sign-out. A sign-in during the
// refresh is still overwritten, which eventsMatchState does not see.
module auth_signout_guard_only {
  import auth_session(GUARD = "signOutOnly").*
}

module auth_unguarded {
  import auth_session(GUARD = "none").*
}
