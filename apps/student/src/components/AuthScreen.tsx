import { useCallback, useRef, useState } from 'react';
import type { ReactNode, SVGProps } from 'react';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  setPersistence,
  signInWithPopup,
  GoogleAuthProvider,
} from 'firebase/auth';
import { auth } from '../services/firebase';
import { LegalModal } from './LegalModal';
import { BrandMark, BrandWordmark, GoogleMark } from './BrandMark';
import { formatErrorMessage } from '../utils/errors';
import { clearSignedOutFlag } from '../utils/authGuard';
import { LEGAL_VERSION } from '../utils/terms';
import type { LegalDocId } from '../utils/terms';

type Mode = 'signin' | 'signup';

function readRememberMe(): boolean {
  try {
    return localStorage.getItem('cc:remember-me') !== 'false';
  } catch {
    return true;
  }
}

/* ── Inline icons (stroke inherits currentColor) ─────────────────────────── */

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Icon({ size = 20, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

const LockIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
    <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
  </Icon>
);
const ShieldIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3 4.5 6v5.5c0 4.4 3.1 8.2 7.5 9.5 4.4-1.3 7.5-5.1 7.5-9.5V6L12 3Z" />
    <path d="m8.8 12 2.2 2.2 4.2-4.4" />
  </Icon>
);
const CapIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m2.5 9.5 9.5-5 9.5 5-9.5 5-9.5-5Z" />
    <path d="M6.5 11.5v4.2c0 1.2 2.5 2.8 5.5 2.8s5.5-1.6 5.5-2.8v-4.2" />
    <path d="M21.5 9.5v5" />
  </Icon>
);
const UsersIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="9" cy="8.5" r="3.2" />
    <path d="M3 19.5c.6-3.1 3-5 6-5s5.4 1.9 6 5" />
    <path d="M15.6 5.6a3.2 3.2 0 0 1 0 6" />
    <path d="M17.5 14.8c2 .5 3.3 2.1 3.8 4.7" />
  </Icon>
);
const CheckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
);
const AlertIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5V13M12 16.4v.1" />
  </Icon>
);

interface AuthScreenProps {
  initialIsSafari?: boolean;
}

export function AuthScreen(_props: AuthScreenProps) {
  const [mode, setMode] = useState<Mode>('signin');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [consent, setConsent] = useState(false);
  const [keepSignedIn, setKeepSignedIn] = useState(readRememberMe);
  const [legalDoc, setLegalDoc] = useState<LegalDocId | null>(null);

  const stepHeadingRef = useRef<HTMLHeadingElement>(null);

  const closeLegal = useCallback(() => setLegalDoc(null), []);

  const handleGoogleSignIn = async () => {
    if (busy) return;
    if (mode === 'signup' && !consent) {
      setError('Please agree to the Terms of Service and Privacy Policy to continue.');
      return;
    }

    setBusy(true);
    setError('');

    try {
      await setPersistence(auth, keepSignedIn ? browserLocalPersistence : browserSessionPersistence);
      try {
        localStorage.setItem('cc:remember-me', keepSignedIn ? 'true' : 'false');
      } catch {
        /* ignore */
      }

      const provider = new GoogleAuthProvider();
      provider.addScope('email');
      provider.addScope('profile');
      provider.setCustomParameters({ prompt: 'select_account' });

      clearSignedOutFlag();
      await signInWithPopup(auth, provider);
    } catch (e: unknown) {
      const code = (e as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('');
        return;
      }
      setError(formatErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (nextMode: Mode) => {
    setMode(nextMode);
    setConsent(false);
    setError('');
  };

  return (
    <main className="bp-auth">
      <div className="bp-auth-bg" aria-hidden="true">
        <div className="bp-orb bp-orb-1" />
        <div className="bp-orb bp-orb-2" />
        <div className="bp-orb bp-orb-3" />
      </div>

      <div className="bp-auth-shell">
        {/* ── Story panel ─────────────────────────────────────────────── */}
        <aside className="bp-story">
          <div className="bp-story-brand">
            <BrandMark className="brand-mark-lg" />
            <BrandWordmark animate />
            <span className="bp-sr-only">Campus Connect</span>
          </div>

          <div className="bp-story-copy">
            <p className="bp-eyebrow">COLLEGE-VERIFIED COMMUNITY</p>
            <h1>
              Your campus,
              <br />
              <em>finally in one place.</em>
            </h1>
            <p className="bp-story-sub">
              Meet verified classmates, build projects, and find the people who make
              college worth remembering.
            </p>

            <ul className="bp-value-list">
              <li>
                <span className="bp-value-icon"><CapIcon size={17} /></span>
                <div>
                  <strong>Open to all Google accounts</strong>
                  <span>Sign in with your personal or college Google account.</span>
                </div>
              </li>
              <li>
                <span className="bp-value-icon"><ShieldIcon size={17} /></span>
                <div>
                  <strong>Firebase-verified identity</strong>
                  <span>Every account is authenticated with Google Sign-In.</span>
                </div>
              </li>
              <li>
                <span className="bp-value-icon"><UsersIcon size={17} /></span>
                <div>
                  <strong>Real people, in person</strong>
                  <span>Match for friends, study groups, hackathons and dating.</span>
                </div>
              </li>
            </ul>
          </div>

          <p className="bp-story-foot">
            <LockIcon size={13} /> Encrypted in transit · DPDP Act 2023 compliant
          </p>
        </aside>

        {/* ── Auth card ───────────────────────────────────────────────── */}
        <section className="bp-card" aria-labelledby="bp-card-title">
          <div className="bp-card-brand">
            <BrandMark />
            <BrandWordmark />
          </div>

          <div className="bp-card-body">
            <div className="bp-head">
              <span className={`bp-chip bp-chip-${mode}`}>
                {mode === 'signin' ? 'SIGN IN' : 'CREATE ACCOUNT'}
              </span>
            </div>

            <div className="bp-step" key={`method-${mode}`}>
              <h2 id="bp-card-title" ref={stepHeadingRef} tabIndex={-1}>
                {mode === 'signin' ? 'Welcome back' : 'Create your account'}
              </h2>
              <p className="bp-sub">
                {mode === 'signin'
                  ? 'Sign in with your Google account to access your campus network.'
                  : 'Join Campus Connect with your Google account — it takes about a minute.'}
              </p>

              <button
                type="button"
                className="bp-google"
                onClick={handleGoogleSignIn}
                disabled={busy || (mode === 'signup' && !consent)}
                aria-busy={busy}
                aria-describedby={mode === 'signup' && !consent ? 'bp-consent-hint' : undefined}
              >
                {busy ? <span className="button-spinner bp-spinner-dark" /> : <GoogleMark />}
                <span>{busy ? 'Opening Google…' : 'Continue with Google'}</span>
              </button>

              {mode === 'signup' && (
                <ConsentRow
                  consent={consent}
                  onToggle={() => setConsent((c) => !c)}
                  onOpenLegal={setLegalDoc}
                  disabled={busy}
                  hintId="bp-consent-hint"
                />
              )}

              <p className="bp-rule">
                <CapIcon size={16} />
                <span>
                  {mode === 'signin' ? 'New here?' : 'Already have an account?'}{' '}
                  <button
                    type="button"
                    className="bp-rule-link"
                    onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}
                  >
                    {mode === 'signin' ? 'Create an account' : 'Sign in'}
                  </button>
                </span>
              </p>
            </div>

            <label className="bp-check bp-check-session">
              <input
                type="checkbox"
                checked={keepSignedIn}
                onChange={(e) => setKeepSignedIn(e.target.checked)}
                disabled={busy}
              />
              <span className="bp-check-box" aria-hidden="true"><CheckIcon size={12} /></span>
              <span>
                Keep me signed in on this device
                <small>Uncheck on shared or lab computers.</small>
              </span>
            </label>

            {error && (
              <div className="bp-alert" role="alert">
                <AlertIcon size={17} />
                <span>{error}</span>
              </div>
            )}
          </div>

          <footer className="bp-foot">
            <p className="bp-foot-note">
              <LockIcon size={14} />
              <span>
                Your email is kept private and is never shown to other students.
              </span>
            </p>
            <span className="bp-foot-badge">
              <ShieldIcon size={12} /> Google Sign-In enabled
            </span>
            <nav className="bp-foot-legal" aria-label="Legal">
              <button type="button" className="bp-legal-link" onClick={() => setLegalDoc('terms')}>
                Terms of Service
              </button>
              <span aria-hidden="true">·</span>
              <button type="button" className="bp-legal-link" onClick={() => setLegalDoc('privacy')}>
                Privacy Policy
              </button>
              <span className="bp-foot-version">v{LEGAL_VERSION}</span>
            </nav>
          </footer>
        </section>
      </div>

      {legalDoc && <LegalModal doc={legalDoc} onClose={closeLegal} />}
    </main>
  );
}

/* ── Consent row (signup only) ───────────────────────────────────────────── */

function ConsentRow({
  consent,
  onToggle,
  onOpenLegal,
  disabled,
  hintId,
}: {
  consent: boolean;
  onToggle: () => void;
  onOpenLegal: (doc: LegalDocId) => void;
  disabled: boolean;
  hintId: string;
}) {
  return (
    <div className={`bp-consent ${consent ? 'is-checked' : ''}`} id={hintId}>
      <label className="bp-check">
        <input
          type="checkbox"
          checked={consent}
          onChange={onToggle}
          disabled={disabled}
          aria-describedby={`${hintId}-copy`}
        />
        <span className="bp-check-box" aria-hidden="true"><CheckIcon size={12} /></span>
        <span className="bp-consent-main">
          <strong>I agree to the Terms of Service and Privacy Policy</strong>
          <small id={`${hintId}-copy`}>
            Read the{' '}
            <button type="button" className="bp-legal-link" onClick={() => onOpenLegal('terms')}>
              Terms
            </button>{' '}
            or{' '}
            <button type="button" className="bp-legal-link" onClick={() => onOpenLegal('privacy')}>
              Privacy Policy
            </button>{' '}
            · version {LEGAL_VERSION}
          </small>
        </span>
      </label>
    </div>
  );
}
