import { useEffect, useState } from 'react';
import { deleteDoc, doc, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../services/firebase';
import { handleFirestoreError, OperationType } from '../utils/firestoreErrors';

export type NoticeItem = {
  id: string;
  title?: string;
  body?: string;
  type?: string;
  is_read?: boolean;
  created_at?: unknown;
};

interface InboxViewProps {
  notices: NoticeItem[];
  onNoticesViewed?: () => void;
  onNavigate?: (target: 'requests' | 'connections' | 'profile') => void;
  onToast?: (msg: string) => void;
}

function getNoticeDestination(type?: string): 'requests' | 'connections' | 'profile' | null {
  switch (type) {
    case 'connect_request':
      return 'requests';
    case 'new_match':
    case 'new_message':
      return 'connections';
    case 'verification_approved':
    case 'verification_rejected':
      return 'profile';
    default:
      return null;
  }
}

export function InboxView({ notices, onNoticesViewed, onNavigate, onToast }: InboxViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const unreadIds = notices.filter((n) => !n.is_read).map((n) => n.id);
  const unreadKey = unreadIds.join(',');

  useEffect(() => {
    const ids = unreadKey ? unreadKey.split(',') : [];
    if (ids.length === 0) return;

    const markRead = async () => {
      try {
        const batch = writeBatch(db);
        for (const id of ids) {
          batch.update(doc(db, 'notifications', id), { is_read: true });
        }
        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, 'notifications');
        }
        onNoticesViewed?.();
      } catch {
        // Non-critical if interrupted
      }
    };

    const timer = setTimeout(markRead, 2500);
    return () => clearTimeout(timer);
  }, [unreadKey, onNoticesViewed]);

  const handleMarkAllRead = async () => {
    if (unreadIds.length === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      const batch = writeBatch(db);
      for (const id of unreadIds) {
        batch.update(doc(db, 'notifications', id), { is_read: true });
      }
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, 'notifications');
      }
      onNoticesViewed?.();
      onToast?.('All notifications marked as read.');
    } catch {
      onToast?.('Could not mark notifications as read.');
    } finally {
      setMarkingAll(false);
    }
  };

  const handleOpenNotice = async (notice: NoticeItem) => {
    if (!notice.is_read) {
      updateDoc(doc(db, 'notifications', notice.id), { is_read: true }).catch(() => {});
    }
    const destination = getNoticeDestination(notice.type);
    if (destination && onNavigate) {
      onNavigate(destination);
    }
  };

  const handleDismiss = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (busyId) return;
    setBusyId(id);
    try {
      try {
        await deleteDoc(doc(db, 'notifications', id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `notifications/${id}`);
      }
    } catch {
      onToast?.('Could not dismiss notification.');
    } finally {
      setBusyId(null);
    }
  };

  const formatTimestamp = (ts: unknown): string => {
    if (!ts) return '';
    try {
      const date = (ts as { toDate?: () => Date })?.toDate?.();
      if (!date) return '';
      const now = new Date();
      const diffMs = now.getTime() - date.getTime();
      const diffMins = Math.floor(diffMs / 60000);
      if (diffMins < 1) return 'Just now';
      if (diffMins < 60) return `${diffMins}m ago`;
      const diffHours = Math.floor(diffMins / 60);
      if (diffHours < 24) return `${diffHours}h ago`;
      const diffDays = Math.floor(diffHours / 24);
      if (diffDays < 7) return `${diffDays}d ago`;
      return date.toLocaleDateString([], { day: 'numeric', month: 'short' });
    } catch {
      return '';
    }
  };

  const getNoticeIcon = (type?: string) => {
    switch (type) {
      case 'new_match': return '♥';
      case 'connect_request': return '💌';
      case 'new_message': return '💬';
      case 'verification_approved': return '✅';
      case 'verification_rejected': return '❌';
      default: return '●';
    }
  };

  return (
    <section>
      <div className="section-head">
        <div>
          <p className="eyebrow">UPDATES</p>
          <h1>Inbox & Notifications</h1>
          <p>Requests, connection matches, and campus announcements.</p>
        </div>
        {unreadIds.length > 0 && (
          <div className="section-actions">
            <button
              type="button"
              className="secondary"
              onClick={handleMarkAllRead}
              disabled={markingAll}
            >
              {markingAll ? 'Updating…' : 'Mark all read'}
            </button>
          </div>
        )}
      </div>

      {notices.length > 0 ? (
        <div className="list-card">
          {notices.map((n) => {
            const dest = getNoticeDestination(n.type);
            return (
              <article
                className={`notice ${n.is_read ? '' : 'unread'}`}
                key={n.id}
                onClick={dest ? () => void handleOpenNotice(n) : undefined}
                style={dest ? { cursor: 'pointer' } : undefined}
              >
                <div className="notice-icon">
                  {getNoticeIcon(n.type)}
                </div>
                <div className="notice-content">
                  <h2>{n.title ?? 'Campus Connector update'}</h2>
                  <p>{n.body}</p>
                  <span className="notice-time">
                    {formatTimestamp(n.created_at)}
                    {dest ? ' · Tap to view' : ''}
                  </span>
                </div>
                <button
                  type="button"
                  className="notice-dismiss"
                  onClick={(e) => void handleDismiss(e, n.id)}
                  disabled={busyId === n.id}
                  aria-label="Dismiss notification"
                  title="Dismiss"
                >
                  ×
                </button>
              </article>
            );
          })}
        </div>
      ) : (
        <section className="empty-state compact">
          <div className="lock">◌</div>
          <h1>You're all caught up</h1>
          <p>Important activity and updates from your campus community will appear here.</p>
        </section>
      )}
    </section>
  );
}
