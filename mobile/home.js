// ===== 存储约定（首页 <-> 相机页 共用）=====
// sessionStorage "apc_refs"        : [{ dataUrl, tags }]  首页选中的参考图，相机页读取后清除
// sessionStorage "apc_retouch_src" : 导入修图暂存的图片
// localStorage   "apc_drafts"      : [{ id, thumb, title, ts }]  草稿箱

const MAX_REFS = 3;
const $ = (id) => document.getElementById(id);
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const buzz = (ms = 8) => navigator.vibrate && navigator.vibrate(ms);

/* ---------- 工具 ---------- */
let toastTimer = null;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2000);
}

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

/* ---------- 问候语 / 桌宠打字机 ---------- */
(function greeting() {
  const h = new Date().getHours();
  const map = h < 5 ? "NIGHT OWL" : h < 11 ? "GOOD MORNING" : h < 14 ? "GOOD NOON" : h < 18 ? "GOOD AFTERNOON" : "GOOD EVENING";
  $("eyebrow").textContent = map;
})();

const PETS = ["🐱", "🐶", "🐰", "🦊"];
const LINES = [
  "我给你当摄影副驾，开口就能问。",
  "选张喜欢的参考图，我帮你一键复刻。",
  "站在窗边，光线会温柔很多。",
  "放心拍，我会提醒你往哪走半步。",
  "拍完交给我，调色的每一步都看得见。",
];
let petIdx = 0;
let lineIdx = 0;
let typing = null;

function typeLine(text) {
  const el = $("petLine");
  const pet = $("pet");
  clearInterval(typing);
  el.textContent = "";
  if (reduceMotion) { el.textContent = text; return; }
  pet.classList.add("talk");
  let i = 0;
  typing = setInterval(() => {
    el.textContent = text.slice(0, ++i);
    if (i >= text.length) {
      clearInterval(typing);
      setTimeout(() => pet.classList.remove("talk"), 350);
    }
  }, 55);
}

setTimeout(() => typeLine(LINES[0]), 900);
setInterval(() => {
  lineIdx = (lineIdx + 1) % LINES.length;
  typeLine(LINES[lineIdx]);
}, 7000);

$("pet").addEventListener("click", () => {
  buzz(10);
  petIdx = (petIdx + 1) % PETS.length;
  $("petFace").textContent = PETS[petIdx];
  const pet = $("pet");
  pet.classList.remove("pop");
  void pet.offsetWidth;
  pet.classList.add("pop");
  lineIdx = (lineIdx + 1) % LINES.length;
  typeLine(LINES[lineIdx]);
});

/* ---------- 取景框：自动演示「看画面 -> 说建议 -> 锁定 -> 快门」 ---------- */
(function finderDemo() {
  const finder = $("finder");
  const stage = $("stage");
  const tip = $("tipText");
  const flash = $("flash");
  const steps = [
    { text: "主体左移半步", sx: "44px", sy: "0px" },
    { text: "手机压低一点", sx: "0px", sy: "-14px" },
    { text: "角度很棒，按快门", sx: "0px", sy: "0px" },
  ];
  let i = 0;
  function apply(n) {
    const s = steps[n];
    tip.classList.add("out");
    setTimeout(() => {
      tip.textContent = s.text;
      tip.classList.remove("out");
    }, 260);
    stage.style.setProperty("--sx", s.sx);
    stage.style.setProperty("--sy", s.sy);
    finder.dataset.state = String(n);
    if (n === 2) {
      setTimeout(() => {
        flash.classList.remove("fire");
        void flash.offsetWidth;
        flash.classList.add("fire");
      }, 950);
    }
  }
  apply(0);
  setInterval(() => {
    i = (i + 1) % steps.length;
    apply(i);
  }, 2800);
})();

/* ---------- 跟手高光 + 轻微 3D 倾斜 ---------- */
function bindSpotlight(el, tilt) {
  const move = (e) => {
    const p = e.touches ? e.touches[0] : e;
    const r = el.getBoundingClientRect();
    const x = (p.clientX - r.left) / r.width;
    const y = (p.clientY - r.top) / r.height;
    el.style.setProperty("--mx", x * 100 + "%");
    el.style.setProperty("--my", y * 100 + "%");
    el.style.setProperty("--glow", "1");
    if (tilt && !reduceMotion) {
      el.classList.add("tilting");
      el.style.setProperty("--ry", (x - 0.5) * 7 + "deg");
      el.style.setProperty("--rx", (0.5 - y) * 6 + "deg");
    }
  };
  const leave = () => {
    el.style.removeProperty("--glow");
    if (tilt) {
      el.classList.remove("tilting");
      el.style.setProperty("--rx", "0deg");
      el.style.setProperty("--ry", "0deg");
    }
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerdown", move);
  el.addEventListener("pointerleave", leave);
  el.addEventListener("pointerup", leave);
  el.addEventListener("pointercancel", leave);
}
bindSpotlight($("finder"), true);
document.querySelectorAll(".tile").forEach((t) => bindSpotlight(t, false));

/* ---------- 光圈转场进入相机 ---------- */
function irisTo(url, x, y, fallbackEl) {
  const iris = $("iris");
  const app = $("app").getBoundingClientRect();
  // 点击坐标缺失（键盘触发）、为 0，或落在触发元素之外（某些 WebView 缩放导致坐标失真）时，改用元素中心
  const box = (fallbackEl || $("shutter")).getBoundingClientRect();
  const inside = x >= box.left - 2 && x <= box.right + 2 && y >= box.top - 2 && y <= box.bottom + 2;
  if ((!x && !y) || !inside) {
    x = box.left + box.width / 2;
    y = box.top + box.height / 2;
  }
  const ox = x - app.left;
  const oy = y - app.top;
  buzz(14);
  if (reduceMotion) { location.href = url; return; }
  // 用一个圆形元素做 transform 缩放（比 clip-path 动画在各种缩放/DPR 下更稳），圆心 = 点击点
  const R = Math.hypot(Math.max(ox, app.width - ox), Math.max(oy, app.height - oy)) + 4;
  const dot = document.createElement("i");
  dot.className = "iris-dot";
  dot.style.cssText = `left:${ox}px;top:${oy}px;width:${2 * R}px;height:${2 * R}px;margin:${-R}px 0 0 ${-R}px;`;
  iris.appendChild(dot);
  dot.animate(
    [{ transform: "scale(0.001)" }, { transform: "scale(1)" }],
    { duration: 620, easing: "cubic-bezier(0.7, 0, 0.3, 1)", fill: "forwards" }
  );
  setTimeout(() => (location.href = url), 580);
}
["finder", "shutter"].forEach((id) => {
  $(id).addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    irisTo("camera.html", e.clientX, e.clientY, e.currentTarget);
  });
});
// 从相机返回（bfcache）时复位转场层
window.addEventListener("pageshow", () => { $("iris").innerHTML = ""; });

/* ---------- 杂志灵感库（人像 · 建筑 · 美食 + 经典几何构图） ---------- */
const BUILTIN_REFS = [
  {
    issue: "NO.01",
    en: "BAZAAR PORTRAIT",
    title: "新中式茶室 · 窗格光影",
    tag: "人像",
    comp: "三分构图",
    presetTags: ["光影", "构图"],
    h: 236,
    src: "assets/refs/ref-window.jpg",
  },
  {
    issue: "NO.02",
    en: "WALLPAPER ARCH",
    title: "几何美术馆 · 光影阶梯",
    tag: "建筑",
    comp: "对角线构图",
    presetTags: ["构图", "光影"],
    h: 268,
    src: "assets/refs/ref-arch-diag.jpg",
  },
  {
    issue: "NO.03",
    en: "KINFOLK TABLE",
    title: "无花果茶席 · 静物光影",
    tag: "美食",
    comp: "三角形构图",
    presetTags: ["构图", "光影"],
    h: 248,
    src: "assets/refs/ref-food-tri.jpg",
  },
  {
    issue: "NO.04",
    en: "VOGUE STREET",
    title: "都市摩登 · 低机位仰拍",
    tag: "人像",
    comp: "对角线构图",
    presetTags: ["景别", "姿势"],
    h: 274,
    src: "assets/refs/ref-street.jpg",
  },
  {
    issue: "NO.05",
    en: "ORIENTAL ARCH",
    title: "新中式飞檐 · 水院倒影",
    tag: "建筑",
    comp: "三角形构图",
    presetTags: ["构图", "景别"],
    h: 256,
    src: "assets/refs/ref-arch-sym.jpg",
  },
  {
    issue: "NO.06",
    en: "TEA FLATLAY",
    title: "青瓷茶点 · 俯拍光影",
    tag: "美食",
    comp: "对角线构图",
    presetTags: ["构图", "景别"],
    h: 238,
    src: "assets/refs/ref-food-diag.jpg",
  },
  {
    issue: "NO.07",
    en: "GOLDEN HOUR",
    title: "滨江暮色 · 落日侧逆光",
    tag: "人像",
    comp: "三分构图",
    presetTags: ["光影", "姿势"],
    h: 252,
    src: "assets/refs/ref-sunset.jpg",
  },
  {
    issue: "NO.08",
    en: "T MINIMAL",
    title: "留白极简 · 建筑人像",
    tag: "人像",
    comp: "极简留白",
    presetTags: ["构图", "景别"],
    h: 222,
    src: "assets/refs/ref-minimal.jpg",
  },
  {
    issue: "NO.09",
    en: "NEO NOIR",
    title: "夜色港风 · 冷暖霓虹",
    tag: "人像",
    comp: "冷暖对比",
    presetTags: ["光影", "景别"],
    h: 266,
    src: "assets/refs/ref-night.jpg",
  },
  {
    issue: "NO.10",
    en: "SUZHOU FILM",
    title: "新中式庭院 · 竹影月门",
    tag: "人像",
    comp: "框式构图",
    presetTags: ["构图", "姿势"],
    h: 240,
    src: "assets/refs/ref-courtyard.jpg",
  },
];
const TAGS = ["全部", "人像", "建筑", "美食", "对角线构图", "三角形构图"];

const state = {
  refs: BUILTIN_REFS.map((r, i) => ({
    id: `builtin-${i}`,
    issue: r.issue,
    en: r.en,
    title: r.title,
    tag: r.tag,
    comp: r.comp,
    presetTags: r.presetTags,
    h: r.h,
    src: r.src,
  })),
  selected: [],
  filter: "全部",
};

const els = {
  waterfall: $("waterfall"),
  chips: $("chips"),
  bar: $("selectBar"),
};

function renderChips() {
  els.chips.innerHTML = TAGS.map(
    (t) => `<button class="chip ${t === state.filter ? "active" : ""}" data-tag="${t}">${t}</button>`
  ).join("");
}
els.chips.addEventListener("click", (e) => {
  const c = e.target.closest(".chip");
  if (!c) return;
  buzz(6);
  state.filter = c.dataset.tag;
  renderChips();
  renderWaterfall();
});

let io = null;
function renderWaterfall() {
  if (io) io.disconnect();
  const list = state.refs.filter(
    (r) => state.filter === "全部" || r.tag === state.filter || r.comp === state.filter
  );
  els.waterfall.innerHTML = "";
  // 双列瀑布流：每张放进当前更矮的一列，阅读顺序保持左右交替
  const cols = [document.createElement("div"), document.createElement("div")];
  cols.forEach((c) => { c.className = "col"; els.waterfall.appendChild(c); });
  const heights = [0, 0];
  list.forEach((ref, i) => {
    const item = document.createElement("div");
    // 前 4 张直接可见（避免公网隧道或手机 WebView 懒加载卡在透明态导致看不到图！）
    item.className = i < 4 ? "ref-item in" : "ref-item";
    item.dataset.id = ref.id;
    item.style.setProperty("--i", i < 4 ? "0" : String(i % 4));
    item.style.setProperty("--h", `${ref.h || 240}px`);
    const compTag = ref.comp ? `<i class="comp">${ref.comp}</i>` : "";
    const miniTags = (ref.presetTags || ["构图"]).map((t) => `<i>${t}</i>`).join("");
    item.innerHTML =
      `<img src="${ref.src}" alt="${ref.title}" decoding="async" />` +
      `<div class="ref-issue">${ref.issue || "CUSTOM"} · ${ref.tag || "参考"}</div>` +
      `<div class="ref-badge"></div>` +
      `<div class="ref-caption">` +
      `<span class="ref-en">${ref.en || "MY REFERENCE"}</span>` +
      `<span class="ref-zh">${ref.title}</span>` +
      `<div class="ref-mini-tags">${compTag}${miniTags}</div>` +
      `</div>`;
    const k = heights[0] <= heights[1] ? 0 : 1;
    heights[k] += (ref.h || 240) + 12;
    cols[k].appendChild(item);
  });
  // 滚动进入视口时依次浮现
  io = new IntersectionObserver(
    (entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        const el = en.target;
        el.classList.add("in");
        io.unobserve(el);
        setTimeout(() => el.style.setProperty("--i", "0"), 900); // 入场完成后去掉延迟，交互更跟手
      });
    },
    { root: $("scroll"), threshold: 0.08, rootMargin: "0px 0px 120px 0px" }
  );
  els.waterfall.querySelectorAll(".ref-item:not(.in)").forEach((el) => io.observe(el));
  // 兜底：若某些手机内置浏览器不触发容器级 IntersectionObserver，1.2s 后确保全部可见
  setTimeout(() => {
    els.waterfall.querySelectorAll(".ref-item:not(.in)").forEach((el) => {
      el.classList.add("in");
      el.style.setProperty("--i", "0");
    });
  }, 1200);
  updateSelectionUI();
}

function updateSelectionUI() {
  const n = state.selected.length;
  els.waterfall.classList.toggle("has-sel", n > 0);
  els.waterfall.querySelectorAll(".ref-item").forEach((el) => {
    const idx = state.selected.indexOf(el.dataset.id);
    el.classList.toggle("selected", idx >= 0);
    el.querySelector(".ref-badge").textContent = idx >= 0 ? idx + 1 : "";
  });

  els.bar.classList.toggle("show", n > 0);
  if (n === 0) return;
  $("selectThumbs").innerHTML = state.selected
    .map((id) => state.refs.find((r) => r.id === id))
    .filter(Boolean)
    .map((r) => `<img src="${r.src}" alt="" />`)
    .join("");
  $("selectTitle").textContent = `已选 ${n} 张`;
  $("selectSub").textContent = n === 1 ? "可一键复刻" : "按标签拆解要素";
  $("selectGoText").textContent = n === 1 ? "一键复刻开拍" : "去拍摄";
}

els.waterfall.addEventListener("click", (e) => {
  const item = e.target.closest(".ref-item");
  if (!item) return;
  const id = item.dataset.id;
  const at = state.selected.indexOf(id);
  if (at >= 0) {
    state.selected.splice(at, 1);
  } else if (state.selected.length >= MAX_REFS) {
    buzz([8, 40, 8]);
    toast(`最多选 ${MAX_REFS} 张参考图`);
    return;
  } else {
    state.selected.push(id);
  }
  buzz(8);
  updateSelectionUI();
});

$("selectClear").addEventListener("click", () => {
  state.selected = [];
  updateSelectionUI();
});

$("selectGo").addEventListener("click", async (e) => {
  const picked = state.selected.map((id) => state.refs.find((r) => r.id === id)).filter(Boolean);
  const payload = [];
  for (const ref of picked) {
    payload.push({
      dataUrl: await toJpegDataUrl(ref.src),
      tags: picked.length === 1 ? [] : (ref.presetTags && ref.presetTags.length ? [ref.presetTags[0]] : ["构图"]),
    });
  }
  try {
    sessionStorage.setItem("apc_refs", JSON.stringify(payload));
  } catch (err) {
    toast("参考图太大，请换小一点的图");
    return;
  }
  irisTo("camera.html", e.clientX, e.clientY, $("selectGo"));
});

$("refUploadInput").addEventListener("change", (e) => {
  Array.from(e.target.files || []).forEach((file) => {
    const reader = new FileReader();
    reader.onload = () => {
      state.refs.unshift({
        id: `user-${Date.now()}-${Math.random()}`,
        issue: "MY REF",
        en: "CUSTOM UPLOAD",
        title: "我的参考图",
        tag: "人像",
        presetTags: ["构图"],
        h: 250,
        src: reader.result,
      });
      state.filter = "全部";
      renderChips();
      renderWaterfall();
      toast("已加入灵感库");
    };
    reader.readAsDataURL(file);
  });
  e.target.value = "";
});

/* ---------- 导入修图（选图后直接进入多光标修图页） ---------- */
$("retouchCard").addEventListener("click", () => $("retouchInput").click());
$("retouchInput").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      sessionStorage.setItem("apc_retouch_src", await toJpegDataUrl(reader.result, 1280));
      location.href = "retouch.html";
    } catch (err) {
      toast("图片过大，请换一张试试");
    }
  };
  reader.readAsDataURL(file);
  e.target.value = "";
});

/* ---------- 草稿箱（支持点开抽屉预览、删除、下载、一键去多光标修图） ---------- */
function getDrafts() {
  try { return JSON.parse(localStorage.getItem("apc_drafts") || "[]"); } catch (_) { return []; }
}
function saveDrafts(list) {
  try { localStorage.setItem("apc_drafts", JSON.stringify(list)); } catch (_) {}
}
function formatShortTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function countUp(el, to) {
  if (reduceMotion || to === 0) { el.textContent = to; return; }
  const t0 = performance.now();
  const tick = (t) => {
    const p = Math.min(1, (t - t0) / 700);
    el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function renderDrafts(animateCount = true) {
  const drafts = getDrafts();
  if (animateCount) countUp($("draftCount"), drafts.length);
  else $("draftCount").textContent = drafts.length;

  if (drafts.length === 0) {
    $("draftHint").textContent = "拍一张就会出现在这";
    $("draftStack").innerHTML = "";
  } else {
    $("draftHint").textContent = "点击查看或继续调色";
    $("draftStack").innerHTML = drafts.slice(0, 3).map((d) => `<img src="${d.thumb}" alt="" />`).join("");
  }
}

function renderDraftSheet() {
  const drafts = getDrafts();
  const grid = $("draftGrid");
  if (drafts.length === 0) {
    grid.innerHTML =
      `<div class="draft-empty-box">草稿箱还是空的~<br/>去拍一张照片，或点右上角「🪄 样张试修」直接体验多光标自动调色！</div>`;
    return;
  }
  grid.innerHTML = drafts
    .map(
      (d) => `
      <div class="draft-card" data-id="${d.id}">
        <img src="${d.photo || d.thumb}" alt="${d.title || "草稿"}" class="draft-open" />
        <div class="draft-meta">
          <div class="draft-meta-top">
            <span>${d.title || "随手抓拍"}</span>
            <span class="draft-time">${formatShortTime(d.ts)}</span>
          </div>
          <div class="draft-btns">
            <button class="draft-btn gold" data-retouch="${d.id}">🪄 调色</button>
            <button class="draft-btn" data-dl="${d.id}">⬇ 保存</button>
            <button class="draft-btn del" data-del="${d.id}">🗑 删除</button>
          </div>
        </div>
      </div>`
    )
    .join("");
}

function openDraftSheet() {
  buzz(8);
  renderDraftSheet();
  $("draftMask").classList.add("open");
}
function closeDraftSheet() {
  $("draftMask").classList.remove("open");
}

$("draftTile").addEventListener("click", openDraftSheet);
$("tabMine").addEventListener("click", openDraftSheet);
$("draftClose").addEventListener("click", closeDraftSheet);
$("draftMask").addEventListener("click", (e) => {
  if (e.target === $("draftMask")) closeDraftSheet();
});

/* ----- 删除：二次确认 + 动画移除 + 可撤销 ----- */
let undoSnapshot = null;
let undoTimer = null;
function showUndo(text) {
  $("undoText").textContent = text;
  $("undoBar").classList.add("show");
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => $("undoBar").classList.remove("show"), 5000);
}
$("undoBtn").addEventListener("click", () => {
  if (!undoSnapshot) return;
  saveDrafts(undoSnapshot);
  undoSnapshot = null;
  $("undoBar").classList.remove("show");
  renderDrafts(false);
  renderDraftSheet();
  toast("已恢复");
});

function resetConfirmButtons() {
  document.querySelectorAll(".draft-btn.del.confirm").forEach((b) => {
    b.classList.remove("confirm");
    b.textContent = "🗑 删除";
  });
}

$("clearAllBtn").addEventListener("click", () => {
  const btn = $("clearAllBtn");
  if (getDrafts().length === 0) { toast("草稿箱已经是空的"); return; }
  if (!btn.classList.contains("confirm")) {
    btn.classList.add("confirm");
    btn.textContent = "确认清空";
    setTimeout(() => { btn.classList.remove("confirm"); btn.textContent = "清空"; }, 2600);
    return;
  }
  btn.classList.remove("confirm");
  btn.textContent = "清空";
  undoSnapshot = getDrafts();
  saveDrafts([]);
  renderDrafts(false);
  renderDraftSheet();
  showUndo("已清空草稿箱");
});

$("draftGrid").addEventListener("click", (e) => {
  const delBtn = e.target.closest("[data-del]");
  if (delBtn) {
    buzz(8);
    if (!delBtn.classList.contains("confirm")) {
      resetConfirmButtons();
      delBtn.classList.add("confirm");
      delBtn.textContent = "确认删除";
      setTimeout(() => {
        if (delBtn.isConnected) { delBtn.classList.remove("confirm"); delBtn.textContent = "🗑 删除"; }
      }, 2600);
      return;
    }
    const id = delBtn.dataset.del;
    undoSnapshot = getDrafts();
    saveDrafts(undoSnapshot.filter((d) => d.id !== id));
    const card = delBtn.closest(".draft-card");
    if (card) card.classList.add("removing");
    setTimeout(() => {
      renderDrafts(false);
      renderDraftSheet();
      showUndo("已删除 1 张");
    }, 330);
    return;
  }

  const dlBtn = e.target.closest("[data-dl]");
  if (dlBtn) {
    const item = getDrafts().find((d) => d.id === dlBtn.dataset.dl);
    if (!item) return;
    const a = document.createElement("a");
    a.href = item.photo || item.thumb;
    a.download = `photo-coach-${item.id}.jpg`;
    a.click();
    return;
  }

  const retouchBtn = e.target.closest("[data-retouch]") || e.target.closest(".draft-open");
  if (retouchBtn) {
    const card = e.target.closest(".draft-card");
    const item = card && getDrafts().find((d) => d.id === card.dataset.id);
    if (!item) return;
    try {
      sessionStorage.setItem("apc_retouch_src", item.photo || item.thumb);
      sessionStorage.setItem("apc_retouch_draft_id", item.id);
    } catch (_) {}
    location.href = "retouch.html";
  }
});

renderDrafts(true);

renderChips();
renderWaterfall();
