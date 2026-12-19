import { auth, db, storage } from "./firebase-config.js";
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, setDoc, addDoc, deleteDoc, updateDoc,
  onSnapshot, serverTimestamp, getDocs
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  ref, uploadBytes, getDownloadURL
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";

const STARTER_ITEMS = [
  { id: "s1", name: "BHODT Recon Suite v2", category: "Security Tools", price: 25, discount: 20, img: "assets/products/recon.jpg", about: "Authorized network mapping, header audit & SSL inspection toolkit." },
  { id: "s2", name: "AES-256 Vault Pro", category: "Security Tools", price: 18, discount: 0, img: "assets/products/vault.jpg", about: "Hardware-bound encrypted file locker for sensitive project builds." },
  { id: "s3", name: "WhatsApp Smart Bot Engine", category: "Bots", price: 15, discount: 10, img: "assets/products/bot.jpg", about: "Modular Baileys automation bot with admin controls & auto-replies." },
  { id: "s4", name: "BHODT Desktop Launcher", category: "Apps", price: 20, discount: 0, img: "assets/products/app.jpg", about: "Cross-platform utility launcher with license verification." },
  { id: "s5", name: "Neon Cyber Runner 3D", category: "Games", price: 12, discount: 25, img: "assets/products/game.jpg", about: "Fast-paced cyberpunk arcade game template with source assets." },
  { id: "s6", name: "Glassmorphism Agency Kit", category: "Web UI", price: 14, discount: 0, img: "assets/products/webui.jpg", about: "Responsive dark-glass portfolio & landing page code pack." }
];

let currentUser = null;
let isAdmin = false;
let products = [...STARTER_ITEMS];
let activeCategory = "All";
let selectedItem = null;

const calcFinal = (p, d) => Number((Number(p) * (1 - Math.min(90, Math.max(0, Number(d || 0))) / 100)).toFixed(2));

window.openModal = (id) => document.getElementById(id).classList.add("open");
window.closeModal = (id) => document.getElementById(id).classList.remove("open");

window.togglePayUI = () => {
  const isCard = document.getElementById("payMethod").value === "card";
  document.getElementById("slipBox").classList.toggle("hidden", isCard);
  document.getElementById("cardBox").classList.toggle("hidden", !isCard);
};

window.toggleAdminPanel = () => {
  if (!isAdmin) return;
  document.getElementById("adminSection").classList.toggle("hidden");
};

window.showAdminSub = (tab) => {
  ["products", "orders", "broadcast"].forEach((t) => {
    document.getElementById(`admin${t[0].toUpperCase() + t.slice(1)}Sub`).classList.toggle("hidden", t !== tab);
  });
};

window.registerUser = async () => {
  const email = authEmail.value.trim(), pass = authPassword.value;
  const cred = await createUserWithEmailAndPassword(auth, email, pass);
  await setDoc(doc(db, "users", cred.user.uid), { email, role: "user", createdAt: serverTimestamp() });
  closeModal("authModal");
};

window.loginUser = async () => {
  await signInWithEmailAndPassword(auth, authEmail.value.trim(), authPassword.value);
  closeModal("authModal");
};

function renderCatalog() {
  const q = document.getElementById("searchInput").value.trim().toLowerCase();
  const list = products.filter((item) => {
    const catOk = activeCategory === "All" || item.category === activeCategory;
    const qOk = !q || item.name.toLowerCase().includes(q) || item.about.toLowerCase().includes(q);
    return catOk && qOk;
  });

  catalogGrid.innerHTML = list.map((item) => {
    const finalPrice = calcFinal(item.price, item.discount);
    return `
      <article class="card glass">
        <div>
          <div class="thumb-wrap">
            <img class="thumb" src="${item.img}" alt="${item.name}" onerror="this.src='assets/logo.jpeg'" />
            ${item.discount > 0 ? `<span class="disc-tag">-${item.discount}% OFF</span>` : ""}
          </div>
          <span class="cat-badge">${item.category}</span>
          <h3>${item.name}</h3>
          <p style="color:#94a3b8; font-size:0.88rem; margin-top:6px;">${item.about}</p>
          <div class="price-row">
            <span class="price">$${finalPrice}</span>
            ${item.discount > 0 ? `<span class="old-price">$${Number(item.price).toFixed(2)}</span>` : ""}
          </div>
        </div>
        <div class="card-actions">
          <button class="btn btn-ghost btn-sm" onclick="openDetail('${item.id}')">Details</button>
          <button class="btn btn-primary btn-sm" style="flex:1;" onclick="openCheckout('${item.id}')">Buy Now</button>
        </div>
      </article>
    `;
  }).join("");
}

window.openDetail = (id) => {
  const item = products.find((p) => p.id === id);
  if (!item) return;
  detailImg.src = item.img;
  detailName.textContent = item.name;
  detailAbout.textContent = item.about;
  detailPrice.textContent = `$${calcFinal(item.price, item.discount)} (${item.discount || 0}% off)`;
  openModal("detailModal");
};

window.openCheckout = (id) => {
  if (!currentUser) return openModal("authModal");
  const item = products.find((p) => p.id === id);
  if (!item) return;
  selectedItem = { ...item, finalPrice: calcFinal(item.price, item.discount) };
  checkoutTitle.textContent = `Buy: ${item.name}`;
  checkoutPrice.textContent = `Total: $${selectedItem.finalPrice}`;
  openModal("checkoutModal");
};

window.submitSlipOrder = async () => {
  if (!currentUser || !selectedItem) return;
  const file = slipFile.files[0];
  if (!file) return alert("Please upload a bank slip image.");

  const orderRef = await addDoc(collection(db, "orders"), {
    uid: currentUser.uid,
    email: currentUser.email,
    itemId: selectedItem.id,
    itemName: selectedItem.name,
    amount: selectedItem.finalPrice,
    status: "pending",
    createdAt: serverTimestamp()
  });

  const snap = await uploadBytes(ref(storage, `slips/${currentUser.uid}/${orderRef.id}_${file.name}`), file);
  const slipUrl = await getDownloadURL(snap.ref);
  await updateDoc(orderRef, { slipUrl });

  await addDoc(collection(db, "users", currentUser.uid, "inbox"), {
    title: "Slip Submitted",
    message: `Your slip for "${selectedItem.name}" ($${selectedItem.finalPrice}) is under admin review.`,
    read: false,
    createdAt: serverTimestamp()
  });

  closeModal("checkoutModal");
  alert("Slip submitted! Check your Inbox for updates.");
};

// Admin actions
addProductForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin) return;
  await addDoc(collection(db, "products"), {
    name: pName.value.trim(),
    category: pCategory.value,
    price: Number(pPrice.value),
    discount: Number(pDiscount.value || 0),
    img: pImg.value.trim(),
    about: pAbout.value.trim()
  });
  addProductForm.reset();
});

window.updateDiscount = async (id, discount) => {
  if (!isAdmin) return;
  await updateDoc(doc(db, "products", id), { discount: Number(discount || 0) });
};

window.deleteItem = async (id) => {
  if (!isAdmin) return;
  await deleteDoc(doc(db, "products", id));
};

window.reviewOrder = async (orderId, uid, email, itemName, status) => {
  if (!isAdmin) return;
  await updateDoc(doc(db, "orders", orderId), { status });

  const msg = status === "accepted"
    ? `Your bank slip for "${itemName}" was ACCEPTED by BHODT Admin.`
    : `Your bank slip for "${itemName}" was REJECTED by BHODT Admin. Contact support with a clear slip.`;

  await addDoc(collection(db, "users", uid, "inbox"), {
    title: status === "accepted" ? "Slip Accepted" : "Slip Rejected",
    message: msg,
    read: false,
    createdAt: serverTimestamp()
  });

  await addDoc(collection(db, "mail"), {
    to: email,
    message: { subject: `BHODT Store: Slip ${status.toUpperCase()}`, text: msg }
  });
};

window.publishAnnouncement = async () => {
  if (!isAdmin) return;
  const text = announcementInput.value.trim();
  if (!text) return;
  await setDoc(doc(db, "storeMeta", "announcement"), { text, updatedAt: serverTimestamp() });
  const usersSnap = await getDocs(collection(db, "users"));
  await Promise.all(usersSnap.docs.map((u) =>
    addDoc(collection(db, "users", u.id, "inbox"), {
      title: "Admin Announcement",
      message: text,
      read: false,
      createdAt: serverTimestamp()
    })
  ));
  alert("Announcement updated & sent to user inboxes.");
};

window.queueBroadcastEmail = async () => {
  if (!isAdmin) return;
  const subject = mailSubject.value.trim(), text = mailBody.value.trim();
  if (!subject || !text) return;
  const usersSnap = await getDocs(collection(db, "users"));
  await Promise.all(usersSnap.docs.map((u) =>
    u.data().email ? addDoc(collection(db, "mail"), { to: u.data().email, message: { subject, text } }) : null
  ));
  alert("Emails queued in Firestore 'mail' collection.");
};

// Filters & Search
document.querySelectorAll("#categoryFilters .chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll("#categoryFilters .chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    activeCategory = chip.dataset.cat;
    renderCatalog();
  });
});
searchInput.addEventListener("input", renderCatalog);

// Live Firestore Listeners
onSnapshot(collection(db, "products"), (snap) => {
  if (!snap.empty) {
    products = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  renderCatalog();
  if (isAdmin) renderAdminProducts(snap.docs);
});

onSnapshot(doc(db, "storeMeta", "announcement"), (snap) => {
  if (snap.exists()) announcementText.textContent = snap.data().text;
});

function renderAdminProducts(docs) {
  adminProductList.innerHTML = docs.map((d) => {
    const p = d.data();
    return `
      <div class="admin-row">
        <div><strong>${p.name}</strong> — $${p.price}</div>
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="number" min="0" max="90" value="${p.discount || 0}" style="width:80px;" onchange="updateDiscount('${d.id}', this.value)" />
          <button class="btn btn-danger btn-sm" onclick="deleteItem('${d.id}')">Remove</button>
        </div>
      </div>
    `;
  }).join("");
}

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  isAdmin = false;
  adminBtn.classList.add("hidden");
  adminSection.classList.add("hidden");

  if (!user) {
    authBtn.innerHTML = `<i class="fa-solid fa-user"></i> Login / Register`;
    return;
  }

  authBtn.innerHTML = `<i class="fa-solid fa-right-from-bracket"></i> Logout`;
  authBtn.onclick = () => signOut(auth);

  const uSnap = await getDoc(doc(db, "users", user.uid));
  isAdmin = uSnap.exists() && uSnap.data().role === "admin";
  if (isAdmin) {
    adminBtn.classList.remove("hidden");
    onSnapshot(collection(db, "orders"), (snap) => {
      adminOrdersSub.innerHTML = snap.docs.map((d) => {
        const o = d.data();
        return `
          <div class="admin-row">
            <div>
              <strong>${o.email}</strong> — ${o.itemName} ($${o.amount}) • <span>${o.status}</span>
              ${o.slipUrl ? `<br><a href="${o.slipUrl}" target="_blank" style="color:var(--blue);">View Slip</a>` : ""}
            </div>
            <div style="display:flex; gap:8px;">
              <button class="btn btn-primary btn-sm" onclick="reviewOrder('${d.id}','${o.uid}','${o.email}','${o.itemName}','accepted')">Accept</button>
              <button class="btn btn-danger btn-sm" onclick="reviewOrder('${d.id}','${o.uid}','${o.email}','${o.itemName}','rejected')">Reject</button>
            </div>
          </div>
        `;
      }).join("");
    });
  }

  onSnapshot(collection(db, "users", user.uid, "inbox"), (snap) => {
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    unreadCount.textContent = `(${items.filter((i) => !i.read).length})`;
    inboxList.innerHTML = items.length
      ? items.map((i) => `<div class="inbox-item"><div><strong>${i.title}</strong><p style="color:#cbd5e1; font-size:0.9rem;">${i.message}</p></div></div>`).join("")
      : `<p style="color:#94a3b8;">No inbox messages yet.</p>`;
  });
});

renderCatalog();
