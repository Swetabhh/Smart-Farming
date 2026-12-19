import { firebaseConfig, isFirebaseConfigured } from './firebase-config.js';

let firebasePromise = null;

async function loadFirebase() {
  if (!isFirebaseConfigured) {
    return { configured: false, auth: null, db: null, fns: null };
  }
  if (!firebasePromise) {
    firebasePromise = (async () => {
      const [appMod, authMod, dbMod] = await Promise.all([
        import('https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js'),
        import('https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js'),
      ]);

      const app = appMod.getApps().length > 0 ? appMod.getApp() : appMod.initializeApp(firebaseConfig);
      const auth = authMod.getAuth(app);
      const db = dbMod.getFirestore(app);
      return {
        configured: true,
        auth,
        db,
        fns: { authMod, dbMod },
      };
    })();
  }
  return firebasePromise;
}

export async function getAuthState(callback) {
  const fb = await loadFirebase();
  if (!fb.configured) {
    callback(null, false);
    return () => {};
  }
  return fb.fns.authMod.onAuthStateChanged(fb.auth, (user) => callback(user, true));
}

export async function signInWithEmail(email, password) {
  const fb = await loadFirebase();
  if (!fb.configured) throw new Error('Firebase is not configured yet. Add your project keys in js/firebase-config.js.');
  return fb.fns.authMod.signInWithEmailAndPassword(fb.auth, email, password);
}

export async function signUpWithEmail(email, password, displayName) {
  const fb = await loadFirebase();
  if (!fb.configured) throw new Error('Firebase is not configured yet. Add your project keys in js/firebase-config.js.');
  const cred = await fb.fns.authMod.createUserWithEmailAndPassword(fb.auth, email, password);
  if (displayName) {
    await fb.fns.authMod.updateProfile(cred.user, { displayName });
  }
  await saveUserProfile(cred.user.uid, {
    email,
    displayName: displayName || email.split('@')[0],
    unitSystem: 'C',
  });
  return cred;
}

export async function signInWithGoogle() {
  const fb = await loadFirebase();
  if (!fb.configured) throw new Error('Firebase is not configured yet. Add your project keys in js/firebase-config.js.');
  const provider = new fb.fns.authMod.GoogleAuthProvider();
  const cred = await fb.fns.authMod.signInWithPopup(fb.auth, provider);
  await saveUserProfile(cred.user.uid, {
    email: cred.user.email || '',
    displayName: cred.user.displayName || 'Farmer',
  });
  return cred;
}

export async function sendPasswordReset(email) {
  const fb = await loadFirebase();
  if (!fb.configured) throw new Error('Firebase is not configured yet.');
  return fb.fns.authMod.sendPasswordResetEmail(fb.auth, email);
}

export async function signOutUser() {
  const fb = await loadFirebase();
  if (!fb.configured) return;
  return fb.fns.authMod.signOut(fb.auth);
}

export async function saveUserProfile(uid, partialData) {
  const fb = await loadFirebase();
  if (!fb.configured || !uid) return false;
  const { doc, setDoc } = fb.fns.dbMod;
  await setDoc(
    doc(fb.db, 'users', uid),
    {
      ...partialData,
      updatedAt: new Date().toISOString(),
    },
    { merge: true },
  );
  return true;
}

export async function loadUserProfile(uid) {
  const fb = await loadFirebase();
  if (!fb.configured || !uid) return null;
  const { doc, getDoc } = fb.fns.dbMod;
  const snap = await getDoc(doc(fb.db, 'users', uid));
  return snap.exists() ? snap.data() : null;
}

export async function saveRiskSnapshot(uid, snapshotPayload) {
  const fb = await loadFirebase();
  if (!fb.configured || !uid) throw new Error('Sign in with Firebase configured to save snapshots.');
  const { collection, addDoc } = fb.fns.dbMod;
  return addDoc(collection(fb.db, 'users', uid, 'snapshots'), {
    ...snapshotPayload,
    createdAt: new Date().toISOString(),
  });
}

export async function loadRiskSnapshots(uid, maxCount = 10) {
  const fb = await loadFirebase();
  if (!fb.configured || !uid) return [];
  const { collection, query, orderBy, limit, getDocs } = fb.fns.dbMod;
  const q = query(
    collection(fb.db, 'users', uid, 'snapshots'),
    orderBy('createdAt', 'desc'),
    limit(maxCount),
  );
  const querySnap = await getDocs(q);
  return querySnap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export { isFirebaseConfigured };
