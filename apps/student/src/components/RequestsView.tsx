import { useState, useEffect, useCallback } from 'react';
import {
  collection,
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
import { Avatar } from './Avatar';
import type { StudentProfile } from './Verification';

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
  onRequestHandled?: () => void;
}

export function RequestsView({ currentUserId, onRequestHandled }: RequestsViewProps) {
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
      const matchId = `match_${[reqItem.from_id, reqItem.to_id].sort().join('_')}`;
      const notifId = `notif_${reqItem.from_id}_${Date.now()}`;

      try {
        const existingMatchSnap = await getDoc(doc(db, 'matches', matchId)).catch(() => null);
        const batch = writeBatch(db);
        batch.update(doc(db, 'connect_requests', reqItem.id), {
          status: 'accepted',
          updated_at: serverTimestamp(),
        });
        if (!existingMatchSnap?.exists()) {
          batch.set(doc(db, 'matches', matchId), {
            student_a_id: reqItem.from_id,
            student_b_id: reqItem.to_id,
            college_id: reqItem.college_id || 'campus_default',
            match_type: reqItem.match_type || 'friendship',
            status: 'active',
            matched_at: serverTimestamp(),
            updated_at: serverTimestamp(),
          });
        }
        batch.set(doc(db, 'notifications', notifId), {
          user_id: reqItem.from_id,
          type: 'new_match',
          title: 'New connection match!',
          body: 'Your connection request was accepted. Start chatting now.',
          is_read: false,
          created_at: serverTimestamp(),
        });

        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `matches/${matchId}`);
        }
        onRequestHandled?.();
      } catch (e) {
        console.error('Failed to accept request:', e);
        setActionError('Could not accept request. Please try again.');
      } finally {
        setHandlingId(null);
      }
    },
    [onRequestHandled]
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
    } catch (e) {
      console.error('Failed to decline request:', e);
      setActionError('Could not decline request. Please try again.');
    } finally {
      setHandlingId(null);
    }
  }, []);

  const activeRequests = activeTab === 'incoming' ? incomingRequests : sentRequests;

  return (
    <section>
      <div className="section-head">
        <div>
          <p className="eyebrow">CONNECTION REQUESTS</p>
          <h1>Requests</h1>
          <p>Review incoming requests and track your sent requests.</p>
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
          {activeRequests.map((req) => (
            <article className="request-item" key={req.id}>
              <Avatar student={req.senderProfile} />
              <div className="request-info">
                <h2>{req.senderProfile?.full_name ?? 'Campus student'}</h2>
                <p>
                  {req.senderProfile?.branch}
                  {req.senderProfile?.year ? ` · Year ${req.senderProfile.year}` : ''}
                  {req.match_type ? ` · ${req.match_type}` : ''}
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
                <span className="request-pending-badge">Pending</span>
              )}
            </article>
          ))}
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
