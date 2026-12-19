import { auth, db, storage } from "./firebase-config.js";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  deleteDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp,
  getDocs
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  ref,
  uploadBytes,
  getDownloadURL
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";

const STARTER_ITEMS = [
  {
    id: "s1",
    name: "BHODT Recon Suite v2",
    category: "Security Tools",
    price: 25,
    discount: 20,
    img: "assets/products/recon.jpg",
    about: "Authorized network mapping, header audit & SSL inspection toolkit."
  },
  {
    id: "s2",
    name: "AES-256 Vault Pro",
    category: "Security Tools",
    price: 18,
    discount: 0,
    img: "assets/products/vault.jpg",
    about: "Hardware-bound encrypted file locker for sensitive project builds."
  },
  {
    id: "s3",
    name: "WhatsApp Smart Bot Engine",
    category: "Bots",
    price: 15,
    discount: 10,
    img: "assets/products/bot.jpg",
    about: "Modular Baileys automation bot with admin controls & auto-replies."
  },
  {
    id: "s4",
    name: "BHODT Desktop Launcher",
    category: "Apps",
    price: 20,
    discount: 0,
    img: "assets/products/app.jpg",
    about: "Cross-platform utility launcher with license verification."
  },
  {
    id: "s5",
    name: "Neon Cyber Runner 3D",
    category: "Games",
    price: 12,
    discount: 25,
    img: "assets/products/game.jpg",
    about: "Fast-paced cyberpunk arcade game template with source assets."
  },
  {
    id: "s6",
    name: "Glassmorphism Agency Kit",
    category: "Web UI",
    price: 14,
    discount: 0,
    img: "assets/products/webui.jpg",
    about: "Responsive dark-glass portfolio & landing page code pack."
  }
];

const MAX_SLIP_BYTES = 5 * 1024 * 1024;
const ALLOWED_SLIP_TYPES = ["image/jpeg", "image/png", "image/webp"];
const BANK_DETAILS_TEXT =
  "Bank: Commercial Bank / Sampath | Name: BHODT / BLACK HAT MRX | Acc: 0000-0000-0000";

const $ = (id) => document.getElementById(id);

let currentUser = null;
let isAdmin = false;
let products = [...STARTER_ITEMS];
let activeCategory = "All";
let selectedItem = null;
let slipPreviewUrl = null;
let unsubscribeOrders = null;
let unsubscribeInbox = null;

const calcFinal = (price, discount) => {
  const p = Number(price || 0);
  const d = Math.min(90, Math.max(0, Number(discount || 0)));
  return Number((p * (1 - d / 100)).toFixed(2));
};

const escapeHtml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const revokeSlipPreview = () => {
  if (slipPreviewUrl) {
    URL.revokeObjectURL(slipPreviewUrl);
    slipPreviewUrl = null;
  }
};

// Modals & Navigation
window.openModal = (id) => $(id)?.classList.add("open");
window.closeModal = (id) => {
  $(id)?.classList.remove("open");
  if (id === "checkoutModal") {
    revokeSlipPreview();
  }
};

window.togglePayUI = () => {
  const isCard = $("payMethod")?.value === "card";
  $("slipBox")?.classList.toggle("hidden", isCard);
  $("cardBox")?.classList.toggle("hidden", !isCard);
};

window.toggleAdminPanel = () => {
  if (!isAdmin) return;
  $("adminSection")?.classList.toggle("hidden");
};

window.showAdminSub = (tab) => {
  ["products", "orders", "broadcast"].forEach((t) => {
    const el = $(`admin${t[0].toUpperCase() + t.slice(1)}Sub`);
    if (el) el.classList.toggle("hidden", t !== tab);
  });
};

// Auth
window.registerUser = async () => {
  const email = $("authEmail")?.value.trim() || "";
  const pass = $("authPassword")?.value || "";
  if (!email || pass.length < 6) {
    return alert("Enter a valid email and password (6+ characters).");
  }
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    await setDoc(doc(db, "users", cred.user.uid), {
      email: cred.user.email,
      role: "user",
      createdAt: serverTimestamp()
    });
    window.closeModal("authModal");
  } catch (err) {
    alert(err?.message || "Registration failed.");
  }
};

window.loginUser = async () => {
  const email = $("authEmail")?.value.trim() || "";
  const pass = $("authPassword")?.value || "";
  if (!email || !pass) {
    return alert("Enter your email and password.");
  }
  try {
    await signInWithEmailAndPassword(auth, email, pass);
    window.closeModal("authModal");
  } catch (err) {
    alert(err?.message || "Login failed.");
  }
};

// Catalog Rendering
function renderCatalog() {
  const grid = $("catalogGrid");
  if (!grid) return;

  const q = ($("searchInput")?.value || "").trim().toLowerCase();
  const list = products.filter((item) => {
    const catOk = activeCategory === "All" || item.category === activeCategory;
    const qOk =
      !q ||
      (item.name || "").toLowerCase().includes(q) ||
      (item.about || "").toLowerCase().includes(q);
    return catOk && qOk;
  });

  if (!list.length) {
    grid.innerHTML = `<p style="color:#94a3b8;">No matching items found.</p>`;
    return;
  }

  grid.innerHTML = list
    .map((item) => {
      const discount = Number(item.discount || 0);
      const finalPrice = calcFinal(item.price, discount);
      const safeImg = escapeHtml(item.img || "assets/logo.jpeg");
      return `
        <article class="card glass">
          <div>
            <div class="thumb-wrap">
              <img class="thumb" src="${safeImg}" alt="${escapeHtml(item.name)}" onerror="this.src='assets/logo.jpeg'" />
              ${discount > 0 ? `<span class="disc-tag">-${discount}% OFF</span>` : ""}
            </div>
            <span class="cat-badge">${escapeHtml(item.category || "General")}</span>
            <h3>${escapeHtml(item.name)}</h3>
            <p style="color:#94a3b8; font-size:0.88rem; margin-top:6px;">${escapeHtml(item.about)}</p>
            <div class="price-row">
              <span class="price">$${finalPrice}</span>
              ${discount > 0 ? `<span class="old-price">$${Number(item.price).toFixed(2)}</span>` : ""}
            </div>
          </div>
          <div class="card-actions">
            <button class="btn btn-ghost btn-sm" onclick="openDetail('${escapeHtml(item.id)}')">Details</button>
            <button class="btn btn-primary btn-sm" style="flex:1;" onclick="openCheckout('${escapeHtml(item.id)}')">Buy Now</button>
          </div>
        </article>
      `;
    })
    .join("");
}

window.openDetail = (id) => {
  const item = products.find((p) => p.id === id);
  if (!item) return;
  const discount = Number(item.discount || 0);
  $("detailImg").src = item.img || "assets/logo.jpeg";
  $("detailName").textContent = item.name;
  $("detailAbout").textContent = item.about;
  $("detailPrice").textContent = `$${calcFinal(item.price, discount)} (${discount}% off)`;
  window.openModal("detailModal");
};

// Bank Slip Checkout
window.copyBankDetails = async () => {
  try {
    await navigator.clipboard?.writeText(BANK_DETAILS_TEXT);
    alert("Bank details copied.");
  } catch {
    alert(BANK_DETAILS_TEXT);
  }
};

const resetSlipForm = (defaultAmount = "") => {
  revokeSlipPreview();
  if ($("payMethod")) $("payMethod").value = "slip";
  window.togglePayUI();
  if ($("slipAmount")) $("slipAmount").value = defaultAmount;
  if ($("slipRef")) $("slipRef").value = "";
  if ($("slipNote")) $("slipNote").value = "";
  if ($("slipFile")) $("slipFile").value = "";
  if ($("slipError")) $("slipError").textContent = "";
  if ($("slipPreview")) {
    $("slipPreview").src = "";
    $("slipPreview").classList.add("hidden");
  }
  if ($("slipFileName")) {
    $("slipFileName").textContent = "Click to choose Bank Slip (JPG, PNG, WEBP • Max 5MB)";
  }
};

window.previewSlipFile = () => {
  const file = $("slipFile")?.files?.[0];
  if ($("slipError")) $("slipError").textContent = "";

  if (!file) {
    resetSlipForm($("slipAmount")?.value || "");
    return;
  }
  if (!ALLOWED_SLIP_TYPES.includes(file.type)) {
    if ($("slipError")) $("slipError").textContent = "Only JPG, PNG, or WEBP images are allowed.";
    $("slipFile").value = "";
    return;
  }
  if (file.size > MAX_SLIP_BYTES) {
    if ($("slipError")) $("slipError").textContent = "Slip image must be 5MB or smaller.";
    $("slipFile").value = "";
    return;
  }

  revokeSlipPreview();
  slipPreviewUrl = URL.createObjectURL(file);
  if ($("slipFileName")) {
    $("slipFileName").textContent = `${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
  }
  if ($("slipPreview")) {
    $("slipPreview").src = slipPreviewUrl;
    $("slipPreview").classList.remove("hidden");
  }
};

window.openCheckout = (id) => {
  if (!currentUser) return window.openModal("authModal");
  const item = products.find((p) => p.id === id);
  if (!item) return;

  const finalPrice = calcFinal(item.price, item.discount);
  selectedItem = { ...item, finalPrice };

  $("checkoutTitle").textContent = `Buy: ${item.name}`;
  $("checkoutPrice").textContent = `Total: $${finalPrice}`;
  resetSlipForm(finalPrice);
  window.openModal("checkoutModal");
};

window.submitSlipOrder = async () => {
  if (!currentUser || !selectedItem) return;

  const file = $("slipFile")?.files?.[0];
  const paidAmount = Number($("slipAmount")?.value || 0);
  const referenceId = ($("slipRef")?.value || "").trim();
  const note = ($("slipNote")?.value || "").trim();
  const errEl = $("slipError");
  const submitBtn = $("submitSlipBtn");

  if (errEl) errEl.textContent = "";
  if (!file) return (errEl.textContent = "Please upload a bank slip image.");
  if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
    return (errEl.textContent = "Enter a valid paid amount.");
  }

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Uploading Slip...";
  }

  try {
    const orderRef = await addDoc(collection(db, "orders"), {
      uid: currentUser.uid,
      email: currentUser.email,
      itemId: selectedItem.id,
      itemName: selectedItem.name,
      expectedAmount: selectedItem.finalPrice,
      paidAmount,
      referenceId,
      note,
      paymentMethod: "bank_slip",
      status: "pending",
      createdAt: serverTimestamp()
    });

    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storageRef = ref(storage, `slips/${currentUser.uid}/${orderRef.id}_${safeName}`);
    const snap = await uploadBytes(storageRef, file);
    const slipUrl = await getDownloadURL(snap.ref);
    await updateDoc(orderRef, { slipUrl });

    await addDoc(collection(db, "users", currentUser.uid, "inbox"), {
      title: "Slip Submitted",
      message: `Your slip for "${selectedItem.name}" (Paid: $${paidAmount}) is pending admin verification.`,
      read: false,
      createdAt: serverTimestamp()
    });

    window.closeModal("checkoutModal");
    alert("Slip uploaded! Admin will verify and notify your Inbox & Email.");
  } catch (err) {
    if (errEl) errEl.textContent = err?.message || "Upload failed. Try again.";
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<i class="fa-solid fa-paper-plane"></i> Submit Order & Slip`;
    }
  }
};

// Admin Actions
$("addProductForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin) return;
  try {
    await addDoc(collection(db, "products"), {
      name: $("pName").value.trim(),
      category: $("pCategory").value,
      price: Number($("pPrice").value),
      discount: Math.min(90, Math.max(0, Number($("pDiscount").value || 0))),
      img: $("pImg").value.trim() || "assets/logo.jpeg",
      about: $("pAbout").value.trim()
    });
    e.target.reset();
  } catch (err) {
    alert(err?.message || "Failed to add item.");
  }
});

window.updateDiscount = async (id, discount) => {
  if (!isAdmin) return;
  const cleanDiscount = Math.min(90, Math.max(0, Number(discount || 0)));
  await updateDoc(doc(db, "products", id), { discount: cleanDiscount });
};

window.deleteItem = async (id) => {
  if (!isAdmin) return;
  if (!confirm("Remove this item from the store?")) return;
  await deleteDoc(doc(db, "products", id));
};

window.reviewOrder = async (orderId, uid, email, itemName, status) => {
  if (!isAdmin) return;
  await updateDoc(doc(db, "orders", orderId), { status });

  const msg =
    status === "accepted"
      ? `Your bank slip for "${itemName}" was ACCEPTED by BHODT Admin.`
      : `Your bank slip for "${itemName}" was REJECTED by BHODT Admin. Contact support with a clear slip.`;

  await addDoc(collection(db, "users", uid, "inbox"), {
    title: status === "accepted" ? "Slip Accepted" : "Slip Rejected",
    message: msg,
    read: false,
    createdAt: serverTimestamp()
  });

  if (email) {
    await addDoc(collection(db, "mail"), {
      to: email,
      message: {
        subject: `BHODT Store: Slip ${status.toUpperCase()}`,
        text: msg
      }
    });
  }
};

window.publishAnnouncement = async () => {
  if (!isAdmin) return;
  const text = ($("announcementInput")?.value || "").trim();
  if (!text) return;

  await setDoc(doc(db, "storeMeta", "announcement"), {
    text,
    updatedAt: serverTimestamp()
  });

  const usersSnap = await getDocs(collection(db, "users"));
  await Promise.all(
    usersSnap.docs.map((u) =>
      addDoc(collection(db, "users", u.id, "inbox"), {
        title: "Admin Announcement",
        message: text,
        read: false,
        createdAt: serverTimestamp()
      })
    )
  );
  alert("Announcement updated & sent to user inboxes.");
};

window.queueBroadcastEmail = async () => {
  if (!isAdmin) return;
  const subject = ($("mailSubject")?.value || "").trim();
  const text = ($("mailBody")?.value || "").trim();
  if (!subject || !text) return;

  const usersSnap = await getDocs(collection(db, "users"));
  const tasks = usersSnap.docs
    .map((u) => u.data()?.email)
    .filter(Boolean)
    .map((email) =>
      addDoc(collection(db, "mail"), {
        to: email,
        message: { subject, text }
      })
    );

  await Promise.all(tasks);
  alert(`Queued ${tasks.length} email(s) in Firestore 'mail' collection.`);
};

function renderAdminProducts(docs) {
  const list = $("adminProductList");
  if (!list) return;
  list.innerHTML = docs
    .map((d) => {
      const p = d.data();
      return `
        <div class="admin-row">
          <div><strong>${escapeHtml(p.name)}</strong> — $${Number(p.price).toFixed(2)}</div>
          <div style="display:flex; gap:8px; align-items:center;">
            <input type="number" min="0" max="90" value="${Number(p.discount || 0)}" style="width:80px;" onchange="updateDiscount('${d.id}', this.value)" />
            <button class="btn btn-danger btn-sm" onclick="deleteItem('${d.id}')">Remove</button>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderAdminOrders(docs) {
  const container = $("adminOrdersSub");
  if (!container) return;
  if (!docs.length) {
    container.innerHTML = `<p style="color:#94a3b8;">No orders yet.</p>`;
    return;
  }

  container.innerHTML = docs
    .map((d) => {
      const o = d.data();
      const paid = Number(o.paidAmount ?? o.amount ?? 0).toFixed(2);
      return `
        <div class="admin-row">
          <div style="font-size:0.88rem; line-height:1.5;">
            <strong>${escapeHtml(o.email)}</strong> — ${escapeHtml(o.itemName)} (Paid: $${paid}) • <strong>${escapeHtml(o.status)}</strong>
            ${o.referenceId ? `<br><span style="color:#94a3b8;">Ref: ${escapeHtml(o.referenceId)}</span>` : ""}
            ${o.note ? `<br><span style="color:#cbd5e1;">Note: ${escapeHtml(o.note)}</span>` : ""}
            ${o.slipUrl ? `<br><a href="${escapeHtml(o.slipUrl)}" target="_blank" rel="noopener" style="color:var(--blue);">View Slip</a>` : ""}
          </div>
          <div style="display:flex; gap:8px;">
            <button class="btn btn-primary btn-sm" onclick="reviewOrder('${d.id}','${escapeHtml(o.uid)}','${escapeHtml(o.email)}','${escapeHtml(o.itemName)}','accepted')">Accept</button>
            <button class="btn btn-danger btn-sm" onclick="reviewOrder('${d.id}','${escapeHtml(o.uid)}','${escapeHtml(o.email)}','${escapeHtml(o.itemName)}','rejected')">Reject</button>
          </div>
        </div>
      `;
    })
    .join("");
}

// Filters & Search
document.querySelectorAll("#categoryFilters .chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll("#categoryFilters .chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    activeCategory = chip.dataset.cat || "All";
    renderCatalog();
  });
});

$("searchInput")?.addEventListener("input", renderCatalog);

// Live Firestore Listeners
let latestProductDocs = [];
onSnapshot(collection(db, "products"), (snap) => {
  latestProductDocs = snap.docs;
  if (!snap.empty) {
    products = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  renderCatalog();
  if (isAdmin) renderAdminProducts(latestProductDocs);
});

onSnapshot(doc(db, "storeMeta", "announcement"), (snap) => {
  if (snap.exists() && $("announcementText")) {
    $("announcementText").textContent = snap.data().text || "";
  }
});

// Auth State Observer
onAuthStateChanged(auth, async (user) => {
  unsubscribeOrders?.();
  unsubscribeInbox?.();
  unsubscribeOrders = null;
  unsubscribeInbox = null;

  currentUser = user;
  isAdmin = false;
  $("adminBtn")?.classList.add("hidden");
  $("adminSection")?.classList.add("hidden");

  const authBtn = $("authBtn");
  if (!user) {
    if (authBtn) {
      authBtn.innerHTML = `<i class="fa-solid fa-user"></i> Login / Register`;
      authBtn.onclick = () => window.openModal("authModal");
    }
    if ($("unreadCount")) $("unreadCount").textContent = "(0)";
    if ($("inboxList")) {
      $("inboxList").innerHTML = `<p style="color:#94a3b8;">Login to view slip approvals, rejections, and announcements.</p>`;
    }
    return;
  }

  if (authBtn) {
    authBtn.innerHTML = `<i class="fa-solid fa-right-from-bracket"></i> Logout`;
    authBtn.onclick = () => signOut(auth);
  }

  try {
    const uSnap = await getDoc(doc(db, "users", user.uid));
    isAdmin = uSnap.exists() && uSnap.data()?.role === "admin";
  } catch {
    isAdmin = false;
  }

  if (isAdmin) {
    $("adminBtn")?.classList.remove("hidden");
    renderAdminProducts(latestProductDocs);
    unsubscribeOrders = onSnapshot(collection(db, "orders"), (snap) => {
      renderAdminOrders(snap.docs);
    });
  }

  unsubscribeInbox = onSnapshot(collection(db, "users", user.uid, "inbox"), (snap) => {
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const unread = items.filter((i) => !i.read).length;
    if ($("unreadCount")) $("unreadCount").textContent = `(${unread})`;
    if ($("inboxList")) {
      $("inboxList").innerHTML = items.length
        ? items
            .map(
              (i) => `
                <div class="inbox-item">
                  <div>
                    <strong>${escapeHtml(i.title)}</strong>
                    <p style="color:#cbd5e1; font-size:0.9rem; margin-top:4px;">${escapeHtml(i.message)}</p>
                  </div>
                </div>
              `
            )
            .join("")
        : `<p style="color:#94a3b8;">No inbox messages yet.</p>`;
    }
  });
});

renderCatalog();
