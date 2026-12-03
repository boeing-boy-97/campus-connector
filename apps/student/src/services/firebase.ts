import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import { connectStorageEmulator, getStorage } from 'firebase/storage';
import appletConfig from '../../../../firebase-applet-config.json';

const isVercelStudentHost =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'campus-connector-student.vercel.app' ||
    (window.location.hostname.startsWith('campus-connector-') &&
      window.location.hostname.endsWith('.vercel.app')));

const firebaseConfig = {
  apiKey: appletConfig.apiKey || import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: isVercelStudentHost
    ? 'campus-connector-student.vercel.app'
    : appletConfig.authDomain || import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: appletConfig.projectId || import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: appletConfig.storageBucket || import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId:
    appletConfig.messagingSenderId || import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: appletConfig.appId || import.meta.env.VITE_FIREBASE_APP_ID || '',
  measurementId: appletConfig.measurementId || import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || '',
};

const requiredKeys = [
  'apiKey',
  'authDomain',
  'projectId',
  'storageBucket',
  'messagingSenderId',
  'appId',
] as const;
const missingKeys = requiredKeys.filter((k) => !firebaseConfig[k]);
export const firebaseConfigError: string | null = missingKeys.length
  ? `Missing Firebase configuration: ${missingKeys.join(', ')}.`
  : null;

const app = initializeApp(firebaseConfig);
const databaseId = appletConfig.firestoreDatabaseId || undefined;

function createFirestore(): Firestore {
  try {
    return initializeFirestore(
      app,
      { experimentalForceLongPolling: true },
      databaseId
    );
  } catch {
    return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
  }
}

export const auth = getAuth(app);
export const db = createFirestore();
export const functions = getFunctions(app, 'asia-south1');
export const storage = getStorage(app);

export const isEmulator =
  !appletConfig.projectId && import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true';

if (isEmulator) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  connectStorageEmulator(storage, '127.0.0.1', 9199);
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();
