import { useState, useMemo } from 'react';
import type { StudentProfile } from './Verification';
import { Avatar } from './Avatar';
import { MATCH_TYPES, type MatchType } from '../utils/campus';
import type { RankedPeer } from '../utils/matchingAlgorithm';

interface DiscoverViewProps {
  cards: RankedPeer<StudentProfile>[];
  incomingRequestSenderIds?: Set<string>;
  refresh: () => void;
  onConnect: (student: StudentProfile, matchType: MatchType, message?: string) => Promise<void> | void;
  loading?: boolean;
}

function getActiveIntents(student: StudentProfile): MatchType[] {
  if (!student.intent_flags) return [];
  return MATCH_TYPES.filter((t) => student.intent_flags?.[t.id]).map((t) => t.id);
}

function formatIntentLabel(id: string): string {
  return id.charAt(0).toUpperCase() + id.slice(1);
}

export function DiscoverView({
  cards,
  incomingRequestSenderIds,
  refresh,
  onConnect,
  loading = false,
}: DiscoverViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedBranch, setSelectedBranch] = useState<string>('all');
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [selectedIntent, setSelectedIntent] = useState<MatchType | 'all'>('all');
  const [sortMode, setSortMode] = useState<'best_match' | 'newest'>('best_match');

  const [detailStudent, setDetailStudent] = useState<RankedPeer<StudentProfile> | null>(null);
  const [connectTarget, setConnectTarget] = useState<RankedPeer<StudentProfile> | null>(null);
  const [matchType, setMatchType] = useState<MatchType>('friendship');
  const [introNote, setIntroNote] = useState('');
  const [sendingConnect, setSendingConnect] = useState(false);

  const branches = useMemo(() => {
    const set = new Set<string>();
    cards.forEach((c) => {
      if (c.branch) set.add(c.branch);
    });
    return Array.from(set).sort();
  }, [cards]);

  const years = useMemo(() => {
    const set = new Set<number>();
    cards.forEach((c) => {
      if (typeof c.year === 'number') set.add(c.year);
    });
    return Array.from(set).sort((a, b) => a - b);
  }, [cards]);

  const filteredCards = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const list = cards.filter((student) => {
      const matchesSearch =
        !term ||
        student.full_name?.toLowerCase().includes(term) ||
        student.bio?.toLowerCase().includes(term) ||
        student.branch?.toLowerCase().includes(term) ||
        student.interests?.some((i) => i.toLowerCase().includes(term));

      const matchesBranch = selectedBranch === 'all' || student.branch === selectedBranch;
      const matchesYear = selectedYear === 'all' || String(student.year) === selectedYear;
      const matchesIntent =
        selectedIntent === 'all' || Boolean(student.intent_flags?.[selectedIntent]);

      return matchesSearch && matchesBranch && matchesYear && matchesIntent;
    });

    if (sortMode === 'newest') {
      return [...list].sort((a, b) => {
        const tA = (a.created_at as { toMillis?: () => number })?.toMillis?.() ?? 0;
        const tB = (b.created_at as { toMillis?: () => number })?.toMillis?.() ?? 0;
        return tB - tA;
      });
    }
    return list;
  }, [cards, searchTerm, selectedBranch, selectedYear, selectedIntent, sortMode]);

  const openConnectModal = (student: RankedPeer<StudentProfile>) => {
    const peerIntents = getActiveIntents(student);
    const defaultIntent =
      selectedIntent !== 'all'
        ? selectedIntent
        : student.compatibility.sharedIntents[0] ?? peerIntents[0] ?? 'friendship';
    setMatchType(defaultIntent);
    setIntroNote('');
    setDetailStudent(null);
    setConnectTarget(student);
  };

  const handleQuickMutualMatch = async (student: RankedPeer<StudentProfile>) => {
    if (sendingConnect) return;
    setSendingConnect(true);
    try {
      await onConnect(student, student.compatibility.sharedIntents[0] ?? 'friendship');
      setDetailStudent(null);
    } catch {
      // Parent toast handles error feedback
    } finally {
      setSendingConnect(false);
    }
  };

  const submitConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connectTarget || sendingConnect) return;
    setSendingConnect(true);
    try {
      await onConnect(connectTarget, matchType, introNote);
      setConnectTarget(null);
      setIntroNote('');
    } catch {
      // Parent toast handles error feedback
    } finally {
      setSendingConnect(false);
    }
  };

  const hasActiveFilters =
    Boolean(searchTerm) || selectedBranch !== 'all' || selectedYear !== 'all' || selectedIntent !== 'all';

  return (
    <section className="discover-section">
      <div className="section-head">
        <div>
          <p className="eyebrow">YOUR CAMPUS</p>
          <h1>Discover peers</h1>
          <p>Ranked by shared interests, connection goals, and campus fit.</p>
        </div>
        <button className="text-button refresh-btn" onClick={refresh} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh ↻'}
        </button>
      </div>

      {cards.length > 0 && (
        <>
          <div className="search-filter-bar">
            <div className="search-input-wrap">
              <span className="search-icon">🔍</span>
              <input
                type="text"
                placeholder="Search by name, branch, bio, or interest..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="search-field"
                aria-label="Search peers"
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

            {branches.length > 0 && (
              <select
                value={selectedBranch}
                onChange={(e) => setSelectedBranch(e.target.value)}
                className="filter-select"
                aria-label="Filter by branch"
              >
                <option value="all">All Branches ({cards.length})</option>
                {branches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            )}

            {years.length > 0 && (
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="filter-select"
                aria-label="Filter by year"
              >
                <option value="all">All Years</option>
                {years.map((y) => (
                  <option key={y} value={String(y)}>
                    Year {y}
                  </option>
                ))}
              </select>
            )}

            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as 'best_match' | 'newest')}
              className="filter-select"
              aria-label="Sort peers"
            >
              <option value="best_match">Best Match</option>
              <option value="newest">Newest</option>
            </select>
          </div>

          <div className="intent-filter-row" role="group" aria-label="Filter by connection intent">
            <button
              type="button"
              className={`filter-tab-btn ${selectedIntent === 'all' ? 'active' : ''}`}
              onClick={() => setSelectedIntent('all')}
            >
              All Intents
            </button>
            {MATCH_TYPES.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`filter-tab-btn ${selectedIntent === t.id ? 'active' : ''}`}
                onClick={() => setSelectedIntent(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </>
      )}

      {loading ? (
        <div className="card-grid">
          {[1, 2, 3, 4].map((n) => (
            <div className="person-card skeleton-card" key={n}>
              <div className="skeleton-cover" />
              <div className="skeleton-avatar" />
              <div className="skeleton-line title" />
              <div className="skeleton-line sub" />
              <div className="skeleton-line text" />
            </div>
          ))}
        </div>
      ) : filteredCards.length > 0 ? (
        <div className="card-grid">
          {filteredCards.map((student) => {
            const intents = getActiveIntents(student);
            const isVerified = student.verification_status === 'approved';
            const alreadyRequestedYou = Boolean(incomingRequestSenderIds?.has(student.id));
            const highlights = student.compatibility.highlights;

            return (
              <article className="person-card" key={student.id}>
                <div className="cover" />
                <Avatar student={student} size="large" />
                <div className="person-info">
                  <span className={`verified ${isVerified ? '' : 'is-pending'}`}>
                    {isVerified ? '✓ VERIFIED STUDENT' : 'CAMPUS PEER'}
                    {alreadyRequestedYou ? ' · SENT YOU A REQUEST' : ''}
                  </span>
                  <h2>{student.full_name}</h2>
                  <p>
                    {student.branch}
                    {student.year ? ` · Year ${student.year}` : ''}
                  </p>
                  {highlights.length > 0 ? (
                    <p className="person-meta-intents">{highlights.slice(0, 2).join(' · ')}</p>
                  ) : intents.length > 0 ? (
                    <p className="person-meta-intents">
                      {intents.map(formatIntentLabel).join(' · ')}
                    </p>
                  ) : null}
                  <p className="bio">{student.bio}</p>

                  {student.interests && student.interests.length > 0 && (
                    <div className="tags">
                      {student.interests.slice(0, 3).map((tag) => (
                        <span key={tag}>{tag}</span>
                      ))}
                    </div>
                  )}

                  <div className="person-card-actions">
                    <button
                      type="button"
                      className="secondary person-view-btn"
                      onClick={() => setDetailStudent(student)}
                    >
                      View
                    </button>
                    {alreadyRequestedYou ? (
                      <button
                        type="button"
                        className="connect"
                        onClick={() => void handleQuickMutualMatch(student)}
                        disabled={sendingConnect}
                      >
                        Accept & Match ✓
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="connect"
                        onClick={() => openConnectModal(student)}
                      >
                        Connect <span>→</span>
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <section className="empty-state compact">
          <div className="lock">⌕</div>
          <h1>
            {hasActiveFilters
              ? 'No matching peers found'
              : 'No new recommendations yet'}
          </h1>
          <p>
            {hasActiveFilters
              ? 'Try adjusting your search terms, intent, year, or branch filters.'
              : 'When more students join your campus or complete their profiles, they will appear here.'}
          </p>
          <button
            className="secondary"
            onClick={() => {
              setSearchTerm('');
              setSelectedBranch('all');
              setSelectedYear('all');
              setSelectedIntent('all');
              refresh();
            }}
          >
            Reset filters ↻
          </button>
        </section>
      )}

      {detailStudent && (
        <div
          className="app-modal-overlay"
          onMouseDown={(e) => e.target === e.currentTarget && setDetailStudent(null)}
        >
          <div className="app-modal-panel" role="dialog" aria-modal="true" aria-labelledby="peer-detail-name">
            <div className="app-modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <Avatar student={detailStudent} size="normal" />
                <div>
                  <span className={`verified ${detailStudent.verification_status === 'approved' ? '' : 'is-pending'}`}>
                    {detailStudent.verification_status === 'approved' ? '✓ VERIFIED STUDENT' : 'CAMPUS PEER'}
                  </span>
                  <h2 id="peer-detail-name">{detailStudent.full_name}</h2>
                  <p style={{ margin: 0, color: '#68736d', fontSize: 13 }}>
                    {detailStudent.branch}
                    {detailStudent.year ? ` · Year ${detailStudent.year}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="app-modal-close"
                onClick={() => setDetailStudent(null)}
                aria-label="Close profile"
              >
                ×
              </button>
            </div>

            <div style={{ display: 'grid', gap: 14 }}>
              {detailStudent.compatibility.highlights.length > 0 && (
                <div>
                  <p className="eyebrow">WHY YOU MATCH</p>
                  <p style={{ margin: 0, color: '#244c43', fontSize: 13.5, fontWeight: 600 }}>
                    {detailStudent.compatibility.highlights.join(' · ')}
                  </p>
                </div>
              )}

              <div>
                <p className="eyebrow">ABOUT</p>
                <p style={{ margin: 0, color: '#394640', lineHeight: 1.6 }}>{detailStudent.bio}</p>
              </div>

              {getActiveIntents(detailStudent).length > 0 && (
                <div>
                  <p className="eyebrow">OPEN TO</p>
                  <p style={{ margin: 0, color: '#394640', fontSize: 14 }}>
                    {getActiveIntents(detailStudent).map(formatIntentLabel).join(' · ')}
                  </p>
                </div>
              )}

              {detailStudent.interests && detailStudent.interests.length > 0 && (
                <div>
                  <p className="eyebrow">INTERESTS & SKILLS</p>
                  <div className="tags" style={{ margin: '6px 0 0' }}>
                    {detailStudent.interests.map((tag) => (
                      <span key={tag}>{tag}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="app-modal-actions">
              <button type="button" className="secondary" onClick={() => setDetailStudent(null)}>
                Close
              </button>
              {incomingRequestSenderIds?.has(detailStudent.id) ? (
                <button
                  type="button"
                  className="primary"
                  style={{ width: 'auto' }}
                  disabled={sendingConnect}
                  onClick={() => void handleQuickMutualMatch(detailStudent)}
                >
                  {sendingConnect ? 'Matching…' : 'Accept & Match ✓'}
                </button>
              ) : (
                <button
                  type="button"
                  className="primary"
                  style={{ width: 'auto' }}
                  onClick={() => openConnectModal(detailStudent)}
                >
                  Send request →
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {connectTarget && (
        <div
          className="app-modal-overlay"
          onMouseDown={(e) => e.target === e.currentTarget && !sendingConnect && setConnectTarget(null)}
        >
          <div className="app-modal-panel" role="dialog" aria-modal="true" aria-labelledby="connect-modal-title">
            <div className="app-modal-head">
              <div>
                <p className="eyebrow">CONNECTION REQUEST</p>
                <h2 id="connect-modal-title">Connect with {connectTarget.full_name}</h2>
              </div>
              <button
                type="button"
                className="app-modal-close"
                onClick={() => !sendingConnect && setConnectTarget(null)}
                aria-label="Close connect dialog"
              >
                ×
              </button>
            </div>

            <form onSubmit={submitConnect}>
              <p className="eyebrow" style={{ marginBottom: 6 }}>CONNECTION INTENT</p>
              <div className="match-type-grid">
                {MATCH_TYPES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`match-type-btn ${matchType === t.id ? 'active' : ''}`}
                    onClick={() => setMatchType(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <p style={{ margin: '0 0 14px', fontSize: 12.5, color: '#68736d' }}>
                {MATCH_TYPES.find((t) => t.id === matchType)?.hint}
              </p>

              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#2c3a33' }}>
                Intro note (optional)
                <textarea
                  value={introNote}
                  onChange={(e) => setIntroNote(e.target.value)}
                  maxLength={200}
                  rows={3}
                  placeholder={`Say hello to ${connectTarget.full_name} or mention a shared interest…`}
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
                <span style={{ display: 'block', marginTop: 4, fontSize: 11.5, color: '#839188', textAlign: 'right' }}>
                  {introNote.length}/200
                </span>
              </label>

              <div className="app-modal-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setConnectTarget(null)}
                  disabled={sendingConnect}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="primary"
                  style={{ width: 'auto' }}
                  disabled={sendingConnect}
                >
                  {sendingConnect ? 'Sending…' : 'Send request →'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
