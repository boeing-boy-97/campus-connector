import { useState, useEffect, useRef, useCallback } from 'react';
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
  getDoc,
  serverTimestamp,
  updateDoc,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import { db } from '../services/firebase';
import { handleFirestoreError, OperationType } from '../utils/firestoreErrors';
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
  onBack: () => void;
}

export function ChatView({ matchId, currentUserId, onBack }: ChatViewProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [participants, setParticipants] = useState<string[]>([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [otherUser, setOtherUser] = useState<StudentProfile | null>(null);
  const [loadedMatchId, setLoadedMatchId] = useState<string | null>(null);
  const loading = loadedMatchId !== matchId;
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const fetchOtherUser = async () => {
      try {
        let matchSnap;
        try {
          matchSnap = await getDoc(doc(db, 'matches', matchId));
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `matches/${matchId}`);
        }
        if (!matchSnap.exists()) return;
        const matchData = matchSnap.data();
        const aId = String(matchData.student_a_id || '');
        const bId = String(matchData.student_b_id || '');
        if (aId && bId) {
          setParticipants([aId, bId]);
        }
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
      } catch (e) {
        console.error('Failed to load other user:', e);
      }
    };
    void fetchOtherUser();
  }, [matchId, currentUserId]);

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

  const handleSend = async () => {
    const text = inputText.trim().slice(0, 2000);
    if (!text || sending) return;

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
    } finally {
      setSending(false);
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

  return (
    <section className="chat-view">
      <div className="chat-header">
        <button className="chat-back" onClick={onBack} aria-label="Go back">
          ←
        </button>
        <Avatar student={otherUser ?? undefined} size="small" />
        <div className="chat-header-info">
          <h2>{otherUser?.full_name ?? 'Campus connection'}</h2>
          <p>{otherUser?.branch}{otherUser?.year ? ` · Year ${otherUser.year}` : ''}</p>
        </div>
        <button
          className="icon-button chat-more"
          aria-label="More options"
          title="More options"
        >
          ⋯
        </button>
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
    </section>
  );
}
