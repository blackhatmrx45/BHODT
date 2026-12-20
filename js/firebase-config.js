import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  OAuthProvider,
  GithubAuthProvider,
  FacebookAuthProvider,
  setPersistence,
  browserLocalPersistence,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  linkWithPopup,
  signOut,
  updateProfile
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";
import {
  initializeFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  writeBatch
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";
import {
  getStorage,
  ref,
  uploadBytes,
  uploadBytesResumable,
  getDownloadURL,
  deleteObject
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-storage.js";

// Paste your real Firebase Web App config from Firebase Console -> Project settings -> Your apps
export const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

export function getConfigIssues(cfg = firebaseConfig) {
  const issues = [];
  if (!cfg.apiKey || cfg.apiKey.startsWith("YOUR_")) issues.push("apiKey");
  if (!cfg.authDomain || cfg.authDomain.includes("YOUR_")) issues.push("authDomain");
  if (!cfg.projectId || cfg.projectId.startsWith("YOUR_")) issues.push("projectId");
  if (!cfg.storageBucket || cfg.storageBucket.includes("YOUR_")) issues.push("storageBucket");
  if (!cfg.appId || cfg.appId.startsWith("YOUR_")) issues.push("appId");
  return issues;
}

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Force long polling for GitHub Pages / ISP / Shield networks
export const db = initializeFirestore(app, {
  experimentalForceLongPolling: true,
  useFetchStreams: false
});

export const storage = getStorage(app);

export const PROVIDERS = {
  google: (() => {
    const p = new GoogleAuthProvider();
    p.setCustomParameters({ prompt: "select_account" });
    return p;
  })(),
  microsoft: (() => {
    const p = new OAuthProvider("microsoft.com");
    p.setCustomParameters({ prompt: "select_account" });
    return p;
  })(),
  github: new GithubAuthProvider(),
  facebook: new FacebookAuthProvider()
};

setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.warn("Auth persistence warning:", err?.message || err);
});

export const COLLECTIONS = {
  users: "users",
  usernames: "usernames",
  products: "products",
  orders: "orders",
  inbox: "inbox",
  botKnowledge: "botKnowledge",
  promos: "promos",
  announcements: "announcements",
  mailQueue: "mailQueue",
  authLogs: "authLogs"
};

export const normalizeUsername = (value = "") =>
  String(value).trim().toLowerCase().replace(/[^a-z0-9._]/g, "");

export function mapAuthError(err) {
  const code = err?.code || "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Invalid username/email or password.";
    case "auth/email-already-in-use":
      return "This email is already registered.";
    case "auth/weak-password":
      return "Password must be at least 6 characters.";
    case "auth/popup-closed-by-user":
      return "Verification popup was closed before completing.";
    case "auth/account-exists-with-different-credential":
      return "An account already exists with this email using another provider.";
    case "auth/credential-already-in-use":
      return "That social account is already linked to another user.";
    case "auth/unauthorized-domain":
      return "Add your GitHub Pages domain to Firebase Authorized Domains.";
    case "auth/operation-not-allowed":
      return "Enable Email/Password or this provider in Firebase Console -> Authentication.";
    case "unavailable":
    case "firestore/unavailable":
      return "Firestore client is offline or rules/database are not published yet.";
    case "permission-denied":
      return "Firestore permission denied. Publish updated firestore.rules.";
    default:
      return err?.message || "Authentication error occurred.";
  }
}

export async function logAuthEvent({ uid = null, username = "", action = "login", ok = true, note = "" }) {
  try {
    await addDoc(collection(db, COLLECTIONS.authLogs), {
      uid,
      username: normalizeUsername(username),
      action,
      ok: Boolean(ok),
      note,
      createdAt: serverTimestamp()
    });
  } catch (e) {
    console.warn("Auth log skipped:", e?.message || e);
  }
}

export async function resolveEmailByUsername(usernameOrEmail) {
  const raw = String(usernameOrEmail || "").trim();
  if (raw.includes("@")) return raw.toLowerCase();
  const uname = normalizeUsername(raw);
  if (!uname) return null;
  const snap = await getDoc(doc(db, COLLECTIONS.usernames, uname));
  return snap.exists() ? snap.data().email : null;
}

export async function getUserProfile(uid) {
  if (!uid) return null;
  const snap = await getDoc(doc(db, COLLECTIONS.users, uid));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function isCurrentUserAdmin(uid = auth.currentUser?.uid) {
  if (!uid) return false;
  const profile = await getUserProfile(uid);
  return profile?.role === "admin" && profile?.status !== "blocked";
}

export function observeAuthAndProfile(callback) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) return callback(null, null);
    const profile = await getUserProfile(user.uid);
    callback(user, profile);
  });
}

// Step 1 of Registration: validates config, creates Auth user, syncs Firestore profile if reachable
export async function registerStepOneAccount({
  firstName,
  lastName,
  phone,
  username,
  email,
  password
}) {
  const issues = getConfigIssues();
  if (issues.length) {
    const err = new Error(`Firebase config missing: ${issues.join(", ")}`);
    err.code = "config/incomplete";
    throw err;
  }

  const uname = normalizeUsername(username);
  const cleanEmail = String(email || "").trim().toLowerCase();

  if (!uname || uname.length < 3) {
    throw new Error("Username must be at least 3 characters (letters, numbers, ., _).");
  }

  // Check username uniqueness when Firestore is reachable
  let firestoreSynced = false;
  try {
    const existing = await getDoc(doc(db, COLLECTIONS.usernames, uname));
    if (existing.exists()) {
      throw new Error("Username is already taken.");
    }
  } catch (err) {
    if (err.message === "Username is already taken.") throw err;
    console.warn("Username pre-check offline:", err?.code || err?.message);
  }

  const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  const user = cred.user;

  try {
    await updateProfile(user, { displayName: `${firstName} ${lastName}`.trim() });

    await runTransaction(db, async (tx) => {
      const unameRef = doc(db, COLLECTIONS.usernames, uname);
      const unameSnap = await tx.get(unameRef);
      if (unameSnap.exists()) {
        throw new Error("Username is already taken.");
      }

      tx.set(unameRef, {
        uid: user.uid,
        email: cleanEmail,
        createdAt: serverTimestamp()
      });

      tx.set(doc(db, COLLECTIONS.users, user.uid), {
        uid: user.uid,
        firstName: String(firstName || "").trim(),
        lastName: String(lastName || "").trim(),
        phone: String(phone || "").trim(),
        username: uname,
        email: cleanEmail,
        verifiedProvider: "",
        verifiedEmail: "",
        providerVerified: false,
        role: "user",
        status: "active",
        createdAt: serverTimestamp()
      });
    });

    firestoreSynced = true;
    await logAuthEvent({ uid: user.uid, username: uname, action: "register_step1", ok: true });
    return { user, firestoreSynced };
  } catch (err) {
    if (err.message === "Username is already taken.") {
      await user.delete().catch(() => {});
      throw err;
    }
    // Keep Auth user so Step 2 verification can still proceed if Firestore is offline
    localStorage.setItem(
      "bhodt_pending_profile_sync",
      JSON.stringify({
        uid: user.uid,
        firstName: String(firstName || "").trim(),
        lastName: String(lastName || "").trim(),
        phone: String(phone || "").trim(),
        username: uname,
        email: cleanEmail
      })
    );
    console.warn("Step 1 Auth created, Firestore profile queued:", err?.code || err?.message);
    return { user, firestoreSynced: false, syncError: err };
  }
}

export async function verifyCurrentUserWithProvider(providerKey) {
  const provider = PROVIDERS[providerKey];
  if (!provider) throw new Error("Unsupported authentication provider.");
  const current = auth.currentUser;
  if (!current) throw new Error("Complete Step 1 details first.");

  const res = await linkWithPopup(current, provider);
  const verifiedEmail = (res.user.email || current.email || "").toLowerCase();

  try {
    await updateDoc(doc(db, COLLECTIONS.users, current.uid), {
      verifiedProvider: providerKey,
      verifiedEmail,
      providerVerified: true,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    console.warn("Profile update deferred (offline):", err?.code || err?.message);
  }

  await logAuthEvent({
    uid: current.uid,
    username: current.email || current.uid,
    action: `verify_${providerKey}`,
    ok: true
  });

  return { user: res.user, provider: providerKey, email: verifiedEmail };
}

export async function loginWithUsernameOrEmail(usernameOrEmail, password) {
  const issues = getConfigIssues();
  if (issues.length) {
    const err = new Error(`Firebase config missing: ${issues.join(", ")}`);
    err.code = "config/incomplete";
    throw err;
  }

  const email = await resolveEmailByUsername(usernameOrEmail);
  if (!email) {
    await logAuthEvent({ username: usernameOrEmail, action: "login_not_found", ok: false });
    throw new Error("Username not found.");
  }

  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    let profile = null;
    try {
      profile = await getUserProfile(cred.user.uid);
    } catch (e) {
      console.warn("Profile fetch offline:", e?.code || e?.message);
    }

    if (profile?.status === "blocked") {
      await signOut(auth);
      await logAuthEvent({ uid: cred.user.uid, username: profile.username || email, action: "login_blocked", ok: false });
      throw new Error("Account is suspended by Admin.");
    }
    await logAuthEvent({ uid: cred.user.uid, username: profile?.username || email, action: "login_success", ok: true });
    return { user: cred.user, profile };
  } catch (err) {
    await logAuthEvent({ username: usernameOrEmail, action: "login_failed", ok: false, note: err.code || err.message });
    throw err;
  }
}

export async function signInWithProvider(providerKey) {
  const issues = getConfigIssues();
  if (issues.length) {
    const err = new Error(`Firebase config missing: ${issues.join(", ")}`);
    err.code = "config/incomplete";
    throw err;
  }

  const provider = PROVIDERS[providerKey];
  if (!provider) throw new Error("Unsupported authentication provider.");

  const res = await signInWithPopup(auth, provider);
  const user = res.user;
  let profile = null;

  try {
    const userRef = doc(db, COLLECTIONS.users, user.uid);
    const snap = await getDoc(userRef);

    if (!snap.exists()) {
      const baseName =
        normalizeUsername((user.email || user.displayName || "member").split("@")[0]) ||
        `user_${user.uid.slice(0, 6)}`;
      const parts = (user.displayName || "BHODT Member").split(" ");
      const cleanEmail = (user.email || "").toLowerCase();

      await setDoc(userRef, {
        uid: user.uid,
        firstName: parts[0] || "BHODT",
        lastName: parts.slice(1).join(" ") || "Member",
        phone: user.phoneNumber || "",
        username: baseName,
        email: cleanEmail,
        verifiedProvider: providerKey,
        verifiedEmail: cleanEmail,
        providerVerified: true,
        role: "user",
        status: "active",
        createdAt: serverTimestamp()
      });

      if (cleanEmail) {
        await setDoc(
          doc(db, COLLECTIONS.usernames, baseName),
          { uid: user.uid, email: cleanEmail, createdAt: serverTimestamp() },
          { merge: true }
        );
      }
    }

    profile = await getUserProfile(user.uid);
  } catch (e) {
    console.warn("Firestore profile sync offline:", e?.code || e?.message);
  }

  if (profile?.status === "blocked") {
    await signOut(auth);
    throw new Error("Account is suspended by Admin.");
  }

  await logAuthEvent({
    uid: user.uid,
    username: profile?.username || user.email || user.uid,
    action: `${providerKey}_login`,
    ok: true
  });

  return { user, profile };
}

export async function uploadImageToStorage(folder, file, onProgress) {
  if (!file) throw new Error("No file selected.");
  if (!file.type.startsWith("image/")) throw new Error("Only image files are allowed.");
  if (file.size > 5 * 1024 * 1024) throw new Error("Image must be 5MB or smaller.");

  const safeName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const path = `${folder}/${safeName}`;
  const storageRef = ref(storage, path);

  if (typeof onProgress === "function") {
    const task = uploadBytesResumable(storageRef, file);
    await new Promise((resolve, reject) => {
      task.on(
        "state_changed",
        (snap) => onProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100)),
        reject,
        resolve
      );
    });
  } else {
    await uploadBytes(storageRef, file);
  }

  const url = await getDownloadURL(storageRef);
  return { url, path };
}

export async function pushInboxMessage(targetUid, { title, message }) {
  if (!targetUid) return;
  await addDoc(collection(db, COLLECTIONS.inbox, targetUid, "messages"), {
    title,
    message,
    read: false,
    createdAt: serverTimestamp()
  });
}

export async function enqueueEmail({ to, subject, body, meta = {} }) {
  if (!to) return;
  await addDoc(collection(db, COLLECTIONS.mailQueue), {
    to: String(to).trim().toLowerCase(),
    subject,
    body,
    status: "queued",
    meta,
    createdAt: serverTimestamp()
  });
}

export async function broadcastAnnouncement({ title, body }) {
  await setDoc(
    doc(db, COLLECTIONS.announcements, "current"),
    { title, body, updatedAt: serverTimestamp() },
    { merge: true }
  );

  const usersSnap = await getDocs(collection(db, COLLECTIONS.users));
  const batch = writeBatch(db);
  const emails = [];

  usersSnap.forEach((uDoc) => {
    const data = uDoc.data();
    const msgRef = doc(collection(db, COLLECTIONS.inbox, uDoc.id, "messages"));
    batch.set(msgRef, { title, message: body, read: false, createdAt: serverTimestamp() });
    if (data.email) emails.push(data.email);
  });

  await batch.commit();
  await Promise.all(emails.map((to) => enqueueEmail({ to, subject: title, body, meta: { type: "announcement" } })));
}

export {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  signOut,
  deleteObject
};
