// ===== 存储约定（首页 <-> 相机页 共用）=====
// sessionStorage "apc_refs"   : [{ dataUrl, tags }]  首页选中的参考图，相机页读取后清除
// localStorage   "apc_drafts" : [{ id, thumb, title, ts }]  草稿箱（后续拍摄/修图页写入）

const MAX_REFS = 3;

// 内置灵感库占位图（SVG 渐变生成，免外部资源）。
// 之后换成真实样张：把图片放进 mobile/assets/refs/ 并把 src 改成路径即可。
const BUILTIN_REFS = [
  { title: "咖啡馆 · 侧窗光", h: 220, c1: "#f6d365", c2: "#fda085" },
  { title: "街拍 · 低机位显腿长", h: 280, c1: "#43cea2", c2: "#185a9d" },
  { title: "落日逆光 · 剪影", h: 240, c1: "#ff9966", c2: "#ff5e62" },
  { title: "极简白墙 · 三分构图", h: 200, c1: "#e0eafc", c2: "#cfdef3" },
  { title: "夜景霓虹 · 半身", h: 270, c1: "#7f00ff", c2: "#e100ff" },
  { title: "草地 · 自然光全身", h: 230, c1: "#a8e063", c2: "#56ab2f" },
];

function makePlaceholder(item) {
  const w = 300;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${item.h}" viewBox="0 0 ${w} ${item.h}">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${item.c1}"/><stop offset="1" stop-color="${item.c2}"/>` +
    `</linearGradient></defs>` +
    `<rect width="100%" height="100%" fill="url(#g)"/>` +
    `<circle cx="${w * 0.62}" cy="${item.h * 0.42}" r="${item.h * 0.13}" fill="rgba(255,255,255,0.35)"/>` +
    `<rect x="${w * 0.5}" y="${item.h * 0.55}" width="${w * 0.24}" height="${item.h * 0.4}" rx="18" fill="rgba(255,255,255,0.28)"/>` +
    `</svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

const state = {
  refs: BUILTIN_REFS.map((r, i) => ({ id: `builtin-${i}`, title: r.title, src: makePlaceholder(r) })),
  selected: [], // 选中顺序的 id 列表
  petVoice: true,
};

const $ = (id) => document.getElementById(id);
const els = {
  waterfall: $("waterfall"),
  selectBar: $("selectBar"),
  selectInfo: $("selectInfo"),
  selectGo: $("selectGo"),
  selectClear: $("selectClear"),
  refUpload: $("refUploadInput"),
  retouchCard: $("retouchCard"),
  retouchInput: $("retouchInput"),
  draftRow: $("draftRow"),
  draftCount: $("draftCount"),
  petAvatar: $("petAvatar"),
  petBubble: $("petBubble"),
  petVoiceBtn: $("petVoiceBtn"),
  tabMine: $("tabMine"),
  toast: $("toast"),
};

let toastTimer = null;
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 1800);
}

// ===== 桌宠 =====
const PETS = ["🐱", "🐶", "🐰", "🦊"];
const PET_LINES = [
  "今天想拍点什么？我给你当摄影副驾~",
  "选张喜欢的参考图，我帮你一键复刻！",
  "站在窗边光线最好，试试看？",
  "放心拍，我会提醒你往哪走半步~",
];
let petIdx = 0;
els.petAvatar.addEventListener("click", () => {
  petIdx = (petIdx + 1) % PETS.length;
  els.petAvatar.textContent = PETS[petIdx];
  els.petBubble.textContent = PET_LINES[petIdx % PET_LINES.length];
});
els.petVoiceBtn.addEventListener("click", () => {
  state.petVoice = !state.petVoice;
  els.petVoiceBtn.textContent = state.petVoice ? "🔊" : "🔇";
  toast(state.petVoice ? "语音播报已开启" : "语音播报已关闭");
});

// ===== 灵感库瀑布流 + 多选 =====
function renderWaterfall() {
  els.waterfall.innerHTML = "";
  state.refs.forEach((ref) => {
    const idx = state.selected.indexOf(ref.id);
    const item = document.createElement("div");
    item.className = "ref-item" + (idx >= 0 ? " selected" : "");
    item.dataset.id = ref.id;
    item.innerHTML =
      `<img src="${ref.src}" alt="${ref.title}" loading="lazy" />` +
      `<div class="ref-badge">${idx >= 0 ? idx + 1 : ""}</div>` +
      `<div class="ref-caption">${ref.title}</div>`;
    els.waterfall.appendChild(item);
  });
  renderSelectBar();
}

function renderSelectBar() {
  const n = state.selected.length;
  els.selectBar.classList.toggle("hidden", n === 0);
  if (n === 0) return;
  if (n === 1) {
    els.selectInfo.textContent = "已选 1 张 · 可一键复刻";
    els.selectGo.textContent = "✨ 一键复刻开拍";
  } else {
    els.selectInfo.textContent = `已选 ${n} 张 · 按标签拆解`;
    els.selectGo.textContent = "去拍摄";
  }
}

els.waterfall.addEventListener("click", (e) => {
  const item = e.target.closest(".ref-item");
  if (!item) return;
  const id = item.dataset.id;
  const at = state.selected.indexOf(id);
  if (at >= 0) {
    state.selected.splice(at, 1);
  } else if (state.selected.length >= MAX_REFS) {
    toast(`最多选 ${MAX_REFS} 张参考图`);
    return;
  } else {
    state.selected.push(id);
  }
  renderWaterfall();
});

els.selectClear.addEventListener("click", () => {
  state.selected = [];
  renderWaterfall();
});

// 把选中的参考图交给相机页（1 张 => 一键复刻；多张 => 默认勾选「构图」，到相机页再改标签）
els.selectGo.addEventListener("click", async () => {
  const picked = state.selected
    .map((id) => state.refs.find((r) => r.id === id))
    .filter(Boolean);
  const payload = [];
  for (const ref of picked) {
    payload.push({ dataUrl: await toJpegDataUrl(ref.src), tags: picked.length === 1 ? [] : ["构图"] });
  }
  try {
    sessionStorage.setItem("apc_refs", JSON.stringify(payload));
  } catch (err) {
    toast("参考图太大，请换小一点的图");
    return;
  }
  location.href = "camera.html";
});

// SVG / 大图统一转成压缩后的 JPEG，避免超过存储和接口体积
function toJpegDataUrl(src, maxW = 640) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxW / img.width);
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
}

// ===== 上传自己的参考图 =====
els.refUpload.addEventListener("change", (e) => {
  Array.from(e.target.files || []).forEach((file) => {
    const reader = new FileReader();
    reader.onload = () => {
      state.refs.unshift({ id: `user-${Date.now()}-${Math.random()}`, title: "我的参考图", src: reader.result });
      renderWaterfall();
    };
    reader.readAsDataURL(file);
  });
  e.target.value = "";
});

// ===== 导入修图（修图页待开发，先把图存好）=====
els.retouchCard.addEventListener("click", () => els.retouchInput.click());
els.retouchInput.addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      sessionStorage.setItem("apc_retouch_src", await toJpegDataUrl(reader.result, 1280));
    } catch (err) {
      console.warn(err);
    }
    toast("修图页开发中，图片已暂存 🪄");
  };
  reader.readAsDataURL(file);
  e.target.value = "";
});

// ===== 草稿箱 =====
function renderDrafts() {
  let drafts = [];
  try {
    drafts = JSON.parse(localStorage.getItem("apc_drafts") || "[]");
  } catch (err) {
    drafts = [];
  }
  els.draftCount.textContent = `${drafts.length} 个`;
  if (drafts.length === 0) return;
  els.draftRow.innerHTML = drafts
    .slice(0, 8)
    .map(
      (d) =>
        `<div class="draft-item"><img src="${d.thumb}" alt="草稿" /><div>${d.title || "未命名"}</div></div>`
    )
    .join("");
}

els.tabMine.addEventListener("click", () => toast("「我的」页开发中"));

renderWaterfall();
renderDrafts();
