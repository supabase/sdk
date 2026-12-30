// Auth session and auth events, from
// specs/auth/session/subscribe_auth_events.md and sign_out.md, and
// specs/auth/mfa/verify.md.
// Scope: one client, one subscription, sign in, scheduled refresh, a
// refresh of a refresh token the app supplies to a client with no stored
// session, authorized calls that can get 403 session_not_found, MFA
// verification, and local and global sign-out. Out of scope: a user update,
// which keeps the session, and a storage failure, which changes nothing.
module auth_session {
  type Event = INITIAL_SESSION | SIGNED_IN | SIGNED_OUT | TOKEN_REFRESHED
    | MFA_CHALLENGE_VERIFIED

  // A session is a generation number. 0 means no session.
  var session: int
  var nextGen: int
  // The sign-in the held session comes from: refreshing a session keeps
  // it. 0 with no session.
  var lineage: int
  // The session the app last asked for: its latest sign-in or app-supplied
  // refresh token, or 0 once it signed out after that.
  var latestSignIn: int
  // Counts every change of the held session: a store with a new session,
  // or a removal.
  var changes: int
  var initialized: bool
  // Whether INITIAL_SESSION carried a session.
  var initialSigned: bool
  var events: List[Event]
  // Refreshes in flight: the session held when each one started, the
  // sign-in its result comes from, the change count at its start, and
  // whether the app supplied the refresh token.
  var refreshes: Set[{ gen: int, lineage: int, changesAtStart: int, appSupplied: bool }]
  // Authorized calls in flight: the session each one used.
  var calls: Set[int]
  // Global logout requests and MFA verifications in flight: the sign-in of
  // the session each one used.
  var logouts: Set[int]
  var mfas: Set[int]
  // When a refresh that succeeds discards its result:
  //   "full": when any other change of the session happened while it ran,
  //     even one that a later change undid (the spec's rule).
  //   "stateCompare": when the held session differs from the one held at
  //     the start. Misses a change that returns to the starting state.
  //   "signOutOnly": when sign-out removed the session the refresh started
  //     from, the case sign_out.md names.
  //   "none": never.
  const GUARD: str
  // Whether a logout or MFA answer applies only while the held session
  // comes from the sign-in the request used (the spec's rule).
  const CHECK_SIGN_IN: bool

  action init = {
    nondet stored = Set(0, 1).oneOf()
    all {
      session' = stored,
      nextGen' = 2,
      lineage' = stored,
      latestSignIn' = stored,
      changes' = 0,
      initialized' = false,
      initialSigned' = false,
      events' = [],
      refreshes' = Set(),
      calls' = Set(),
      logouts' = Set(),
      mfas' = Set(),
    }
  }

  action finishInit = all {
    not(initialized),
    initialized' = true,
    initialSigned' = session != 0,
    events' = events.append(INITIAL_SESSION),
    session' = session, nextGen' = nextGen, lineage' = lineage,
    latestSignIn' = latestSignIn, changes' = changes,
    refreshes' = refreshes, calls' = calls, logouts' = logouts, mfas' = mfas,
  }

  action signIn = all {
    initialized,
    session' = nextGen,
    nextGen' = nextGen + 1,
    lineage' = nextGen,
    latestSignIn' = nextGen,
    changes' = changes + 1,
    events' = events.append(SIGNED_IN),
    initialized' = initialized, initialSigned' = initialSigned,
    refreshes' = refreshes, calls' = calls, logouts' = logouts, mfas' = mfas,
  }

  // The scheduled refresh of the stored session.
  action startRefresh = all {
    initialized, session != 0,
    refreshes' = refreshes.union(Set({
      gen: session, lineage: lineage, changesAtStart: changes, appSupplied: false,
    })),
    session' = session, nextGen' = nextGen, lineage' = lineage,
    latestSignIn' = latestSignIn, changes' = changes,
    initialized' = initialized, initialSigned' = initialSigned,
    events' = events, calls' = calls, logouts' = logouts, mfas' = mfas,
  }

  // The app refreshes a refresh token it supplies to hydrate a client with
  // no stored session. The app asks for that user's session, so it becomes
  // the latest request. Out of scope: an app refresh while the client holds
  // a session, and two app refreshes at once. There the held session
  // differs from the latest request until the refresh ends, and the first
  // refresh to finish wins while the other fails with the session-changed
  // error.
  action startAppRefresh = all {
    initialized,
    session == 0,
    refreshes.forall(r => not(r.appSupplied)),
    refreshes' = refreshes.union(Set({
      gen: session, lineage: nextGen, changesAtStart: changes, appSupplied: true,
    })),
    nextGen' = nextGen + 1,
    latestSignIn' = nextGen,
    session' = session, lineage' = lineage, changes' = changes,
    initialized' = initialized, initialSigned' = initialSigned,
    events' = events, calls' = calls, logouts' = logouts, mfas' = mfas,
  }

  // A refresh that succeeds stores the new session, unless the guard
  // discards the result. A refresh of an app-supplied token for another
  // user emits SIGNED_IN, the scheduled refresh TOKEN_REFRESHED.
  action refreshSucceeds = {
    nondet r = refreshes.oneOf()
    val discard =
      if (GUARD == "full") changes != r.changesAtStart
      else if (GUARD == "stateCompare") r.gen != session
      else if (GUARD == "signOutOnly") r.gen != 0 and session == 0
      else false
    all {
      if (discard) all {
        session' = session, nextGen' = nextGen, lineage' = lineage,
        changes' = changes, events' = events,
      } else all {
        session' = nextGen, nextGen' = nextGen + 1, lineage' = r.lineage,
        changes' = changes + 1,
        events' = events.append(if (r.appSupplied) SIGNED_IN else TOKEN_REFRESHED),
      },
      refreshes' = refreshes.exclude(Set(r)),
      latestSignIn' = latestSignIn, initialized' = initialized,
      initialSigned' = initialSigned, calls' = calls, logouts' = logouts, mfas' = mfas,
    }
  }

  action startCall = all {
    initialized, session != 0,
    calls' = calls.union(Set(session)), logouts' = logouts, mfas' = mfas,
    session' = session, nextGen' = nextGen, lineage' = lineage,
    latestSignIn' = latestSignIn, changes' = changes,
    initialized' = initialized, initialSigned' = initialSigned,
    events' = events, refreshes' = refreshes,
  }

  // 403 session_not_found: sign out only while the client holds the session
  // the call used (subscribe_auth_events.md, Errors).
  action callGets403 = {
    nondet c = calls.oneOf()
    all {
      if (c == session) all {
        session' = 0, lineage' = 0, latestSignIn' = 0, changes' = changes + 1,
        events' = events.append(SIGNED_OUT),
      } else all {
        session' = session, lineage' = lineage, latestSignIn' = latestSignIn,
        changes' = changes, events' = events,
      },
      calls' = calls.exclude(Set(c)), logouts' = logouts, mfas' = mfas,
      nextGen' = nextGen, initialized' = initialized,
      initialSigned' = initialSigned, refreshes' = refreshes,
    }
  }

  action signOutLocal = all {
    initialized, session != 0,
    session' = 0,
    lineage' = 0,
    latestSignIn' = 0,
    changes' = changes + 1,
    events' = events.append(SIGNED_OUT),
    nextGen' = nextGen, initialized' = initialized,
    initialSigned' = initialSigned, refreshes' = refreshes, calls' = calls, logouts' = logouts, mfas' = mfas,
  }

  action startGlobalSignOut = all {
    initialized, session != 0,
    logouts' = logouts.union(Set(lineage)),
    session' = session, nextGen' = nextGen, lineage' = lineage,
    latestSignIn' = latestSignIn, changes' = changes,
    initialized' = initialized, initialSigned' = initialSigned,
    events' = events, refreshes' = refreshes, calls' = calls, mfas' = mfas,
  }

  // The logout answer is 204. It signs out the sign-in the request used, so
  // the app's latest request stays when it is another one.
  action globalSignOutSucceeds = {
    nondet l = logouts.oneOf()
    all {
      if (session != 0 and (not(CHECK_SIGN_IN) or l == lineage)) all {
        session' = 0, lineage' = 0, changes' = changes + 1,
        latestSignIn' = if (l == latestSignIn) 0 else latestSignIn,
        events' = events.append(SIGNED_OUT),
      } else all {
        session' = session, lineage' = lineage, changes' = changes,
        latestSignIn' = latestSignIn, events' = events,
      },
      logouts' = logouts.exclude(Set(l)),
      nextGen' = nextGen, initialized' = initialized,
      initialSigned' = initialSigned, refreshes' = refreshes, calls' = calls,
      mfas' = mfas,
    }
  }

  action startMfaVerify = all {
    initialized, session != 0,
    mfas' = mfas.union(Set(lineage)),
    session' = session, nextGen' = nextGen, lineage' = lineage,
    latestSignIn' = latestSignIn, changes' = changes,
    initialized' = initialized, initialSigned' = initialSigned,
    events' = events, refreshes' = refreshes, calls' = calls,
    logouts' = logouts,
  }

  // The answer is a new session that keeps the sign-in.
  action mfaVerifySucceeds = {
    nondet m = mfas.oneOf()
    all {
      if (not(CHECK_SIGN_IN) or m == lineage) all {
        session' = nextGen, nextGen' = nextGen + 1, lineage' = m,
        changes' = changes + 1,
        events' = events.append(MFA_CHALLENGE_VERIFIED),
      } else all {
        session' = session, nextGen' = nextGen, lineage' = lineage,
        changes' = changes, events' = events,
      },
      mfas' = mfas.exclude(Set(m)),
      latestSignIn' = latestSignIn, initialized' = initialized,
      initialSigned' = initialSigned, refreshes' = refreshes, calls' = calls,
      logouts' = logouts,
    }
  }

  action step = any {
    finishInit, signIn, startRefresh, startAppRefresh, refreshSucceeds,
    startCall, callGets403, signOutLocal, startGlobalSignOut,
    globalSignOutSucceeds, startMfaVerify, mfaVerifySucceeds,
  }

  // --- Properties ---

  // INITIAL_SESSION comes first, and only once.
  val initialFirst =
    events.indices().forall(i => (events[i] == INITIAL_SESSION) iff (i == 0))

  // Replaying the events gives a signed-in flag. TOKEN_REFRESHED,
  // MFA_CHALLENGE_VERIFIED and SIGNED_OUT happen only while signed in, and the final flag matches the
  // client. (INITIAL_SESSION carries the session, so it sets the flag.)
  pure def replay(evs: List[Event], start: bool): { ok: bool, signedIn: bool } =
    evs.foldl({ ok: true, signedIn: start }, (acc, e) => match e {
      | INITIAL_SESSION => acc
      | SIGNED_IN => { ok: acc.ok, signedIn: true }
      | TOKEN_REFRESHED => { ok: acc.ok and acc.signedIn, signedIn: true }
      | MFA_CHALLENGE_VERIFIED => { ok: acc.ok and acc.signedIn, signedIn: true }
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
  // session only when it is the one the app last asked for, so a refresh
  // that started before a sign-out or a sign-in never replaces what
  // followed.
  val sessionFromLatestSignIn = session == 0 or lineage == latestSignIn

  // A sign-in is never lost: with no session held, the app's latest request
  // was a sign-out, or an app-supplied refresh that is still in flight.
  val signInNotLost =
    session != 0 or latestSignIn == 0
      or refreshes.exists(r => r.appSupplied and r.lineage == latestSignIn)
}

module auth_guarded {
  import auth_session(GUARD = "full", CHECK_SIGN_IN = true).*
}

// Compares the held session with the one held at the start. A refresh that
// starts with no session stores its result after a sign-in and a sign-out
// returned the client to no session.
module auth_state_compare_guard {
  import auth_session(GUARD = "stateCompare", CHECK_SIGN_IN = true).*
}

// Discards a stale refresh only after a sign-out. A sign-in during the
// refresh is still overwritten, which eventsMatchState does not see.
module auth_signout_guard_only {
  import auth_session(GUARD = "signOutOnly", CHECK_SIGN_IN = true).*
}

module auth_unguarded {
  import auth_session(GUARD = "none", CHECK_SIGN_IN = true).*
}

// Applies a logout or MFA answer whatever sign-in the client holds now. A
// global sign-out removes a session signed in while it ran, and an MFA
// verification replaces it.
module auth_late_answers_unguarded {
  import auth_session(GUARD = "full", CHECK_SIGN_IN = false).*
}
