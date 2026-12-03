import { useState } from 'react';
import { GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../services/firebase';
import { useNavigate } from 'react-router-dom';

const BOOTSTRAPPED_ADMIN_EMAIL = 'bansods685@gmail.com';

export default function LoginPage() {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const navigate = useNavigate();

  const handleGoogleLogin = async () => {
    setError('');
    setLoading(true);

    try {
      const provider = new GoogleAuthProvider();
      provider.addScope('email');
      provider.addScope('profile');
      provider.setCustomParameters({ prompt: 'select_account' });

      const credential = await signInWithPopup(auth, provider);
      const u = credential.user;

      let authorized = u.emailVerified && u.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
      if (!authorized) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', u.uid));
          authorized = adminSnap.exists();
        } catch {
          authorized = false;
        }
      }

      if (!authorized) {
        await signOut(auth);
        setError('Access denied. This dashboard is restricted to admin and moderator accounts.');
        return;
      }

      navigate('/dashboard');
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('');
        return;
      }
      console.error('Admin login failed:', err);
      setError('Login failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--bg)',
        backgroundImage:
          'radial-gradient(ellipse at 30% 20%, rgba(108,99,255,0.12) 0%, transparent 60%), radial-gradient(ellipse at 70% 80%, rgba(233,30,99,0.08) 0%, transparent 60%)',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 420,
          padding: '0 20px',
        }}
      >
        <div
          style={{
            textAlign: 'center',
            marginBottom: 40,
          }}
        >
          <div
            style={{
              width: 70,
              height: 70,
              borderRadius: 18,
              background: 'linear-gradient(135deg, #6C63FF, #E91E63)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 30,
              margin: '0 auto 16px',
            }}
          >
            🎓
          </div>

          <h1
            style={{
              fontSize: 36,
              fontWeight: 800,
              marginBottom: 8,
            }}
          >
            Campus Connect
          </h1>

          <p
            style={{
              color: 'var(--text-secondary)',
              fontSize: 16,
            }}
          >
            Admin Dashboard
          </p>
        </div>

        <div
          className="card"
          style={{
            padding: 32,
          }}
        >
          <h2
            style={{
              fontSize: 28,
              marginBottom: 24,
            }}
          >
            Sign In
          </h2>

          {error && (
            <div
              style={{
                background: 'rgba(239,68,68,0.12)',
                border: '1px solid rgba(239,68,68,0.3)',
                color: '#EF4444',
                padding: '12px 16px',
                borderRadius: 8,
                fontSize: 14,
                marginBottom: 16,
              }}
            >
              ⚠️ {error}
            </div>
          )}

          <button
            type="button"
            className="btn btn-primary"
            onClick={handleGoogleLogin}
            style={{
              width: '100%',
              marginTop: 8,
              justifyContent: 'center',
            }}
            disabled={loading}
          >
            {loading ? 'Signing In...' : 'Sign In with Google'}
          </button>
        </div>

        <p
          style={{
            color: 'var(--text-muted)',
            fontSize: 12,
            textAlign: 'center',
            marginTop: 20,
          }}
        >
          Restricted access. Admin accounts only.
        </p>
      </div>
    </div>
  );
}
