/**
 * Firebase Project Configuration for AgroPulse.
 *
 * Setup steps:
 * 1. Open https://console.firebase.google.com/ and create a project.
 * 2. Go to Project Settings -> General -> Your apps -> Add Web App.
 * 3. Copy the firebaseConfig object values below.
 * 4. Enable Authentication -> Sign-in method -> Email/Password AND Google.
 *    (Make sure `localhost` is listed under Authorized domains.)
 * 5. Create a Cloud Firestore database and deploy `firestore.rules`.
 */
export const firebaseConfig = {
  apiKey: 'YOUR_FIREBASE_API_KEY',
  authDomain: 'YOUR_PROJECT_ID.firebaseapp.com',
  projectId: 'YOUR_PROJECT_ID',
  storageBucket: 'YOUR_PROJECT_ID.firebasestorage.app',
  messagingSenderId: 'YOUR_MESSAGING_SENDER_ID',
  appId: 'YOUR_APP_ID',
};

export const isFirebaseConfigured =
  Boolean(firebaseConfig.apiKey) &&
  !firebaseConfig.apiKey.startsWith('YOUR_');
