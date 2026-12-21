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

/* ---------- 灵感库 ---------- */
function makePlaceholder(item) {
  const w = 300;
  const h = item.h;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${item.c1}"/><stop offset="1" stop-color="${item.c2}"/></linearGradient>` +
    `<filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="22"/></filter>` +
    `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".42"/><stop offset="1" stop-color="#fff" stop-opacity=".06"/></linearGradient></defs>` +
    `<rect width="100%" height="100%" fill="url(#g)"/>` +
    `<g filter="url(#b)"><circle cx="${w * 0.18}" cy="${h * 0.22}" r="${w * 0.2}" fill="${item.c3}" opacity=".7"/>` +
    `<circle cx="${w * 0.85}" cy="${h * 0.78}" r="${w * 0.22}" fill="${item.c3}" opacity=".45"/></g>` +
    `<circle cx="${w * 0.6}" cy="${h * 0.38}" r="${h * 0.105}" fill="url(#s)"/>` +
    `<path d="M${w * 0.6 - w * 0.14} ${h} V${h * 0.62} Q${w * 0.6 - w * 0.14} ${h * 0.5} ${w * 0.6} ${h * 0.5} Q${w * 0.6 + w * 0.14} ${h * 0.5} ${w * 0.6 + w * 0.14} ${h * 0.62} V${h}Z" fill="url(#s)"/>` +
    `</svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

// 之后换真实样张：放进 mobile/assets/refs/ 并把 src 指向路径即可
const BUILTIN_REFS = [
  { title: "咖啡馆 · 侧窗光", tag: "自然光", h: 224, c1: "#2b2118", c2: "#a8744a", c3: "#f2c27c" },
  { title: "街拍 · 低机位显腿长", tag: "街拍", h: 286, c1: "#10202c", c2: "#3b6f86", c3: "#7fc4d9" },
  { title: "落日逆光 · 剪影", tag: "自然光", h: 244, c1: "#2a1620", c2: "#c4573f", c3: "#ffb36b" },
  { title: "极简白墙 · 三分构图", tag: "人像", h: 204, c1: "#2a2d36", c2: "#9aa3b8", c3: "#e7ecf8" },
  { title: "夜景霓虹 · 半身", tag: "夜景", h: 274, c1: "#120a24", c2: "#5a2a8a", c3: "#ff5fa8" },
  { title: "草地 · 自然光全身", tag: "自然光", h: 234, c1: "#10200f", c2: "#4c7a3c", c3: "#c7e58a" },
  { title: "雨夜街角 · 倒影", tag: "夜景", h: 252, c1: "#0b1220", c2: "#2b4a7a", c3: "#6fa8ff" },
  { title: "窗边侧脸 · 柔光", tag: "人像", h: 218, c1: "#241c1a", c2: "#8a6a58", c3: "#ffd9b8" },
];
const TAGS = ["全部", "人像", "街拍", "夜景", "自然光"];

const state = {
  refs: BUILTIN_REFS.map((r, i) => ({ id: `builtin-${i}`, title: r.title, tag: r.tag, h: r.h, src: makePlaceholder(r) })),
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
  const list = state.refs.filter((r) => state.filter === "全部" || r.tag === state.filter);
  els.waterfall.innerHTML = "";
  // 双列瀑布流：每张放进当前更矮的一列，阅读顺序保持左右交替
  const cols = [document.createElement("div"), document.createElement("div")];
  cols.forEach((c) => { c.className = "col"; els.waterfall.appendChild(c); });
  const heights = [0, 0];
  list.forEach((ref, i) => {
    const item = document.createElement("div");
    item.className = "ref-item";
    item.dataset.id = ref.id;
    item.style.setProperty("--i", String(i % 6));
    item.innerHTML =
      `<img src="${ref.src}" alt="${ref.title}" loading="lazy" />` +
      `<div class="ref-badge"></div><div class="ref-caption">${ref.title}</div>`;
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
  els.waterfall.querySelectorAll(".ref-item").forEach((el) => io.observe(el));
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
    payload.push({ dataUrl: await toJpegDataUrl(ref.src), tags: picked.length === 1 ? [] : ["构图"] });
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
      state.refs.unshift({ id: `user-${Date.now()}-${Math.random()}`, title: "我的参考图", tag: "人像", h: 250, src: reader.result });
      state.filter = "全部";
      renderChips();
      renderWaterfall();
      toast("已加入灵感库");
    };
    reader.readAsDataURL(file);
  });
  e.target.value = "";
});

/* ---------- 导入修图（修图页待开发，先暂存） ---------- */
$("retouchCard").addEventListener("click", () => $("retouchInput").click());
$("retouchInput").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      sessionStorage.setItem("apc_retouch_src", await toJpegDataUrl(reader.result, 1280));
    } catch (err) {
      console.warn(err);
    }
    toast("修图页开发中，图片已暂存");
  };
  reader.readAsDataURL(file);
  e.target.value = "";
});

/* ---------- 草稿箱 ---------- */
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
(function renderDrafts() {
  let drafts = [];
  try { drafts = JSON.parse(localStorage.getItem("apc_drafts") || "[]"); } catch (err) { drafts = []; }
  countUp($("draftCount"), drafts.length);
  if (drafts.length === 0) return;
  $("draftHint").textContent = "继续上次未完成的作品";
  $("draftStack").innerHTML = drafts.slice(0, 3).map((d) => `<img src="${d.thumb}" alt="" />`).join("");
})();

$("tabMine").addEventListener("click", () => { buzz(6); toast("「我的」页开发中"); });

renderChips();
renderWaterfall();
