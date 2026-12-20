import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import { getAnalytics, isSupported as isAnalyticsSupported } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-analytics.js";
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
  serverTimestamp,
  writeBatch
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";
import {
  getStorage,
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-storage.js";

export const firebaseConfig = {
  apiKey: "AIzaSyDOx824wgzmU7OgDk7rfCGkUeHnnzPVIko",
  authDomain: "bhodt-platform.firebaseapp.com",
  projectId: "bhodt-platform",
  storageBucket: "bhodt-platform.firebasestorage.app",
  messagingSenderId: "1081573246070",
  appId: "1:1081573246070:web:0a299d5e144464aac2cb57",
  measurementId: "G-9E0VN16ERE"
};

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);

export let analytics = null;
if (typeof window !== "undefined") {
  isAnalyticsSupported()
    .then((ok) => {
      if (ok) analytics = getAnalytics(app);
    })
    .catch(() => {});
}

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

setPersistence(auth, browserLocalPersistence).catch(() => {});

export const COLLECTIONS = {
  users: "users",
  products: "products",
  orders: "orders",
  inbox: "inbox",
  botKnowledge: "botKnowledge",
  promos: "promos",
  announcements: "announcements",
  mailQueue: "mailQueue",
  authLogs: "authLogs"
};

export function generateMemberId(uid = "") {
  const tail = String(uid || "").replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase();
  const rand = Math.floor(10 + Math.random() * 89);
  return `BHODT-${tail || "USER"}${rand}`;
}

export async function logAuthEvent({ uid = null, email = "", provider = "password", action = "login", ok = true, note = "" }) {
  try {
    await addDoc(collection(db, COLLECTIONS.authLogs), {
      uid,
      email: String(email || "").trim().toLowerCase(),
      provider,
      action,
      ok: Boolean(ok),
      note,
      createdAt: serverTimestamp()
    });
  } catch (err) {
    console.warn("authLogs skipped:", err?.code || err?.message || err);
  }
}

export async function ensureUserProfile(user, provider = "password", overrides = {}) {
  if (!user?.uid) return null;
  const userRef = doc(db, COLLECTIONS.users, user.uid);
  const snap = await getDoc(userRef).catch(() => null);
  const prev = snap?.exists() ? snap.data() : {};

  const email = (user.email || prev.email || overrides.email || "").toLowerCase();
  const nameParts = (user.displayName || prev.displayName || "BHODT Member").trim().split(/\s+/);
  const defaultUsername = (email ? email.split("@")[0] : `member_${user.uid.slice(0, 6)}`)
    .toLowerCase()
    .replace(/[^a-z0-9._]/g, "");

  const payload = {
    uid: user.uid,
    memberId: prev.memberId || generateMemberId(user.uid),
    email,
    username: overrides.username || prev.username || defaultUsername,
    firstName: overrides.firstName || prev.firstName || nameParts[0] || "BHODT",
    lastName: overrides.lastName || prev.lastName || nameParts.slice(1).join(" ") || "Member",
    phone: overrides.phone || prev.phone || user.phoneNumber || "",
    provider,
    role: prev.role || "user",
    status: prev.status || "active",
    createdAt: prev.createdAt || serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  await setDoc(userRef, payload, { merge: true });
  return payload;
}

export async function updateUserProfileDetails(uid, updates = {}) {
  if (!uid) throw new Error("Not signed in.");
  const allowed = {
    firstName: String(updates.firstName || "").trim(),
    lastName: String(updates.lastName || "").trim(),
    username: String(updates.username || "").trim().toLowerCase().replace(/[^a-z0-9._]/g, ""),
    phone: String(updates.phone || "").trim(),
    updatedAt: serverTimestamp()
  };
  await updateDoc(doc(db, COLLECTIONS.users, uid), allowed);
  if (auth.currentUser?.uid === uid) {
    await updateProfile(auth.currentUser, {
      displayName: `${allowed.firstName} ${allowed.lastName}`.trim()
    }).catch(() => {});
  }
  return allowed;
}

export async function registerWithEmail(email, password) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  const profile = await ensureUserProfile(cred.user, "password", { email: cleanEmail });
  await logAuthEvent({ uid: cred.user.uid, email: cleanEmail, provider: "password", action: "register", ok: true });
  return { user: cred.user, profile };
}

export async function loginWithEmail(email, password) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
  const profile = await ensureUserProfile(cred.user, "password", { email: cleanEmail });
  if (profile?.status === "blocked") {
    await signOut(auth);
    throw new Error("Account is suspended by Admin.");
  }
  await logAuthEvent({ uid: cred.user.uid, email: cleanEmail, provider: "password", action: "login", ok: true });
  return { user: cred.user, profile };
}

export async function signInWithOAuth(providerKey, mode = "login") {
  const provider = PROVIDERS[providerKey];
  if (!provider) throw new Error("Unsupported provider.");
  const cred = await signInWithPopup(auth, provider);
  const profile = await ensureUserProfile(cred.user, providerKey);
  if (profile?.status === "blocked") {
    await signOut(auth);
    throw new Error("Account is suspended by Admin.");
  }
  await logAuthEvent({
    uid: cred.user.uid,
    email: cred.user.email || "",
    provider: providerKey,
    action: mode === "register" ? "oauth_register" : "oauth_login",
    ok: true
  });
  return { user: cred.user, profile };
}

export function observeAuthAndProfile(callback) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) return callback(null, null);
    const snap = await getDoc(doc(db, COLLECTIONS.users, user.uid)).catch(() => null);
    callback(user, snap?.exists() ? { id: snap.id, ...snap.data() } : null);
  });
}

export async function uploadImageToStorage(folder, file) {
  if (!file) throw new Error("No file selected.");
  const safeName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const path = `${folder}/${safeName}`;
  const storageRef = ref(storage, path);
  await uploadBytes(storageRef, file);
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
  await setDoc(doc(db, COLLECTIONS.announcements, "current"), { title, body, updatedAt: serverTimestamp() }, { merge: true });
  const usersSnap = await getDocs(collection(db, COLLECTIONS.users));
  const batch = writeBatch(db);
  const emails = [];
  usersSnap.forEach((uDoc) => {
    const data = uDoc.data();
    batch.set(doc(collection(db, COLLECTIONS.inbox, uDoc.id, "messages")), { title, message: body, read: false, createdAt: serverTimestamp() });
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
