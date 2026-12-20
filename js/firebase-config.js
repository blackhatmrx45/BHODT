import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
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
  getFirestore,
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

// Replace with your real keys from Firebase Console -> Project settings -> Your apps
export const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

// Keep user session across browser reloads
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
      return "Google verification popup was closed.";
    case "auth/credential-already-in-use":
      return "That Google account is already linked to another user.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment and try again.";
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

// Lookup email from Firestore usernames/{username} for username-based login
export async function resolveEmailByUsername(usernameOrEmail) {
  const raw = String(usernameOrEmail || "").trim();
  if (raw.includes("@")) return raw.toLowerCase();
  const uname = normalizeUsername(raw);
  if (!uname) return null;
  const snap = await getDoc(doc(db, COLLECTIONS.usernames, uname));
  return snap.exists() ? snap.data().email : null;
}

// Register user + reserve unique username atomically
export async function registerWithUsername({
  firstName,
  lastName,
  phone,
  username,
  email,
  password,
  googleVerified = false,
  googleEmail = ""
}) {
  const uname = normalizeUsername(username);
  const cleanEmail = String(email || "").trim().toLowerCase();

  if (!uname || uname.length < 3) {
    throw new Error("Username must be at least 3 characters (letters, numbers, ., _).");
  }

  const existing = await getDoc(doc(db, COLLECTIONS.usernames, uname));
  if (existing.exists()) {
    throw new Error("Username is already taken.");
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
        googleEmail: (googleEmail || (googleVerified ? cleanEmail : "")).toLowerCase(),
        googleVerified: Boolean(googleVerified),
        role: "user",
        status: "active",
        createdAt: serverTimestamp()
      });
    });

    await logAuthEvent({ uid: user.uid, username: uname, action: "register", ok: true });
    return user;
  } catch (err) {
    // Clean up orphaned Auth account if Firestore profile/username reservation fails
    await user.delete().catch(() => {});
    await logAuthEvent({ uid: user.uid, username: uname, action: "register_rollback", ok: false, note: err.message });
    throw err;
  }
}

export async function loginWithUsernameOrEmail(usernameOrEmail, password) {
  const email = await resolveEmailByUsername(usernameOrEmail);
  if (!email) {
    await logAuthEvent({ username: usernameOrEmail, action: "login_not_found", ok: false });
    throw new Error("Username not found.");
  }

  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const profile = await getUserProfile(cred.user.uid);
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

// Verify/link Google account for currently signed-in user during registration
export async function verifyCurrentUserWithGoogle() {
  const current = auth.currentUser;
  if (!current) throw new Error("Sign in first before linking Google.");
  const res = await linkWithPopup(current, googleProvider);
  const gEmail = (res.user.email || "").toLowerCase();
  await updateDoc(doc(db, COLLECTIONS.users, current.uid), {
    googleVerified: true,
    googleEmail: gEmail
  });
  return res.user;
}

// Standalone Google Sign-In (creates profile if new)
export async function signInWithGoogle() {
  const res = await signInWithPopup(auth, googleProvider);
  const user = res.user;
  const userRef = doc(db, COLLECTIONS.users, user.uid);
  const snap = await getDoc(userRef);

  if (!snap.exists()) {
    const baseName = normalizeUsername((user.email || "user").split("@")[0]) || `user_${user.uid.slice(0, 6)}`;
    const parts = (user.displayName || "BHODT Member").split(" ");
    await setDoc(userRef, {
      uid: user.uid,
      firstName: parts[0] || "BHODT",
      lastName: parts.slice(1).join(" ") || "Member",
      phone: user.phoneNumber || "",
      username: baseName,
      email: (user.email || "").toLowerCase(),
      googleEmail: (user.email || "").toLowerCase(),
      googleVerified: true,
      role: "user",
      status: "active",
      createdAt: serverTimestamp()
    });
    if (user.email) {
      await setDoc(doc(db, COLLECTIONS.usernames, baseName), {
        uid: user.uid,
        email: user.email.toLowerCase(),
        createdAt: serverTimestamp()
      }, { merge: true });
    }
  }

  const profile = await getUserProfile(user.uid);
  if (profile?.status === "blocked") {
    await signOut(auth);
    throw new Error("Account is suspended by Admin.");
  }
  await logAuthEvent({ uid: user.uid, username: profile?.username || user.email, action: "google_login", ok: true });
  return { user, profile };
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

// Storage upload with 5MB guard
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
      task.on("state_changed",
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

// Inbox + Email Queue helpers (Admin)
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
  await setDoc(doc(db, COLLECTIONS.announcements, "current"), {
    title,
    body,
    updatedAt: serverTimestamp()
  }, { merge: true });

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
