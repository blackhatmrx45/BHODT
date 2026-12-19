import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, setDoc, addDoc, deleteDoc, updateDoc,
  query, where, onSnapshot, getDocs, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
let currentUser = null;
let isAdmin = false;
let latestInboxDocs = [];
let unsubs = [];

const escapeHtml = (v = "") =>
  String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const pillClass = (status = "pending") =>
  status === "accepted" ? "pill-accepted" : status === "rejected" ? "pill-rejected" : "pill-pending";

window.logoutUser = async () => {
  await signOut(auth);
  window.location.href = "store.html";
};

window.switchAdminTab = (tab) => {
  ["products", "orders", "broadcast"].forEach((t) => {
    $(`adminTab-${t}`)?.classList.toggle("hidden", t !== tab);
  });
};

window.markAllInboxRead = async () => {
  if (!currentUser || !latestInboxDocs.length) return;
  await Promise.all(
    latestInboxDocs.filter((d) => !d.data().read).map((d) => updateDoc(d.ref, { read: true }))
  );
};

$("addProductForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin) return;
  await addDoc(collection(db, "products"), {
    name: $("pName").value.trim(),
    category: $("pCategory").value,
    price: Number($("pPrice").value),
    discount: Math.min(90, Math.max(0, Number($("pDiscount").value || 0))),
    img: $("pImg").value.trim() || "assets/logo.jpeg",
    about: $("pAbout").value.trim()
  });
  e.target.reset();
});

window.updateDiscount = async (id, discount) => {
  if (!isAdmin) return;
  await updateDoc(doc(db, "products", id), { discount: Math.min(90, Math.max(0, Number(discount || 0))) });
};

window.deleteProduct = async (id) => {
  if (!isAdmin || !confirm("Remove this item?")) return;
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
      message: { subject: `BHODT Store: Slip ${status.toUpperCase()}`, text: msg }
    });
  }
};

window.publishAnnouncement = async () => {
  if (!isAdmin) return;
  const text = ($("announcementInput")?.value || "").trim();
  if (!text) return;
  await setDoc(doc(db, "storeMeta", "announcement"), { text, updatedAt: serverTimestamp() });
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
  alert("Announcement published & sent to user inboxes.");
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
    .map((email) => addDoc(collection(db, "mail"), { to: email, message: { subject, text } }));
  await Promise.all(tasks);
  alert(`Queued ${tasks.length} email(s).`);
};

onAuthStateChanged(auth, async (user) => {
  unsubs.forEach((fn) => fn?.());
  unsubs = [];
  currentUser = user;
  isAdmin = false;

  if (!user) {
    $("guestNotice")?.classList.remove("hidden");
    $("dashContent")?.classList.add("hidden");
    return;
  }

  $("guestNotice")?.classList.add("hidden");
  $("dashContent")?.classList.remove("hidden");
  $("userEmailStat").textContent = user.email || user.uid;

  try {
    const uSnap = await getDoc(doc(db, "users", user.uid));
    isAdmin = uSnap.exists() && uSnap.data()?.role === "admin";
  } catch {
    isAdmin = false;
  }

  $("userRoleStat").textContent = isAdmin ? "admin" : "user";
  $("adminPanel")?.classList.toggle("hidden", !isAdmin);

  // User inbox
  unsubs.push(
    onSnapshot(collection(db, "users", user.uid, "inbox"), (snap) => {
      latestInboxDocs = snap.docs;
      const unread = snap.docs.filter((d) => !d.data().read).length;
      $("unreadStat").textContent = String(unread);
      $("inboxList").innerHTML = snap.docs.length
        ? snap.docs
            .map((d) => {
              const i = d.data();
              return `
                <div class="item-row ${i.read ? "" : "unread"}">
                  <div>
                    <strong>${escapeHtml(i.title)}</strong>
                    <p style="color:#cbd5e1; font-size:0.88rem; margin-top:4px;">${escapeHtml(i.message)}</p>
                  </div>
                  <span class="pill ${i.read ? "pill-accepted" : "pill-pending"}">${i.read ? "Read" : "New"}</span>
                </div>
              `;
            })
            .join("")
        : `<p style="color:#94a3b8;">No messages yet.</p>`;
    })
  );

  // User orders
  unsubs.push(
    onSnapshot(query(collection(db, "orders"), where("uid", "==", user.uid)), (snap) => {
      $("myOrdersStat").textContent = String(snap.size);
      $("myOrdersList").innerHTML = snap.size
        ? snap.docs
            .map((d) => {
              const o = d.data();
              return `
                <div class="item-row">
                  <div>
                    <strong>${escapeHtml(o.itemName)}</strong> — $${Number(o.paidAmount ?? o.amount ?? 0).toFixed(2)}
                    ${o.referenceId ? `<br><small style="color:#94a3b8;">Ref: ${escapeHtml(o.referenceId)}</small>` : ""}
                    ${o.slipUrl ? `<br><a href="${escapeHtml(o.slipUrl)}" target="_blank" rel="noopener" style="color:var(--blue);">View Slip</a>` : ""}
                  </div>
                  <span class="pill ${pillClass(o.status)}">${escapeHtml(o.status || "pending")}</span>
                </div>
              `;
            })
            .join("")
        : `<p style="color:#94a3b8;">No orders submitted yet.</p>`;
    })
  );

  if (isAdmin) {
    unsubs.push(
      onSnapshot(collection(db, "products"), (snap) => {
        $("adminProductsList").innerHTML = snap.docs
          .map((d) => {
            const p = d.data();
            return `
              <div class="item-row">
                <div><strong>${escapeHtml(p.name)}</strong> — $${Number(p.price).toFixed(2)}</div>
                <div style="display:flex; gap:8px;">
                  <input type="number" min="0" max="90" value="${Number(p.discount || 0)}" style="width:80px;" onchange="updateDiscount('${d.id}', this.value)" />
                  <button class="btn btn-danger btn-sm" onclick="deleteProduct('${d.id}')">Remove</button>
                </div>
              </div>
            `;
          })
          .join("");
      })
    );

    unsubs.push(
      onSnapshot(collection(db, "orders"), (snap) => {
        $("adminTab-orders").innerHTML = snap.docs
          .map((d) => {
            const o = d.data();
            return `
              <div class="item-row">
                <div style="font-size:0.88rem;">
                  <strong>${escapeHtml(o.email)}</strong> — ${escapeHtml(o.itemName)} ($${Number(o.paidAmount ?? o.amount ?? 0).toFixed(2)})
                  <span class="pill ${pillClass(o.status)}" style="margin-left:6px;">${escapeHtml(o.status)}</span>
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
      })
    );
  }
});
