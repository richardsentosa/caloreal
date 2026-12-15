const API_BASE = "";

const QUICK_INGREDIENTS = [
  { name: "Telur", emoji: "🥚", qty: "4 butir" },
  { name: "Dada Ayam", emoji: "🍗", qty: "2 potong" },
  { name: "Bayam", emoji: "🥬", qty: "1 ikat" },
  { name: "Brokoli", emoji: "🥦", qty: "1 bonggol" },
  { name: "Nasi", emoji: "🍚", qty: "2 porsi" },
  { name: "Alpukat", emoji: "🥑", qty: "1 buah" },
  { name: "Keju", emoji: "🧀", qty: "secukupnya" },
  { name: "Bawang Putih", emoji: "🧄", qty: "5 siung" },
  { name: "Susu", emoji: "🥛", qty: "1 kotak" },
  { name: "Roti Gandum", emoji: "🍞", qty: "4 lembar" }
];

let pendingDetectedItems = [];
let statsMode = "weekly";
let cachedStats = null;

const el = (id) => document.getElementById(id);
const getToken = () => localStorage.getItem("caloreal_token");
const formatNum = (value) => Math.round(value).toLocaleString("id-ID");

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function formatAiText(text) {
  return escapeHtml(text)
    .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
    .replace(/\n/g, "<br>");
}

function showToast(message, type = "success", icon = "✅") {
  const styles = {
    success: "bg-emeraldFresh text-white border-emerald-700",
    warning: "bg-honey text-charcoal border-amber-500",
    danger: "bg-coral text-white border-red-600",
    info: "bg-white text-charcoal border-borderWarm shadow-xl"
  };

  const toast = document.createElement("div");
  toast.className = `toast-enter pointer-events-auto px-4 py-3 rounded-2xl border shadow-lg flex items-center gap-3 text-xs sm:text-sm font-bold ${styles[type] || styles.info}`;
  toast.innerHTML = `<span class="text-base shrink-0">${icon}</span><span class="flex-1">${escapeHtml(message)}</span>`;
  el("toast-container").appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(-8px)";
    toast.style.transition = "all 0.25s ease";
    setTimeout(() => toast.remove(), 260);
  }, 3200);
}

async function api(path, options = {}) {
  const headers = { Authorization: "Bearer " + getToken() };
  const isFormData = options.body instanceof FormData;

  if (!isFormData && options.body) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(options.body);
  }

  const res = await fetch(API_BASE + path, { ...options, headers });
  if (res.status === 401 && path !== "/api/login") {
    localStorage.removeItem("caloreal_token");
    showAuth();
    throw new Error("Sesi berakhir");
  }

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.detail || "Terjadi kesalahan");
  }
  return data;
}

function compressImage(file, maxWidth = 1024, quality = 0.82) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        canvas.toBlob((blob) => {
          if (blob) {
            resolve(new File([blob], "photo.jpg", { type: "image/jpeg" }));
          } else {
            resolve(file);
          }
        }, "image/jpeg", quality);
      };
      img.onerror = () => resolve(file);
      img.src = event.target.result;
    };
    reader.onerror = () => resolve(file);
    reader.readAsDataURL(file);
  });
}

function setDropzoneState(prefix, state, imageUrl = "") {
  const prompt = el(`${prefix}DropPrompt`);
  const wrap = el(`${prefix}PreviewWrap`);
  const overlay = el(`${prefix}ScanOverlay`);
  const actions = el(`${prefix}PreviewActions`);

  if (state === "scanning") {
    prompt.classList.add("hidden");
    wrap.classList.remove("hidden");
    el(`${prefix}PreviewImg`).src = imageUrl;
    overlay.classList.remove("hidden");
    if (actions) actions.classList.add("hidden");
  } else if (state === "preview") {
    overlay.classList.add("hidden");
    if (actions) actions.classList.remove("hidden");
  } else {
    overlay.classList.add("hidden");
    if (actions) actions.classList.add("hidden");
    wrap.classList.add("hidden");
    prompt.classList.remove("hidden");
  }
}

function showAuth() {
  el("authSection").classList.remove("hidden");
  el("appSection").classList.add("hidden");
}

function showApp() {
  el("authSection").classList.add("hidden");
  el("appSection").classList.remove("hidden");
  el("today-date-label").textContent = new Date().toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long"
  });
  renderQuickAdd();
  loadSummary();
}

function switchAuthTab(mode) {
  const isLogin = mode === "login";
  const activeClass = "py-2 rounded-xl text-xs font-extrabold bg-white text-emeraldFresh shadow-sm transition-all";
  const idleClass = "py-2 rounded-xl text-xs font-bold text-mutedText hover:text-charcoal transition-all";

  el("authAlert").classList.add("hidden");
  el("loginForm").classList.toggle("hidden", !isLogin);
  el("registerForm").classList.toggle("hidden", isLogin);
  el("tabBtnLogin").className = isLogin ? activeClass : idleClass;
  el("tabBtnRegister").className = isLogin ? idleClass : activeClass;
}

function renderGauge(consumed, target, remaining) {
  const ratio = Math.min(consumed / target, 1.15);
  const clampedRatio = Math.min(consumed / target, 1);

  el("pinned-consumed").textContent = formatNum(consumed);
  el("pinned-target").textContent = `${formatNum(target)} kkal`;

  const pinnedRem = el("pinned-remaining");
  const pinnedBar = el("pinned-bar-fill");
  const isOver = remaining < 0;

  if (isOver) {
    pinnedRem.textContent = `Lebih ${formatNum(Math.abs(remaining))} kkal`;
    pinnedRem.className = "font-extrabold text-coral tabular-nums text-sm";
    pinnedBar.className = "h-full bg-coral rounded-full transition-all duration-500";
  } else {
    pinnedRem.textContent = `${formatNum(remaining)} kkal`;
    pinnedRem.className = "font-extrabold text-emeraldFresh tabular-nums text-sm";
    pinnedBar.className = "h-full bg-emeraldFresh rounded-full transition-all duration-500";
  }
  pinnedBar.style.width = `${Math.min(100, (consumed / target) * 100)}%`;

  const arcEl = el("gauge-arc-fill");
  const badgeEl = el("gauge-status-badge");
  arcEl.style.strokeDashoffset = 377 - (clampedRatio * 377);
  el("gauge-needle-group").style.transform = `rotate(${-90 + (Math.min(ratio, 1.05) * 180)}deg)`;

  if (consumed > target) {
    arcEl.style.stroke = "#D95D4E";
    badgeEl.textContent = "Melebihi Target";
    badgeEl.className = "px-2.5 py-1 rounded-full text-xs font-bold bg-coralLight text-coral";
  } else if (consumed / target >= 0.8) {
    arcEl.style.stroke = "#E9A83B";
    badgeEl.textContent = "Hampir Penuh";
    badgeEl.className = "px-2.5 py-1 rounded-full text-xs font-bold bg-honeyLight text-amber-800";
  } else {
    arcEl.style.stroke = "#2F7D57";
    badgeEl.textContent = "Aman";
    badgeEl.className = "px-2.5 py-1 rounded-full text-xs font-bold bg-emeraldLight text-emeraldFresh";
  }

  el("home-consumed").textContent = formatNum(consumed);
  el("home-target").textContent = formatNum(target);

  const remWrap = el("home-remaining-wrap");
  if (isOver) {
    remWrap.className = "text-sm font-semibold text-coral mt-1 tabular-nums";
    remWrap.innerHTML = `Melebihi Target: <span>${formatNum(Math.abs(remaining))} kkal</span>`;
  } else {
    remWrap.className = "text-sm font-semibold text-emeraldFresh mt-1 tabular-nums";
    remWrap.innerHTML = `Sisa Budget: <span>${formatNum(remaining)} kkal</span>`;
  }
}

function updateMacroBar(key, current, target) {
  el(`macro-${key}-val`).textContent = `${current}g`;
  el(`macro-${key}-target`).textContent = `${target}g`;
  el(`macro-${key}-bar`).style.width = `${Math.min(100, (current / target) * 100)}%`;
}

function renderFridge(items) {
  el("fridge-count-badge").textContent = items.length;
  const container = el("fridge-inventory-list");

  if (items.length === 0) {
    container.innerHTML = `<div class="col-span-full py-10 text-center text-sm text-mutedText bg-cream rounded-2xl border border-dashed border-borderWarm">Kulkas masih kosong. Foto kulkas atau tambah bahan di samping!</div>`;
    return;
  }

  container.innerHTML = items.map((item) => `
    <div class="p-3.5 rounded-2xl bg-cream border border-borderWarm flex items-center justify-between gap-2">
      <div class="min-w-0">
        <p class="text-sm font-bold text-charcoal truncate">${escapeHtml(item.nama_bahan)}</p>
        <p class="text-[11px] font-semibold text-mutedText">${escapeHtml(item.jumlah)}</p>
      </div>
      <button onclick="deleteFridge(${item.id})" class="px-2.5 py-1.5 rounded-xl bg-white border border-borderWarm hover:bg-coralLight hover:text-coral hover:border-coral/30 text-xs font-bold transition-colors shrink-0">
        Hapus
      </button>
    </div>
  `).join("");
}

function renderFoodLogs(logs) {
  el("log-count-badge").textContent = `${logs.length} menu`;
  const container = el("meal-log-list");

  if (logs.length === 0) {
    container.innerHTML = `<div class="py-8 text-center text-sm text-mutedText bg-cream rounded-2xl border border-dashed border-borderWarm">Belum ada catatan makanan hari ini.</div>`;
    return;
  }

  container.innerHTML = logs.map((log) => `
    <div class="p-3.5 rounded-2xl bg-cream border border-borderWarm flex items-center justify-between gap-2">
      <div class="min-w-0">
        <p class="text-sm font-extrabold text-charcoal truncate">${escapeHtml(log.nama_makanan)}</p>
        <p class="text-[11px] text-mutedText tabular-nums">P: ${log.protein}g • K: ${log.karbo}g • L: ${log.lemak}g</p>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <span class="px-2.5 py-1 rounded-xl bg-emeraldLight text-emeraldFresh text-xs font-extrabold tabular-nums">${formatNum(log.kalori)} kkal</span>
        <button onclick="deleteFoodLog(${log.id})" title="Hapus log" class="w-7 h-7 rounded-lg bg-white border border-borderWarm hover:bg-coralLight hover:text-coral text-xs font-bold">✕</button>
      </div>
    </div>
  `).join("");
}

function renderQuickAdd() {
  el("quick-add-grid").innerHTML = QUICK_INGREDIENTS.map((item) => `
    <button type="button" onclick="quickAddFridge('${item.name}', '${item.qty}')"
      class="px-3 py-1.5 rounded-xl bg-cream hover:bg-emeraldLight border border-borderWarm hover:border-emeraldFresh text-xs font-bold text-charcoal hover:text-emeraldFresh transition-all flex items-center gap-1.5">
      <span>${item.emoji}</span>
      <span>${item.name}</span>
    </button>
  `).join("");
}

function renderStatsChart() {
  if (!cachedStats) return;

  const isWeekly = statsMode === "weekly";
  const list = isWeekly ? cachedStats.weekly : cachedStats.monthly;
  const target = cachedStats.target_kalori || 2000;
  const maxVal = Math.max(target * 1.25, ...list.map((d) => d.kalori), 2000);

  el("statsChartTitle").textContent = isWeekly
    ? "Rekap Mingguan (7 Hari Terakhir)"
    : "Rekap Bulanan (30 Hari Terakhir)";

  el("stats-bars").innerHTML = list.map((d) => {
    const hPct = Math.max(4, Math.round((d.kalori / maxVal) * 100));
    let color = "bg-emeraldFresh";
    if (d.is_today) color = "bg-honey";
    else if (d.kalori > target) color = "bg-coral";
    else if (d.kalori === 0) color = "bg-borderWarm";

    const widthClass = isWeekly ? "flex-1" : "w-4 shrink-0";
    const labelText = isWeekly ? d.label : d.label.split("/")[0];
    const topLabel = isWeekly
      ? `<span class="text-[10px] font-bold text-mutedText mb-1 tabular-nums">${d.kalori > 0 ? formatNum(d.kalori) : "-"}</span>`
      : "";

    return `
      <div class="flex flex-col items-center justify-end h-full ${widthClass}" title="${d.tanggal}: ${formatNum(d.kalori)} kkal">
        ${topLabel}
        <div class="w-full max-w-[34px] ${color} rounded-t-lg transition-all duration-500" style="height: ${hPct}%;"></div>
        <span class="mt-1.5 text-[10px] font-bold ${d.is_today ? "text-emeraldFresh underline" : "text-mutedText"}">${labelText}</span>
      </div>
    `;
  }).join("");
}

async function loadSummary() {
  const data = await api("/api/summary");
  el("header-user-name").textContent = data.nama;
  el("hero-user-name").textContent = data.nama;

  if (data.profile) {
    el("profNama").value = data.profile.nama;
    el("profBerat").value = data.profile.berat_badan;
    el("profTinggi").value = data.profile.tinggi_badan;
    el("profUsia").value = data.profile.usia;
    el("profGender").value = data.profile.gender;
    el("profAktivitas").value = data.profile.aktivitas;
    el("profTujuan").value = data.profile.tujuan || "maintain";
  }

  const target = data.target_kalori || 2000;
  renderGauge(data.total_kalori || 0, target, data.sisa_kalori);
  updateMacroBar("karbo", data.macros.karbo, Math.round((target * 0.45) / 4));
  updateMacroBar("protein", data.macros.protein, Math.round((target * 0.26) / 4));
  updateMacroBar("lemak", data.macros.lemak, Math.round((target * 0.29) / 9));

  renderFridge(data.fridge_items);
  renderFoodLogs(data.food_logs);
  loadStats();
}

async function loadStats() {
  cachedStats = await api("/api/stats");
  el("statActiveDays").textContent = `${cachedStats.monthly_summary.hari_aktif} hari`;
  el("statAvgMonthly").textContent = `${formatNum(cachedStats.monthly_summary.rata_rata)} kkal`;
  el("statTotalMonthly").textContent = `${formatNum(cachedStats.monthly_summary.total_kalori)} kkal`;
  renderStatsChart();
}

window.deleteFoodLog = async (id) => {
  await api(`/api/food-logs/${id}`, { method: "DELETE" });
  showToast("Log makanan dihapus.", "info", "🗑️");
  loadSummary();
};

window.quickAddFridge = async (nama, jumlah) => {
  await api("/api/fridge", { method: "POST", body: [{ nama_bahan: nama, jumlah }] });
  showToast(`"${nama}" ditambahkan ke kulkas.`, "success", "🧊");
  loadSummary();
};

window.deleteFridge = async (id) => {
  await api(`/api/fridge/${id}`, { method: "DELETE" });
  showToast("Bahan dihapus dari kulkas.", "info", "🗑️");
  loadSummary();
};

el("tabBtnLogin").addEventListener("click", () => switchAuthTab("login"));
el("tabBtnRegister").addEventListener("click", () => switchAuthTab("register"));

el("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const data = await api("/api/login", {
      method: "POST",
      body: {
        email: el("loginEmail").value,
        password: el("loginPassword").value
      }
    });
    localStorage.setItem("caloreal_token", data.token);
    showToast(`Selamat datang kembali, ${data.nama}!`, "success", "👋");
    showApp();
  } catch (err) {
    el("authAlert").textContent = err.message;
    el("authAlert").classList.remove("hidden");
  }
});

el("registerForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const data = await api("/api/register", {
      method: "POST",
      body: {
        nama: el("regNama").value,
        email: el("regEmail").value,
        password: el("regPassword").value,
        berat_badan: parseFloat(el("regBerat").value),
        tinggi_badan: parseFloat(el("regTinggi").value),
        usia: parseInt(el("regUsia").value),
        gender: el("regGender").value,
        aktivitas: el("regAktivitas").value,
        tujuan: el("regTujuan").value
      }
    });
    localStorage.setItem("caloreal_token", data.token);
    showToast(`Akun siap! Target harianmu ${formatNum(data.target_kalori)} kkal.`, "success", "🎉");
    showApp();
  } catch (err) {
    el("authAlert").textContent = err.message;
    el("authAlert").classList.remove("hidden");
  }
});

el("btnOpenProfile").addEventListener("click", () => el("profileModal").classList.remove("hidden"));
el("btnCloseProfile").addEventListener("click", () => el("profileModal").classList.add("hidden"));
el("profileModal").addEventListener("click", (e) => {
  if (e.target === el("profileModal")) el("profileModal").classList.add("hidden");
});

el("btnLogout").addEventListener("click", async () => {
  await api("/api/logout", { method: "POST" });
  localStorage.removeItem("caloreal_token");
  el("profileModal").classList.add("hidden");
  showAuth();
  showToast("Berhasil logout.", "info", "👋");
});

el("profileForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const data = await api("/api/profile", {
      method: "PUT",
      body: {
        nama: el("profNama").value.trim(),
        berat_badan: parseFloat(el("profBerat").value),
        tinggi_badan: parseFloat(el("profTinggi").value),
        usia: parseInt(el("profUsia").value),
        gender: el("profGender").value,
        aktivitas: el("profAktivitas").value,
        tujuan: el("profTujuan").value
      }
    });
    el("profileModal").classList.add("hidden");
    showToast(`Profil diperbarui! Target baru: ${formatNum(data.target_kalori)} kkal.`, "success", "✅");
    loadSummary();
  } catch (err) {
    showToast(err.message, "danger", "⚠️");
  }
});

async function handleFoodImageUpload(e) {
  const file = e.target.files[0];
  if (!file) return;

  setDropzoneState("food", "scanning", URL.createObjectURL(file));

  try {
    const formData = new FormData();
    formData.append("file", await compressImage(file));
    const data = await api("/api/scan-food", { method: "POST", body: formData });

    el("foodNama").value = data.nama_makanan || "";
    el("foodKalori").value = data.kalori || 0;
    el("foodProtein").value = data.protein || 0;
    el("foodKarbo").value = data.karbo || 0;
    el("foodLemak").value = data.lemak || 0;
    el("aiBadgeFood").classList.remove("hidden");
    setDropzoneState("food", "preview");
    showToast("Makanan terdeteksi! Cek angkanya lalu klik Simpan.", "success", "✨");
  } catch {
    setDropzoneState("food", "reset");
    showToast("Gagal memindai foto makanan. Coba lagi.", "danger", "⚠️");
  } finally {
    e.target.value = "";
  }
}

el("foodCameraInput").addEventListener("change", handleFoodImageUpload);
el("foodImageInput").addEventListener("change", handleFoodImageUpload);

el("foodLogForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nama = el("foodNama").value.trim();
  const kalori = parseInt(el("foodKalori").value);

  await api("/api/food-logs", {
    method: "POST",
    body: {
      nama_makanan: nama,
      kalori,
      protein: parseFloat(el("foodProtein").value) || 0,
      karbo: parseFloat(el("foodKarbo").value) || 0,
      lemak: parseFloat(el("foodLemak").value) || 0
    }
  });

  e.target.reset();
  el("aiBadgeFood").classList.add("hidden");
  setDropzoneState("food", "reset");
  showToast(`"${nama}" (+${formatNum(kalori)} kkal) tersimpan!`, "success", "✅");
  loadSummary();
});

async function handleFridgeImageUpload(e) {
  const file = e.target.files[0];
  if (!file) return;

  setDropzoneState("fridge", "scanning", URL.createObjectURL(file));

  try {
    const formData = new FormData();
    formData.append("file", await compressImage(file));
    const data = await api("/api/scan-fridge", { method: "POST", body: formData });

    if (data.items && data.items.length > 0) {
      pendingDetectedItems = data.items;
      el("detectedFridgeList").innerHTML = data.items.map((item, idx) => `
        <label class="flex items-center justify-between p-3 rounded-2xl bg-cream border border-borderWarm cursor-pointer hover:border-emeraldFresh">
          <div class="flex items-center gap-3">
            <input type="checkbox" data-idx="${idx}" checked class="w-4 h-4 accent-emeraldFresh rounded" />
            <span class="text-sm font-bold text-charcoal">${escapeHtml(item.nama_bahan)}</span>
          </div>
          <span class="text-xs font-semibold text-mutedText">${escapeHtml(item.jumlah)}</span>
        </label>
      `).join("");
      el("fridgeScanModal").classList.remove("hidden");
    } else {
      showToast("Tidak ada bahan yang terdeteksi di foto.", "warning", "🔍");
    }
  } catch {
    showToast("Gagal memindai foto kulkas.", "danger", "⚠️");
  } finally {
    setDropzoneState("fridge", "reset");
    e.target.value = "";
  }
}

el("fridgeCameraInput").addEventListener("change", handleFridgeImageUpload);
el("fridgeImageInput").addEventListener("change", handleFridgeImageUpload);

const closeFridgeModal = () => el("fridgeScanModal").classList.add("hidden");
el("btnCloseFridgeModal").addEventListener("click", closeFridgeModal);
el("btnCancelFridgeModal").addEventListener("click", closeFridgeModal);

el("btnConfirmFridgeModal").addEventListener("click", async () => {
  const checked = document.querySelectorAll("#detectedFridgeList input[type='checkbox']:checked");
  const selected = Array.from(checked).map((cb) => pendingDetectedItems[parseInt(cb.dataset.idx)]);

  closeFridgeModal();
  if (selected.length === 0) return;

  await api("/api/fridge", { method: "POST", body: selected });
  showToast(`${selected.length} bahan berhasil masuk kulkas!`, "success", "🧊");
  loadSummary();
});

el("fridgeManualForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nama = el("fridgeNama").value.trim();
  const jumlah = el("fridgeJumlah").value.trim() || "secukupnya";

  await api("/api/fridge", { method: "POST", body: [{ nama_bahan: nama, jumlah }] });
  e.target.reset();
  showToast(`"${nama}" ditambahkan ke kulkas.`, "success", "🧊");
  loadSummary();
});

function setStatsTab(mode) {
  statsMode = mode;
  const activeClass = "px-3 py-1 rounded-lg text-xs font-extrabold bg-white text-emeraldFresh shadow-sm";
  const idleClass = "px-3 py-1 rounded-lg text-xs font-bold text-mutedText hover:text-charcoal";

  el("btnTabWeekly").className = mode === "weekly" ? activeClass : idleClass;
  el("btnTabMonthly").className = mode === "monthly" ? activeClass : idleClass;
  renderStatsChart();
}

el("btnTabWeekly").addEventListener("click", () => setStatsTab("weekly"));
el("btnTabMonthly").addEventListener("click", () => setStatsTab("monthly"));

function appendChat(html, isUser = false) {
  const wrap = document.createElement("div");
  if (isUser) {
    wrap.className = "flex justify-end";
    wrap.innerHTML = `<div class="bg-emeraldFresh text-white rounded-2xl rounded-tr-none px-3.5 py-2.5 text-xs font-medium max-w-[82%] shadow-sm">${html}</div>`;
  } else {
    wrap.className = "flex items-start gap-2.5";
    wrap.innerHTML = `
      <div class="w-7 h-7 rounded-full bg-honeyLight border border-amber-200 flex items-center justify-center text-sm shrink-0">👨‍🍳</div>
      <div class="bg-white border border-borderWarm rounded-2xl rounded-tl-none p-3 text-xs text-charcoal max-w-[85%] shadow-sm leading-relaxed">${html}</div>
    `;
  }
  const box = el("chat-messages");
  box.appendChild(wrap);
  box.scrollTop = box.scrollHeight;
  return wrap;
}

async function sendChat(message) {
  appendChat(escapeHtml(message), true);
  const typingEl = appendChat('<span class="text-mutedText italic">Koki AI sedang meracik saran...</span>', false);

  try {
    const data = await api("/api/chat-recipe", { method: "POST", body: { message } });
    typingEl.remove();
    appendChat(formatAiText(data.reply || "Maaf, tidak ada respons."), false);
  } catch {
    typingEl.remove();
    appendChat("Maaf, gagal menghubungi Koki AI.", false);
  }
}

el("btn-open-chat").addEventListener("click", () => el("chat-window").classList.toggle("hidden"));
el("btn-close-chat").addEventListener("click", () => el("chat-window").classList.add("hidden"));

el("chat-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const msg = el("chat-input").value.trim();
  if (!msg) return;
  el("chat-input").value = "";
  sendChat(msg);
});

document.querySelectorAll(".chat-quick-btn").forEach((btn) => {
  btn.addEventListener("click", () => sendChat(btn.dataset.prompt));
});

const navLinks = document.querySelectorAll(".nav-link");
const observer = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (entry.isIntersecting) {
      navLinks.forEach((link) => {
        link.classList.toggle("active", link.dataset.section === entry.target.id);
      });
    }
  });
}, { rootMargin: "-35% 0px -55% 0px" });

document.querySelectorAll("section[id]").forEach((sec) => observer.observe(sec));

if (getToken()) {
  showApp();
} else {
  showAuth();
}