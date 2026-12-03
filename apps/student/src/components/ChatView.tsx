import { useState, useEffect, useRef, useCallback } from 'react';
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import { db } from '../services/firebase';
import { handleFirestoreError, OperationType } from '../utils/firestoreErrors';
import { sanitizeDocId } from '../utils/campus';
import { Avatar } from './Avatar';
import type { StudentProfile } from './Verification';

export interface Message {
  id: string;
  match_id: string;
  sender_id: string;
  participants?: string[];
  text?: string;
  media_url?: string;
  media_type?: string;
  sent_at?: Timestamp;
  read_at?: Timestamp | null;
  is_deleted: boolean;
}

interface ChatViewProps {
  matchId: string;
  currentUserId: string;
  currentUserCollegeId?: string;
  blockedUserIds?: Set<string>;
  onBack: () => void;
  onToast?: (msg: string) => void;
}

const REPORT_REASONS = [
  { value: 'Harassment or abusive behavior', label: 'Harassment or abusive behavior' },
  { value: 'Spam or solicitation', label: 'Spam or solicitation' },
  { value: 'Fake or impersonating profile', label: 'Fake or impersonating profile' },
  { value: 'Inappropriate content', label: 'Inappropriate content' },
  { value: 'Other safety concern', label: 'Other safety concern' },
];

export function ChatView({
  matchId,
  currentUserId,
  currentUserCollegeId = 'campus_default',
  blockedUserIds,
  onBack,
  onToast,
}: ChatViewProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [participants, setParticipants] = useState<string[]>([]);
  const [matchStatus, setMatchStatus] = useState<string>('active');
  const [matchType, setMatchType] = useState<string>('');
  const [matchNotFound, setMatchNotFound] = useState(false);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [otherUser, setOtherUser] = useState<StudentProfile | null>(null);
  const [loadedMatchId, setLoadedMatchId] = useState<string | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [activeModal, setActiveModal] = useState<'profile' | 'unmatch' | 'block' | 'report' | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [reportReason, setReportReason] = useState(REPORT_REASONS[0].value);
  const [reportDescription, setReportDescription] = useState('');

  const loading = loadedMatchId !== matchId;
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsubMatch = onSnapshot(
      doc(db, 'matches', matchId),
      async (matchSnap) => {
        if (!matchSnap.exists()) {
          setMatchNotFound(true);
          setLoadedMatchId(matchId);
          return;
        }
        setMatchNotFound(false);
        const matchData = matchSnap.data();
        const aId = String(matchData.student_a_id || '');
        const bId = String(matchData.student_b_id || '');
        if (aId && bId) {
          setParticipants([aId, bId]);
        }
        setMatchStatus(String(matchData.status || 'active'));
        setMatchType(String(matchData.match_type || ''));

        const otherId = aId === currentUserId ? bId : aId;
        if (!otherId) return;
        try {
          const studentSnap = await getDoc(doc(db, 'students', otherId));
          if (studentSnap.exists()) {
            setOtherUser({ ...(studentSnap.data() as Omit<StudentProfile, 'id'>), id: studentSnap.id });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `students/${otherId}`);
        }
      },
      (err) => {
        setLoadedMatchId(matchId);
        handleFirestoreError(err, OperationType.GET, `matches/${matchId}`);
      }
    );

    return () => unsubMatch();
  }, [matchId, currentUserId]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const markMessagesRead = useCallback(
    async (unreadMsgs: Message[]) => {
      const toMark = unreadMsgs.filter(
        (m) => m.sender_id !== currentUserId && !m.read_at
      );
      if (toMark.length === 0) return;

      await Promise.all(
        toMark.map(async (m) => {
          try {
            await updateDoc(doc(db, 'messages', m.id), {
              read_at: serverTimestamp(),
            });
          } catch {
            // Non-fatal read receipt update
          }
        })
      );
    },
    [currentUserId]
  );

  useEffect(() => {
    const messagesQuery = query(
      collection(db, 'messages'),
      where('participants', 'array-contains', currentUserId)
    );

    const unsubscribe = onSnapshot(
      messagesQuery,
      (snapshot) => {
        const msgs = snapshot.docs
          .map((d) => ({
            id: d.id,
            ...d.data(),
          }) as Message)
          .filter((m) => m.match_id === matchId && !m.is_deleted)
          .sort((a, b) => {
            const tA = a.sent_at?.toMillis?.() ?? Date.now();
            const tB = b.sent_at?.toMillis?.() ?? Date.now();
            return tA - tB;
          });
        setMessages(msgs);
        setLoadedMatchId(matchId);
        void markMessagesRead(msgs);
      },
      (error) => {
        setLoadedMatchId(matchId);
        handleFirestoreError(error, OperationType.LIST, 'messages');
      }
    );

    return () => unsubscribe();
  }, [matchId, currentUserId, markMessagesRead]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const otherId = otherUser?.id ?? participants.find((p) => p !== currentUserId);
  const isBlocked = Boolean(otherId && blockedUserIds?.has(otherId));
  const canSendMessage = matchStatus === 'active' && !matchNotFound && !isBlocked;

  const handleSend = async () => {
    const text = inputText.trim().slice(0, 2000);
    if (!text || sending || !canSendMessage) return;

    setSending(true);
    setInputText('');
    try {
      let msgParticipants = participants;
      if (msgParticipants.length !== 2) {
        const matchSnap = await getDoc(doc(db, 'matches', matchId));
        if (matchSnap.exists()) {
          const data = matchSnap.data();
          const aId = String(data.student_a_id || '');
          const bId = String(data.student_b_id || '');
          if (aId && bId) {
            msgParticipants = [aId, bId];
            setParticipants(msgParticipants);
          }
        }
      }
      if (msgParticipants.length !== 2) {
        msgParticipants = otherUser ? [currentUserId, otherUser.id] : [currentUserId, currentUserId];
      }

      const messageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const batch = writeBatch(db);
      batch.set(doc(db, 'messages', messageId), {
        match_id: matchId,
        sender_id: currentUserId,
        participants: msgParticipants,
        text,
        is_deleted: false,
        sent_at: serverTimestamp(),
      });
      batch.update(doc(db, 'matches', matchId), {
        last_message_preview: text.slice(0, 200),
        last_message_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `messages/${messageId}`);
      }
      inputRef.current?.focus();
    } catch (e) {
      console.error('Failed to send message:', e);
      setInputText(text);
      onToast?.('Could not send message. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const handleUnmatch = async () => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      try {
        await updateDoc(doc(db, 'matches', matchId), {
          status: 'unmatched',
          updated_at: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `matches/${matchId}`);
      }
      setActiveModal(null);
      onToast?.(`Unmatched with ${otherUser?.full_name ?? 'connection'}.`);
      onBack();
    } catch {
      onToast?.('Could not unmatch right now.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleBlockUser = async () => {
    if (!otherId || actionBusy) return;
    setActionBusy(true);
    const blockId = sanitizeDocId(`blk_${currentUserId}_${otherId}`);
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'blocks', blockId), {
        blocker_id: currentUserId,
        blocked_id: otherId,
        created_at: serverTimestamp(),
      });
      if (matchStatus === 'active') {
        batch.update(doc(db, 'matches', matchId), {
          status: 'unmatched',
          updated_at: serverTimestamp(),
        });
      }
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `blocks/${blockId}`);
      }
      setActiveModal(null);
      onToast?.(`${otherUser?.full_name ?? 'User'} has been blocked.`);
      onBack();
    } catch {
      onToast?.('Could not block user right now.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otherId || actionBusy) return;
    setActionBusy(true);
    const reportId = sanitizeDocId(`rep_${currentUserId}_${otherId}_${Date.now()}`);
    const trimmedDesc = reportDescription.trim().slice(0, 1000);
    const payload: Record<string, unknown> = {
      reporter_id: currentUserId,
      reported_id: otherId,
      college_id: otherUser?.college_id || currentUserCollegeId || 'campus_default',
      reason: reportReason.slice(0, 100),
      status: 'pending',
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    };
    if (trimmedDesc) {
      payload.description = trimmedDesc;
    }

    try {
      try {
        await setDoc(doc(db, 'reports', reportId), payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `reports/${reportId}`);
      }
      setActiveModal(null);
      setReportDescription('');
      onToast?.('Report submitted for moderation review.');
    } catch {
      onToast?.('Could not submit report right now.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const formatTime = (timestamp?: Timestamp | null) => {
    if (!timestamp) return '';
    const date = timestamp.toDate();
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const formatDate = (timestamp?: Timestamp | null) => {
    if (!timestamp) return 'Today';
    const date = timestamp.toDate();
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    if (date.toDateString() === today.toDateString()) return 'Today';
    if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  };

  const groupedMessages: { date: string; messages: Message[] }[] = [];
  let currentDate = '';
  messages.forEach((msg) => {
    const msgDate = formatDate(msg.sent_at);
    if (msgDate !== currentDate) {
      currentDate = msgDate;
      groupedMessages.push({ date: msgDate, messages: [msg] });
    } else {
      groupedMessages[groupedMessages.length - 1].messages.push(msg);
    }
  });

  const activeIntents = otherUser?.intent_flags
    ? Object.entries(otherUser.intent_flags)
        .filter(([, enabled]) => enabled)
        .map(([k]) => k.charAt(0).toUpperCase() + k.slice(1))
    : [];

  if (matchNotFound) {
    return (
      <section className="empty-state compact">
        <div className="lock">💬</div>
        <h1>Conversation unavailable</h1>
        <p>This connection could not be found or is no longer accessible.</p>
        <button type="button" className="secondary" onClick={onBack}>
          ← Back to Connections
        </button>
      </section>
    );
  }

  return (
    <section className="chat-view">
      <div className="chat-header">
        <button className="chat-back" onClick={onBack} aria-label="Go back">
          ←
        </button>
        <Avatar student={otherUser ?? undefined} size="small" />
        <div className="chat-header-info">
          <h2>{otherUser?.full_name ?? 'Campus connection'}</h2>
          <p>
            {otherUser?.branch}
            {otherUser?.year ? ` · Year ${otherUser.year}` : ''}
            {matchType ? ` · ${matchType.charAt(0).toUpperCase() + matchType.slice(1)}` : ''}
          </p>
        </div>

        <div className="chat-header-menu-wrap" ref={menuWrapRef}>
          <button
            type="button"
            className="icon-button chat-more"
            aria-label="Conversation options"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            ⋯
          </button>

          {menuOpen && (
            <div className="chat-dropdown" role="menu">
              {otherUser && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setActiveModal('profile');
                  }}
                >
                  View profile
                </button>
              )}
              {matchStatus === 'active' && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setActiveModal('unmatch');
                  }}
                >
                  Unmatch
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setActiveModal('report');
                }}
              >
                Report user
              </button>
              <button
                type="button"
                role="menuitem"
                className="danger"
                onClick={() => {
                  setMenuOpen(false);
                  setActiveModal('block');
                }}
              >
                Block user
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="chat-messages" ref={messagesContainerRef}>
        {loading ? (
          <div className="chat-loading">
            <div className="button-spinner" /> Loading messages…
          </div>
        ) : (
          <>
            {messages.length === 0 ? (
              <div className="chat-empty">
                <div className="chat-empty-icon">👋</div>
                <p>
                  Say hello to <strong>{otherUser?.full_name ?? 'your peer'}</strong>!
                  <br />
                  You matched — start a conversation.
                </p>
              </div>
            ) : (
              groupedMessages.map((group) => (
                <div key={group.date}>
                  <div className="chat-date-divider">
                    <span>{group.date}</span>
                  </div>
                  {group.messages.map((msg) => {
                    const isMine = msg.sender_id === currentUserId;
                    return (
                      <div
                        key={msg.id}
                        className={`chat-bubble-wrap ${isMine ? 'mine' : 'theirs'}`}
                      >
                        <div className="chat-bubble">
                          <p>{msg.text}</p>
                          <span className="chat-time">
                            {formatTime(msg.sent_at)}
                            {isMine && msg.read_at && (
                              <span className="chat-read-receipt">✓✓</span>
                            )}
                            {isMine && !msg.read_at && (
                              <span className="chat-sent-receipt">✓</span>
                            )}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))
            )}
            <div ref={messagesEndRef} />
          </>
        )}
      </div>

      {!canSendMessage ? (
        <div className="chat-status-banner">
          {isBlocked
            ? 'Messaging is unavailable because this user is blocked.'
            : 'This connection is no longer active. You can still view earlier messages or go back.'}
        </div>
      ) : (
        <div className="chat-input-bar">
          <input
            ref={inputRef}
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type a message…"
            disabled={sending}
            maxLength={2000}
            className="chat-input"
            aria-label="Message input"
          />
          <button
            className="chat-send-btn"
            onClick={handleSend}
            disabled={!inputText.trim() || sending}
            aria-label="Send message"
          >
            {sending ? '…' : '→'}
          </button>
        </div>
      )}

      {activeModal === 'profile' && otherUser && (
        <div
          className="app-modal-overlay"
          onMouseDown={(e) => e.target === e.currentTarget && setActiveModal(null)}
        >
          <div className="app-modal-panel" role="dialog" aria-modal="true" aria-labelledby="chat-peer-name">
            <div className="app-modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <Avatar student={otherUser} size="normal" />
                <div>
                  <span className={`verified ${otherUser.verification_status === 'approved' ? '' : 'is-pending'}`}>
                    {otherUser.verification_status === 'approved' ? '✓ VERIFIED STUDENT' : 'CAMPUS PEER'}
                  </span>
                  <h2 id="chat-peer-name">{otherUser.full_name}</h2>
                  <p style={{ margin: 0, color: '#68736d', fontSize: 13 }}>
                    {otherUser.branch}
                    {otherUser.year ? ` · Year ${otherUser.year}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="app-modal-close"
                onClick={() => setActiveModal(null)}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <div style={{ display: 'grid', gap: 14 }}>
              <div>
                <p className="eyebrow">ABOUT</p>
                <p style={{ margin: 0, color: '#394640', lineHeight: 1.6 }}>{otherUser.bio}</p>
              </div>
              {activeIntents.length > 0 && (
                <div>
                  <p className="eyebrow">OPEN TO</p>
                  <p style={{ margin: 0, color: '#394640', fontSize: 14 }}>
                    {activeIntents.join(' · ')}
                  </p>
                </div>
              )}
              {otherUser.interests && otherUser.interests.length > 0 && (
                <div>
                  <p className="eyebrow">INTERESTS & SKILLS</p>
                  <div className="tags" style={{ margin: '6px 0 0' }}>
                    {otherUser.interests.map((tag) => (
                      <span key={tag}>{tag}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="app-modal-actions">
              <button type="button" className="secondary" onClick={() => setActiveModal(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {activeModal === 'unmatch' && (
        <div
          className="app-modal-overlay"
          onMouseDown={(e) => e.target === e.currentTarget && !actionBusy && setActiveModal(null)}
        >
          <div className="app-modal-panel" role="dialog" aria-modal="true" aria-labelledby="unmatch-title">
            <div className="app-modal-head">
              <div>
                <p className="eyebrow">CONNECTION</p>
                <h2 id="unmatch-title">Unmatch with {otherUser?.full_name ?? 'this peer'}?</h2>
              </div>
              <button
                type="button"
                className="app-modal-close"
                onClick={() => !actionBusy && setActiveModal(null)}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <p style={{ margin: 0, color: '#46534c', lineHeight: 1.6 }}>
              This will end your match and remove this conversation from your active connections.
            </p>
            <div className="app-modal-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setActiveModal(null)}
                disabled={actionBusy}
              >
                Keep match
              </button>
              <button
                type="button"
                className="delete-account-btn"
                onClick={handleUnmatch}
                disabled={actionBusy}
              >
                {actionBusy ? 'Updating…' : 'Confirm unmatch'}
              </button>
            </div>
          </div>
        </div>
      )}

      {activeModal === 'block' && (
        <div
          className="app-modal-overlay"
          onMouseDown={(e) => e.target === e.currentTarget && !actionBusy && setActiveModal(null)}
        >
          <div className="app-modal-panel" role="dialog" aria-modal="true" aria-labelledby="block-title">
            <div className="app-modal-head">
              <div>
                <p className="eyebrow" style={{ color: '#b42318' }}>SAFETY</p>
                <h2 id="block-title">Block {otherUser?.full_name ?? 'this user'}?</h2>
              </div>
              <button
                type="button"
                className="app-modal-close"
                onClick={() => !actionBusy && setActiveModal(null)}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <p style={{ margin: 0, color: '#46534c', lineHeight: 1.6 }}>
              Blocking immediately ends this match and hides each other from Discover and Connections. You can manage blocked users anytime in Profile Settings.
            </p>
            <div className="app-modal-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setActiveModal(null)}
                disabled={actionBusy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="delete-account-btn"
                onClick={handleBlockUser}
                disabled={actionBusy}
              >
                {actionBusy ? 'Blocking…' : 'Block user'}
              </button>
            </div>
          </div>
        </div>
      )}

      {activeModal === 'report' && (
        <div
          className="app-modal-overlay"
          onMouseDown={(e) => e.target === e.currentTarget && !actionBusy && setActiveModal(null)}
        >
          <div className="app-modal-panel" role="dialog" aria-modal="true" aria-labelledby="report-title">
            <div className="app-modal-head">
              <div>
                <p className="eyebrow" style={{ color: '#b42318' }}>MODERATION</p>
                <h2 id="report-title">Report {otherUser?.full_name ?? 'user'}</h2>
              </div>
              <button
                type="button"
                className="app-modal-close"
                onClick={() => !actionBusy && setActiveModal(null)}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <form onSubmit={handleSubmitReport}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#2c3a33', marginBottom: 14 }}>
                Reason
                <select
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  style={{
                    display: 'block',
                    width: '100%',
                    marginTop: 8,
                    padding: '11px 14px',
                    borderRadius: 12,
                    border: '1px solid #d4d8d0',
                    background: '#fff',
                    fontSize: 14,
                  }}
                >
                  {REPORT_REASONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#2c3a33' }}>
                Additional details (optional)
                <textarea
                  value={reportDescription}
                  onChange={(e) => setReportDescription(e.target.value)}
                  maxLength={1000}
                  rows={4}
                  placeholder="Share context so campus moderators can review quickly…"
                  style={{
                    display: 'block',
                    width: '100%',
                    marginTop: 8,
                    padding: '12px 14px',
                    borderRadius: 12,
                    border: '1px solid #d4d8d0',
                    fontSize: 14,
                    resize: 'vertical',
                  }}
                />
              </label>

              <div className="app-modal-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setActiveModal(null)}
                  disabled={actionBusy}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="delete-account-btn"
                  disabled={actionBusy}
                >
                  {actionBusy ? 'Submitting…' : 'Submit report'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
