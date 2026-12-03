import { useEffect, useMemo, useState, useCallback } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, firebaseConfigError } from './services/firebase';
import { AuthScreen } from './components/AuthScreen';
import { Verification } from './components/Verification';
import type { StudentProfile } from './components/Verification';
import { DiscoverView } from './components/DiscoverView';
import type { MatchType } from './utils/campus';
import { ConnectionsView, type MatchItem } from './components/ConnectionsView';
import { ChatView } from './components/ChatView';
import { RequestsView } from './components/RequestsView';
import { InboxView, type NoticeItem } from './components/InboxView';
import { ProfileView } from './components/ProfileView';
import { Avatar } from './components/Avatar';
import { ErrorBoundary } from './components/ErrorBoundary';
import { isSessionDead, signOutEverywhere, wasSignedOut } from './utils/authGuard';
import { handleFirestoreError, OperationType } from './utils/firestoreErrors';

function ConfigErrorScreen({ error }: { error: string }) {
  return (
    <div className="error-boundary-fallback">
      <div className="brand-mark">C</div>
      <h2>Configuration Error</h2>
      <p style={{ maxWidth: 560, textAlign: 'center', lineHeight: 1.6 }}>
        {error}
      </p>
      <div className="error-actions">
        <button className="primary" onClick={() => window.location.reload()} style={{ width: 'auto' }}>
          Reload
        </button>
      </div>
    </div>
  );
}

type View = 'discover' | 'connections' | 'requests' | 'inbox' | 'profile' | 'chat';

const NAV_ITEMS: { id: View; label: string; icon: string }[] = [
  { id: 'discover', label: 'Discover', icon: '⌕' },
  { id: 'connections', label: 'Connect', icon: '♧' },
  { id: 'requests', label: 'Requests', icon: '💌' },
  { id: 'inbox', label: 'Inbox', icon: '◌' },
  { id: 'profile', label: 'Profile', icon: '◉' },
];

export default function App() {
  if (firebaseConfigError) {
    return <ConfigErrorScreen error={firebaseConfigError} />;
  }
  return <AppMain />;
}

function AppMain() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [view, setView] = useState<View>('discover');
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [rawCards, setRawCards] = useState<StudentProfile[]>([]);
  const [matchesA, setMatchesA] = useState<MatchItem[]>([]);
  const [matchesB, setMatchesB] = useState<MatchItem[]>([]);
  const [pendingSentIds, setPendingSentIds] = useState<string[]>([]);
  const [blockedByMe, setBlockedByMe] = useState<string[]>([]);
  const [blockedMe, setBlockedMe] = useState<string[]>([]);
  const [notices, setNotices] = useState<NoticeItem[]>([]);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);
  const [cardsLoading, setCardsLoading] = useState(false);
  const [toast, setToast] = useState('');
  const [toastTimer, setToastTimer] = useState<ReturnType<typeof setTimeout> | null>(null);
  const [activeChatMatchId, setActiveChatMatchId] = useState<string | null>(null);
  const [showMobileMenu, setShowMobileMenu] = useState(false);

  const showToast = useCallback(
    (msg: string) => {
      if (toastTimer) clearTimeout(toastTimer);
      setToast(msg);
      const timer = setTimeout(() => setToast(''), 5000);
      setToastTimer(timer);
    },
    [toastTimer]
  );

  // Fetch student profile directly from Firestore
  const fetchProfile = useCallback(async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      setProfile(null);
      return;
    }

    const path = `students/${currentUser.uid}`;
    try {
      const snap = await getDoc(doc(db, 'students', currentUser.uid));
      if (!snap.exists()) {
        setProfile(null);
        return;
      }

      let collegeEmail = currentUser.email ?? undefined;
      try {
        const privateSnap = await getDoc(doc(db, 'students', currentUser.uid, 'private', 'details'));
        if (privateSnap.exists()) {
          const privData = privateSnap.data();
          if (typeof privData.college_email === 'string') {
            collegeEmail = privData.college_email;
          }
        }
      } catch {
        // Fallback to Firebase Auth email if private doc doesn't exist yet
      }

      setProfile({
        ...(snap.data() as Omit<StudentProfile, 'id'>),
        id: snap.id,
        college_email: collegeEmail,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }, []);

  // Listen to Firebase Auth State changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        if (wasSignedOut()) {
          await signOutEverywhere().catch(() => {});
          return;
        }
        if (await isSessionDead(currentUser)) {
          await signOutEverywhere().catch(() => {});
          return;
        }
      }

      setUser(currentUser);
      if (currentUser) {
        try {
          await fetchProfile();
        } catch (err) {
          console.error('Failed to load profile:', err);
          setProfile(null);
        }
      } else {
        setProfile(null);
        setRawCards([]);
        setMatchesA([]);
        setMatchesB([]);
        setPendingSentIds([]);
        setBlockedByMe([]);
        setBlockedMe([]);
        setNotices([]);
        setPendingRequestCount(0);
      }
      setAuthLoading(false);
    });

    return () => unsubscribe();
  }, [fetchProfile]);

  const matches = useMemo(() => {
    const byId = new Map<string, MatchItem>();
    for (const m of matchesA) byId.set(m.id, m);
    for (const m of matchesB) byId.set(m.id, m);
    return Array.from(byId.values());
  }, [matchesA, matchesB]);

  const blockedUserIds = useMemo(() => {
    return new Set([...blockedByMe, ...blockedMe]);
  }, [blockedByMe, blockedMe]);

  // Real-time Firestore subscriptions for matches, notifications, requests, and blocks
  useEffect(() => {
    if (!user) return;

    const matchesQueryA = query(collection(db, 'matches'), where('student_a_id', '==', user.uid));
    const unsubMatchesA = onSnapshot(
      matchesQueryA,
      (snapshot) => {
        const items = snapshot.docs
          .map((docSnap) => ({
            id: docSnap.id,
            ...(docSnap.data() as Omit<MatchItem, 'id' | 'otherId'>),
            otherId: docSnap.data().student_b_id as string,
          }))
          .filter((m) => m.status === 'active');
        setMatchesA(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'matches');
      }
    );

    const matchesQueryB = query(collection(db, 'matches'), where('student_b_id', '==', user.uid));
    const unsubMatchesB = onSnapshot(
      matchesQueryB,
      (snapshot) => {
        const items = snapshot.docs
          .map((docSnap) => ({
            id: docSnap.id,
            ...(docSnap.data() as Omit<MatchItem, 'id' | 'otherId'>),
            otherId: docSnap.data().student_a_id as string,
          }))
          .filter((m) => m.status === 'active');
        setMatchesB(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'matches');
      }
    );

    const noticesQuery = query(
      collection(db, 'notifications'),
      where('user_id', '==', user.uid),
      limit(30)
    );
    const unsubNotices = onSnapshot(
      noticesQuery,
      (snapshot) => {
        const items = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...(docSnap.data() as Omit<NoticeItem, 'id'>),
        }));
        items.sort((a, b) => {
          const tA = (a.created_at as { toMillis?: () => number })?.toMillis?.() ?? 0;
          const tB = (b.created_at as { toMillis?: () => number })?.toMillis?.() ?? 0;
          return tB - tA;
        });
        setNotices(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'notifications');
      }
    );

    const requestsQuery = query(collection(db, 'connect_requests'), where('to_id', '==', user.uid));
    const unsubRequests = onSnapshot(
      requestsQuery,
      (snapshot) => {
        const pendingCount = snapshot.docs.filter((d) => d.data().status === 'pending').length;
        setPendingRequestCount(pendingCount);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'connect_requests');
      }
    );

    const sentQuery = query(collection(db, 'connect_requests'), where('from_id', '==', user.uid));
    const unsubSent = onSnapshot(
      sentQuery,
      (snapshot) => {
        const ids = snapshot.docs
          .filter((d) => d.data().status === 'pending')
          .map((d) => String(d.data().to_id));
        setPendingSentIds(ids);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'connect_requests');
      }
    );

    const blocksOutQuery = query(collection(db, 'blocks'), where('blocker_id', '==', user.uid));
    const unsubBlocksOut = onSnapshot(
      blocksOutQuery,
      (snapshot) => {
        setBlockedByMe(snapshot.docs.map((d) => String(d.data().blocked_id)));
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'blocks');
      }
    );

    const blocksInQuery = query(collection(db, 'blocks'), where('blocked_id', '==', user.uid));
    const unsubBlocksIn = onSnapshot(
      blocksInQuery,
      (snapshot) => {
        setBlockedMe(snapshot.docs.map((d) => String(d.data().blocker_id)));
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'blocks');
      }
    );

    return () => {
      unsubMatchesA();
      unsubMatchesB();
      unsubNotices();
      unsubRequests();
      unsubSent();
      unsubBlocksOut();
      unsubBlocksIn();
    };
  }, [user]);

  // Fetch discovery recommendations directly from Firestore
  const fetchRecommendations = useCallback(async (): Promise<StudentProfile[]> => {
    if (!user || !profile?.is_profile_complete) return [];
    const studentsQuery = query(
      collection(db, 'students'),
      where('is_active', '==', true),
      where('is_profile_complete', '==', true),
      limit(50)
    );
    let snap;
    try {
      snap = await getDocs(studentsQuery);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'students');
    }

    return snap.docs
      .map((d) => ({ ...(d.data() as Omit<StudentProfile, 'id'>), id: d.id }))
      .filter((s) => s.id !== user.uid);
  }, [user, profile?.is_profile_complete]);

  const getRecommendations = useCallback(async () => {
    if (!user || !profile?.is_profile_complete) return;
    setCardsLoading(true);
    try {
      const peers = await fetchRecommendations();
      setRawCards(peers);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not load recommendations.';
      showToast(msg);
    } finally {
      setCardsLoading(false);
    }
  }, [user, profile?.is_profile_complete, fetchRecommendations, showToast]);

  useEffect(() => {
    if (!user || !profile?.is_profile_complete) return;
    let cancelled = false;
    void fetchRecommendations()
      .then((peers) => {
        if (!cancelled) {
          setRawCards(peers);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : 'Could not load recommendations.';
          showToast(msg);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user, profile?.is_profile_complete, fetchRecommendations, showToast]);

  const cards = useMemo(() => {
    const matchedIds = new Set(matches.map((m) => m.otherId));
    const sentIds = new Set(pendingSentIds);
    return rawCards
      .filter((s) => !matchedIds.has(s.id) && !sentIds.has(s.id) && !blockedUserIds.has(s.id))
      .slice(0, 30);
  }, [rawCards, matches, pendingSentIds, blockedUserIds]);

  // Send connection request directly via Firestore
  const handleConnect = async (
    student: StudentProfile,
    matchType: MatchType = 'friendship',
    message?: string
  ) => {
    if (!user || !profile) return;
    const requestId = `req_${user.uid}_${student.id}_${Date.now()}`;
    const notifId = `notif_${student.id}_${Date.now()}`;
    const trimmedMessage = message?.trim().slice(0, 200);

    const requestPayload: Record<string, unknown> = {
      from_id: user.uid,
      to_id: student.id,
      college_id: profile.college_id || 'campus_default',
      match_type: matchType,
      status: 'pending',
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    };
    if (trimmedMessage) {
      requestPayload.message = trimmedMessage;
    }

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'connect_requests', requestId), requestPayload);
      batch.set(doc(db, 'notifications', notifId), {
        user_id: student.id,
        type: 'connect_request',
        title: `New ${matchType} request`,
        body: trimmedMessage
          ? `${profile.full_name}: "${trimmedMessage.slice(0, 120)}"`
          : `${profile.full_name} wants to connect with you.`,
        is_read: false,
        created_at: serverTimestamp(),
      });
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `connect_requests/${requestId}`);
      }
      setRawCards((current) => current.filter((x) => x.id !== student.id));
      showToast(`Connection request sent to ${student.full_name}.`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not send connection request.');
      throw e;
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutEverywhere();
      setProfile(null);
      setUser(null);
      setView('discover');
    } catch (e) {
      console.error('Sign out error:', e);
    }
  };

  const openChat = (matchId: string) => {
    setActiveChatMatchId(matchId);
    setView('chat');
  };

  const goToView = (next: View) => {
    setView(next);
    setActiveChatMatchId(null);
    setShowMobileMenu(false);
  };

  const activeMatches = useMemo(
    () => matches.filter((x) => x.status === 'active' && !blockedUserIds.has(x.otherId)),
    [matches, blockedUserIds]
  );
  const unreadCount = useMemo(() => notices.filter((x) => !x.is_read).length, [notices]);

  if (authLoading) {
    return (
      <div className="splash">
        <div className="splash-content">
          <div className="brand-mark">C</div>
          <p className="splash-text">Loading…</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <ErrorBoundary>
        <AuthScreen />
      </ErrorBoundary>
    );
  }

  const isProfileIncomplete = !profile || !profile.is_profile_complete;

  return (
    <ErrorBoundary>
      <div className="app-shell">
        <header className="topbar">
          <button className="wordmark" onClick={() => goToView('discover')} aria-label="Campus Connect home">
            <b>campus</b><i>connect</i>
          </button>

          <div className="top-actions">
            <button
              className="icon-button"
              aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
              onClick={() => goToView('inbox')}
            >
              ♢{unreadCount > 0 && <sup>{unreadCount}</sup>}
            </button>
            <button
              className="icon-button mobile-menu-btn"
              aria-label="Menu"
              onClick={() => setShowMobileMenu(!showMobileMenu)}
            >
              ☰
            </button>
            <Avatar student={profile ?? undefined} size="small" />
          </div>

          {showMobileMenu && (
            <div className="mobile-menu" role="dialog" aria-label="Account menu">
              <div className="mobile-menu-user">
                <Avatar student={profile ?? undefined} size="small" />
                <div>
                  <strong>{profile?.full_name ?? user.displayName ?? 'Your account'}</strong>
                  <span>{profile?.college_email ?? user.email ?? 'Signed in'}</span>
                </div>
              </div>
              <button
                className="mobile-menu-signout"
                onClick={() => {
                  setShowMobileMenu(false);
                  void handleSignOut();
                }}
              >
                Sign out
              </button>
            </div>
          )}
        </header>

        <aside className="sidebar">
          <div className="college-pill">
            <span className="status-dot" />{' '}
            {profile?.verification_status === 'approved' ? 'VERIFIED CAMPUS' : 'CAMPUS MEMBER'}
          </div>

          <nav>
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                className={view === item.id ? 'active' : ''}
                onClick={() => {
                  setView(item.id);
                  setActiveChatMatchId(null);
                }}
              >
                <span>{item.icon}</span>
                {item.label}
                {item.id === 'requests' && pendingRequestCount > 0 && (
                  <span className="sidebar-badge">{pendingRequestCount}</span>
                )}
                {item.id === 'inbox' && unreadCount > 0 && (
                  <span className="sidebar-badge">{unreadCount}</span>
                )}
              </button>
            ))}
          </nav>

          <button className="signout" onClick={handleSignOut}>
            Sign out
          </button>
        </aside>

        {showMobileMenu && (
          <button
            className="mobile-backdrop"
            aria-label="Close menu"
            onClick={() => setShowMobileMenu(false)}
          />
        )}

        <main className="content">
          {isProfileIncomplete ? (
            <Verification profile={profile} onProfileUpdated={fetchProfile} />
          ) : view === 'chat' && activeChatMatchId ? (
            <ChatView
              matchId={activeChatMatchId}
              currentUserId={user.uid}
              currentUserCollegeId={profile?.college_id || 'campus_default'}
              onBack={() => {
                setView('connections');
                setActiveChatMatchId(null);
              }}
              onToast={showToast}
            />
          ) : view === 'discover' ? (
            <DiscoverView
              cards={cards}
              refresh={getRecommendations}
              onConnect={handleConnect}
              loading={cardsLoading}
            />
          ) : view === 'connections' ? (
            <ConnectionsView
              connections={activeMatches}
              onOpenChat={openChat}
            />
          ) : view === 'requests' ? (
            <RequestsView
              currentUserId={user.uid}
              onRequestHandled={() => void getRecommendations()}
              onToast={showToast}
            />
          ) : view === 'inbox' ? (
            <InboxView notices={notices} onToast={showToast} />
          ) : (
            <ProfileView
              profile={profile}
              onProfileUpdated={fetchProfile}
              onToast={showToast}
            />
          )}
        </main>

        <nav className="mobile-nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              className={view === item.id ? 'active' : ''}
              onClick={() => {
                setView(item.id);
                setActiveChatMatchId(null);
              }}
            >
              <span>
                {item.icon}
                {item.id === 'requests' && pendingRequestCount > 0 && (
                  <sup className="mobile-badge">{pendingRequestCount}</sup>
                )}
                {item.id === 'inbox' && unreadCount > 0 && (
                  <sup className="mobile-badge">{unreadCount}</sup>
                )}
              </span>
              <small>{item.label}</small>
            </button>
          ))}
        </nav>

        {toast && (
          <button className="toast" onClick={() => setToast('')} aria-live="polite">
            {toast} ×
          </button>
        )}
      </div>
    </ErrorBoundary>
  );
}
