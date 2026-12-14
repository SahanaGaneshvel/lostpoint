// Firebase web config, read at build time from web/.env.local (git-ignored).
// These values are public (every browser gets them); they live outside git only so that
// secret scanners stay quiet. Without them the app runs in local dev mode (no Google sign-in).
const env = import.meta.env;

export const firebaseConfig = env.VITE_FIREBASE_API_KEY
  ? {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: env.VITE_FIREBASE_APP_ID
    }
  : null;
