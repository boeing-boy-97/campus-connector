import { useState, useEffect, useMemo } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../services/firebase';
import { handleFirestoreError, OperationType } from '../utils/firestoreErrors';
import { Avatar } from './Avatar';
import type { StudentProfile } from './Verification';

export type MatchItem = {
  id: string;
  student_a_id: string;
  student_b_id: string;
  status: string;
  match_type?: string;
  otherId: string;
  last_message_preview?: string;
  last_message_at?: unknown;
  matched_at?: unknown;
};

interface ConnectionsViewProps {
  connections: MatchItem[];
  onOpenChat: (matchId: string) => void;
}

function getTimestampMillis(ts: unknown): number {
  return (ts as { toMillis?: () => number })?.toMillis?.() ?? 0;
}

function formatRelativeTime(ts: unknown): string {
  const millis = getTimestampMillis(ts);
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

export function ConnectionsView({ connections, onOpenChat }: ConnectionsViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [matchTypeFilter, setMatchTypeFilter] = useState('all');
  const [profilesById, setProfilesById] = useState<Record<string, StudentProfile>>({});

  useEffect(() => {
    const missingIds = connections
      .map((c) => c.otherId)
      .filter((id) => Boolean(id) && !profilesById[id]);

    if (missingIds.length === 0) return;

    let cancelled = false;
    void Promise.all(
      Array.from(new Set(missingIds)).map(async (otherId) => {
        try {
          const snap = await getDoc(doc(db, 'students', otherId));
          if (snap.exists()) {
            return { ...(snap.data() as Omit<StudentProfile, 'id'>), id: snap.id };
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `students/${otherId}`);
        }
        return null;
      })
    ).then((loaded) => {
      if (cancelled) return;
      const updates: Record<string, StudentProfile> = {};
      for (const p of loaded) {
        if (p) updates[p.id] = p;
      }
      if (Object.keys(updates).length > 0) {
        setProfilesById((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [connections, profilesById]);

  const sortedAndFiltered = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return [...connections]
      .sort((a, b) => {
        const timeA = getTimestampMillis(a.last_message_at) || getTimestampMillis(a.matched_at);
        const timeB = getTimestampMillis(b.last_message_at) || getTimestampMillis(b.matched_at);
        return timeB - timeA;
      })
      .filter((match) => {
        if (matchTypeFilter !== 'all' && match.match_type !== matchTypeFilter) {
          return false;
        }
        if (!term) return true;
        const person = profilesById[match.otherId];
        return (
          person?.full_name?.toLowerCase().includes(term) ||
          person?.branch?.toLowerCase().includes(term) ||
          match.last_message_preview?.toLowerCase().includes(term)
        );
      });
  }, [connections, profilesById, searchTerm, matchTypeFilter]);

  return (
    <section>
      <div className="section-head">
        <div>
          <p className="eyebrow">YOUR NETWORK</p>
          <h1>Connections</h1>
          <p>Campus peers who matched with you. Recent chats appear first.</p>
        </div>
      </div>

      {connections.length > 0 && (
        <div className="search-filter-bar" style={{ marginBottom: 20 }}>
          <div className="search-input-wrap">
            <span className="search-icon">🔍</span>
            <input
              type="text"
              placeholder="Search connections or messages…"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="search-field"
              aria-label="Search connections"
            />
            {searchTerm && (
              <button
                className="clear-search"
                onClick={() => setSearchTerm('')}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>

          <select
            value={matchTypeFilter}
            onChange={(e) => setMatchTypeFilter(e.target.value)}
            className="filter-select"
            aria-label="Filter connections by type"
          >
            <option value="all">All Types ({connections.length})</option>
            <option value="friendship">Friendship</option>
            <option value="study">Study</option>
            <option value="hackathon">Hackathon</option>
            <option value="project">Project</option>
            <option value="dating">Dating</option>
          </select>
        </div>
      )}

      {sortedAndFiltered.length > 0 ? (
        <div className="list-card">
          {sortedAndFiltered.map((match) => {
            const person = profilesById[match.otherId];
            const activityTime = formatRelativeTime(match.last_message_at || match.matched_at);
            const matchTypeLabel = match.match_type
              ? match.match_type.charAt(0).toUpperCase() + match.match_type.slice(1)
              : 'Connected';
            return (
              <div className="connection" key={match.id}>
                <Avatar student={person} />
                <div className="connection-info">
                  <h2>{person?.full_name ?? 'Campus connection'}</h2>
                  <p className="connection-preview">
                    {match.last_message_preview
                      ? match.last_message_preview
                      : `${matchTypeLabel}${person?.branch ? ` · ${person.branch}` : ''}`}
                    {activityTime ? ` · ${activityTime}` : ''}
                  </p>
                </div>
                <div className="connection-actions">
                  <button className="secondary" onClick={() => onOpenChat(match.id)}>
                    Message
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <section className="empty-state compact">
          <div className="lock">♧</div>
          <h1>
            {searchTerm || matchTypeFilter !== 'all'
              ? 'No matching connections'
              : 'Your network starts here'}
          </h1>
          <p>
            {searchTerm || matchTypeFilter !== 'all'
              ? 'Try clearing your search or switching the connection type filter.'
              : 'Send a connection request from Discover. Once accepted by your campus peer, you can start a conversation.'}
          </p>
        </section>
      )}
    </section>
  );
}
