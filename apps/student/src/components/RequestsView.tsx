import { useState, useEffect, useCallback } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../services/firebase';
import { handleFirestoreError, OperationType } from '../utils/firestoreErrors';
import { sanitizeDocId } from '../utils/campus';
import { Avatar } from './Avatar';
import type { StudentProfile } from './Verification';
import type { MatchItem } from './ConnectionsView';

export interface ConnectRequest {
  id: string;
  from_id: string;
  to_id: string;
  college_id?: string;
  match_type?: string;
  message?: string;
  status: string;
  created_at?: unknown;
}

interface RequestWithProfile extends ConnectRequest {
  senderProfile?: StudentProfile;
}

interface RequestsViewProps {
  currentUserId: string;
  currentUserName?: string;
  activeMatches?: MatchItem[];
  onRequestHandled?: () => void;
  onOpenChat?: (matchId: string) => void;
  onToast?: (msg: string) => void;
}

function formatCreatedAt(ts: unknown): string {
  const millis = (ts as { toMillis?: () => number })?.toMillis?.() ?? 0;
  if (!millis) return '';
  const diffMins = Math.floor((Date.now() - millis) / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(millis).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export function RequestsView({
  currentUserId,
  currentUserName,
  activeMatches = [],
  onRequestHandled,
  onOpenChat,
  onToast,
}: RequestsViewProps) {
  const [incomingRequests, setIncomingRequests] = useState<RequestWithProfile[]>([]);
  const [sentRequests, setSentRequests] = useState<RequestWithProfile[]>([]);
  const [loadedUserId, setLoadedUserId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'incoming' | 'sent'>('incoming');
  const [handlingId, setHandlingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const loading = loadedUserId !== currentUserId;

  useEffect(() => {
    const incomingQuery = query(
      collection(db, 'connect_requests'),
      where('to_id', '==', currentUserId)
    );

    const unsubIncoming = onSnapshot(
      incomingQuery,
      async (snapshot) => {
        const pendingDocs = snapshot.docs.filter((d) => d.data().status === 'pending');
        const requests: RequestWithProfile[] = await Promise.all(
          pendingDocs.map(async (d) => {
            const data = d.data() as ConnectRequest;
            const req: RequestWithProfile = { ...data, id: d.id };

            try {
              const senderSnap = await getDoc(doc(db, 'students', data.from_id));
              if (senderSnap.exists()) {
                req.senderProfile = { ...(senderSnap.data() as Omit<StudentProfile, 'id'>), id: senderSnap.id };
              }
            } catch {
              // Continue if peer profile is unavailable
            }

            return req;
          })
        );
        requests.sort((a, b) => {
          const tA = (a.created_at as { toMillis?: () => number })?.toMillis?.() ?? 0;
          const tB = (b.created_at as { toMillis?: () => number })?.toMillis?.() ?? 0;
          return tB - tA;
        });
        setIncomingRequests(requests);
        setLoadedUserId(currentUserId);
      },
      (error) => {
        setLoadedUserId(currentUserId);
        handleFirestoreError(error, OperationType.LIST, 'connect_requests');
      }
    );

    const sentQuery = query(
      collection(db, 'connect_requests'),
      where('from_id', '==', currentUserId)
    );

    const unsubSent = onSnapshot(
      sentQuery,
      async (snapshot) => {
        const pendingDocs = snapshot.docs.filter((d) => d.data().status === 'pending');
        const requests: RequestWithProfile[] = await Promise.all(
          pendingDocs.map(async (d) => {
            const data = d.data() as ConnectRequest;
            const req: RequestWithProfile = { ...data, id: d.id };

            try {
              const targetSnap = await getDoc(doc(db, 'students', data.to_id));
              if (targetSnap.exists()) {
                req.senderProfile = { ...(targetSnap.data() as Omit<StudentProfile, 'id'>), id: targetSnap.id };
              }
            } catch {
              // Continue if peer profile is unavailable
            }

            return req;
          })
        );
        requests.sort((a, b) => {
          const tA = (a.created_at as { toMillis?: () => number })?.toMillis?.() ?? 0;
          const tB = (b.created_at as { toMillis?: () => number })?.toMillis?.() ?? 0;
          return tB - tA;
        });
        setSentRequests(requests);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'connect_requests');
      }
    );

    return () => {
      unsubIncoming();
      unsubSent();
    };
  }, [currentUserId]);

  const handleAccept = useCallback(
    async (reqItem: RequestWithProfile) => {
      setHandlingId(reqItem.id);
      setActionError('');

      const existingActive = activeMatches.find(
        (m) => m.status === 'active' && m.otherId === reqItem.from_id
      );
      const matchId =
        existingActive?.id ??
        sanitizeDocId(`match_${[reqItem.from_id, reqItem.to_id].sort().join('_')}_${Date.now()}`);
      const notifId = sanitizeDocId(`notif_${reqItem.from_id}_${Date.now()}`);

      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'connect_requests', reqItem.id), {
          status: 'accepted',
          updated_at: serverTimestamp(),
        });

        if (!existingActive) {
          batch.set(doc(db, 'matches', matchId), {
            student_a_id: reqItem.from_id,
            student_b_id: reqItem.to_id,
            college_id: reqItem.college_id || 'campus_default',
            match_type: reqItem.match_type || 'friendship',
            status: 'active',
            matched_at: serverTimestamp(),
            updated_at: serverTimestamp(),
          });
          batch.set(doc(db, 'notifications', notifId), {
            user_id: reqItem.from_id,
            type: 'new_match',
            title: 'New connection match!',
            body: `${currentUserName || 'A campus peer'} accepted your connection request. Say hello!`,
            is_read: false,
            created_at: serverTimestamp(),
          });
        }

        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `matches/${matchId}`);
        }
        onToast?.(`Connected with ${reqItem.senderProfile?.full_name ?? 'peer'}!`);
        onRequestHandled?.();
        if (onOpenChat) {
          onOpenChat(matchId);
        }
      } catch (e) {
        console.error('Failed to accept request:', e);
        setActionError('Could not accept request. Please try again.');
      } finally {
        setHandlingId(null);
      }
    },
    [activeMatches, currentUserName, onOpenChat, onRequestHandled, onToast]
  );

  const handleDecline = useCallback(async (requestId: string) => {
    setHandlingId(requestId);
    setActionError('');
    try {
      try {
        await updateDoc(doc(db, 'connect_requests', requestId), {
          status: 'declined',
          updated_at: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `connect_requests/${requestId}`);
      }
      onToast?.('Request declined.');
    } catch (e) {
      console.error('Failed to decline request:', e);
      setActionError('Could not decline request. Please try again.');
    } finally {
      setHandlingId(null);
    }
  }, [onToast]);

  const handleCancelSent = useCallback(async (reqItem: RequestWithProfile) => {
    setHandlingId(reqItem.id);
    setActionError('');
    try {
      try {
        await deleteDoc(doc(db, 'connect_requests', reqItem.id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `connect_requests/${reqItem.id}`);
      }
      onToast?.(`Withdrew request to ${reqItem.senderProfile?.full_name ?? 'peer'}.`);
      onRequestHandled?.();
    } catch (e) {
      console.error('Failed to withdraw request:', e);
      setActionError('Could not withdraw request. Please try again.');
    } finally {
      setHandlingId(null);
    }
  }, [onRequestHandled, onToast]);

  const activeRequests = activeTab === 'incoming' ? incomingRequests : sentRequests;

  return (
    <section>
      <div className="section-head">
        <div>
          <p className="eyebrow">CONNECTION REQUESTS</p>
          <h1>Requests</h1>
          <p>Review incoming requests and manage your sent requests.</p>
        </div>
      </div>

      {actionError && (
        <p className="form-error-text" role="alert" style={{ marginBottom: 12 }}>
          {actionError}
        </p>
      )}

      <div className="requests-tabs">
        <button
          className={`requests-tab ${activeTab === 'incoming' ? 'active' : ''}`}
          onClick={() => setActiveTab('incoming')}
        >
          Incoming
          {incomingRequests.length > 0 && (
            <span className="requests-badge">{incomingRequests.length}</span>
          )}
        </button>
        <button
          className={`requests-tab ${activeTab === 'sent' ? 'active' : ''}`}
          onClick={() => setActiveTab('sent')}
        >
          Sent
          {sentRequests.length > 0 && (
            <span className="requests-badge">{sentRequests.length}</span>
          )}
        </button>
      </div>

      {loading ? (
        <div className="list-card">
          {[1, 2, 3].map((n) => (
            <div className="connection skeleton-card" key={n} style={{ minHeight: 80 }}>
              <div className="skeleton-avatar" style={{ width: 54, height: 54, position: 'relative', top: 0, left: 0 }} />
              <div style={{ flex: 1 }}>
                <div className="skeleton-line title" style={{ marginTop: 0, width: '60%' }} />
                <div className="skeleton-line sub" style={{ width: '40%' }} />
              </div>
            </div>
          ))}
        </div>
      ) : activeRequests.length > 0 ? (
        <div className="list-card">
          {activeRequests.map((req) => {
            const age = formatCreatedAt(req.created_at);
            return (
              <article className="request-item" key={req.id}>
                <Avatar student={req.senderProfile} />
                <div className="request-info">
                  <h2>{req.senderProfile?.full_name ?? 'Campus student'}</h2>
                  <p>
                    {req.senderProfile?.branch}
                    {req.senderProfile?.year ? ` · Year ${req.senderProfile.year}` : ''}
                    {req.match_type ? ` · ${req.match_type.charAt(0).toUpperCase() + req.match_type.slice(1)}` : ''}
                    {age ? ` · ${age}` : ''}
                  </p>
                  {req.message && <p className="request-message">"{req.message}"</p>}
                </div>

                {activeTab === 'incoming' ? (
                  <div className="request-actions">
                    <button
                      className="request-accept"
                      onClick={() => handleAccept(req)}
                      disabled={handlingId === req.id}
                    >
                      {handlingId === req.id ? '…' : '✓ Accept'}
                    </button>
                    <button
                      className="request-decline"
                      onClick={() => handleDecline(req.id)}
                      disabled={handlingId === req.id}
                    >
                      Decline
                    </button>
                  </div>
                ) : (
                  <div className="request-actions">
                    <button
                      className="request-decline"
                      onClick={() => handleCancelSent(req)}
                      disabled={handlingId === req.id}
                    >
                      {handlingId === req.id ? 'Withdrawing…' : 'Withdraw'}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <section className="empty-state compact">
          <div className="lock">{activeTab === 'incoming' ? '💌' : '📤'}</div>
          <h1>
            {activeTab === 'incoming'
              ? 'No incoming requests'
              : 'No sent requests'}
          </h1>
          <p>
            {activeTab === 'incoming'
              ? 'When someone sends you a connection request, it will appear here.'
              : 'Requests you send to peers from Discover will appear here.'}
          </p>
        </section>
      )}
    </section>
  );
}
