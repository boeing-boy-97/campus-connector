import { useState, useEffect } from 'react';
import { auth, db } from '../services/firebase';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';

const BOOTSTRAPPED_ADMIN_EMAIL = 'bansods685@gmail.com';

async function checkIsAdmin(u: User): Promise<boolean> {
  if (u.emailVerified && u.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL) {
    return true;
  }
  try {
    const adminSnap = await getDoc(doc(db, 'admins', u.uid));
    return adminSnap.exists();
  } catch {
    return false;
  }
}

export function useAuthState() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (u) => {
      try {
        if (!u) {
          setUser(null);
          return;
        }

        const authorized = await checkIsAdmin(u);
        if (!authorized) {
          await signOut(auth);
          setUser(null);
          return;
        }

        setUser(u);
      } catch (error) {
        console.error('Failed to validate admin authorization:', error);
        await signOut(auth);
        setUser(null);
      } finally {
        setLoading(false);
      }
    });

    return unsubscribe;
  }, []);

  return { user, loading };
}
