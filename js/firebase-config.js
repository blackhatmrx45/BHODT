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

// Replace with your Firebase Web App config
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

export function getConfigIssues(cfg = firebaseConfig) {
  return Object.entries(cfg)
    .filter(([, v]) => !v || String(v).startsWith("YOUR_") || String(v).includes("YOUR_"))
    .map(([k]) => k);
}

export async function logAuthEvent({ uid = null, email = "", username = "", action = "login", ok = true, note = "" }) {
  try {
    await addDoc(collection(db, COLLECTIONS.authLogs), {
      uid,
      email: String(email || "").trim().toLowerCase(),
      username: String(username || "").trim().toLowerCase(),
      action,
      ok: Boolean(ok),
      note,
      createdAt: serverTimestamp()
    });
  } catch (err) {
    console.warn("authLogs write skipped:", err?.code || err?.message || err);
  }
}

export async function upsertUserProfile(user, extra = {}) {
  if (!user?.uid) return null;
  const userRef = doc(db, COLLECTIONS.users, user.uid);
  const existing = await getDoc(userRef).catch(() => null);
  const prev = existing?.exists() ? existing.data() : {};

  const email = (user.email || prev.email || extra.email || "").toLowerCase();
  const displayName = user.displayName || prev.displayName || "";
  const parts = displayName.split(" ");
  const username = (
    extra.username ||
    prev.username ||
    (email ? email.split("@")[0] : `user_${user.uid.slice(0, 6)}`)
  )
    .trim()
    .toLowerCase();

  const payload = {
    uid: user.uid,
    email,
    username,
    firstName: extra.firstName ?? prev.firstName ?? (parts[0] || "BHODT"),
    lastName: extra.lastName ?? prev.lastName ?? (parts.slice(1).join(" ") || "Member"),
    phone: extra.phone ?? prev.phone ?? (user.phoneNumber || ""),
    role: prev.role || "user",
    status: prev.status || "active",
    provider: extra.provider || prev.provider || "password",
    updatedAt: serverTimestamp(),
    createdAt: prev.createdAt || serverTimestamp()
  };

  await setDoc(userRef, payload, { merge: true });
  return payload;
}

export async function registerAccount({ firstName, lastName, phone, username, email, password }) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  const fullName = `${firstName || ""} ${lastName || ""}`.trim();
  if (fullName) {
    await updateProfile(cred.user, { displayName: fullName }).catch(() => {});
  }
  const profile = await upsertUserProfile(cred.user, {
    firstName: String(firstName || "").trim(),
    lastName: String(lastName || "").trim(),
    phone: String(phone || "").trim(),
    username: String(username || "").trim().toLowerCase(),
    email: cleanEmail,
    provider: "password"
  });
  await logAuthEvent({
    uid: cred.user.uid,
    email: cleanEmail,
    username: profile?.username || username,
    action: "register",
    ok: true,
    note: phone || ""
  });
  return { user: cred.user, profile };
}

export async function loginAccount(email, password) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
  const profile = await upsertUserProfile(cred.user, { provider: "password" }).catch(() => null);
  if (profile?.status === "blocked") {
    await signOut(auth);
    throw new Error("Account is suspended by Admin.");
  }
  await logAuthEvent({
    uid: cred.user.uid,
    email: cleanEmail,
    username: profile?.username || cleanEmail.split("@")[0],
    action: "login_success",
    ok: true
  });
  return { user: cred.user, profile };
}

export async function signInWithGoogle(mode = "login") {
  const cred = await signInWithPopup(auth, googleProvider);
  const profile = await upsertUserProfile(cred.user, { provider: "google" }).catch(() => null);
  if (profile?.status === "blocked") {
    await signOut(auth);
    throw new Error("Account is suspended by Admin.");
  }
  await logAuthEvent({
    uid: cred.user.uid,
    email: cred.user.email || "",
    username: profile?.username || (cred.user.email || "").split("@")[0],
    action: mode === "register" ? "google_register" : "google_login",
    ok: true
  });
  return { user: cred.user, profile };
}

export async function getUserProfile(uid) {
  if (!uid) return null;
  const snap = await getDoc(doc(db, COLLECTIONS.users, uid));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export function observeAuthAndProfile(callback) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) return callback(null, null);
    const profile = await getUserProfile(user.uid).catch(() => null);
    callback(user, profile);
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
