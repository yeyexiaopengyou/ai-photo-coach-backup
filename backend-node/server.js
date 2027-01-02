const http = require("http");
const coach = require("./coach");
const fs = require("fs");
const path = require("path");

const ROOT_DIR = path.resolve(__dirname, "..");
const MOBILE_DIR = path.join(ROOT_DIR, "mobile");
const PROMPTS_DIR = path.join(ROOT_DIR, "prompts");
const DATA_DIR = path.join(ROOT_DIR, "data");
const TASTE_PHOTOS_DIR = path.join(DATA_DIR, "photos");
const ENV_PATH = path.join(__dirname, ".env");

// ===== 1. 轻量读取 .env（零第三方依赖）=====
function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
    if (!(key in process.env)) process.env[key] = val;
  }
}
loadEnv(ENV_PATH);

const PORT = Number(process.env.PORT || 5173);
const ARK_API_URL = process.env.ARK_API_URL || "https://ark.cn-beijing.volces.com/api/v3/responses";
const ARK_API_KEY = process.env.ARK_API_KEY || "";
const VISION_MODEL = process.env.VISION_MODEL || process.env.ARK_MODEL || "doubao-seed-2-1-lite-260915";
const DEEP_MODEL = process.env.DEEP_MODEL || "doubao-seed-2-1-pro-260915";
const ARK_FAST_MODEL = process.env.ARK_FAST_MODEL || "doubao-seed-2-0-mini-260428";
const SPEECH_API_KEY = process.env.SPEECH_API_KEY || "";
const SPEECH_SPEAKER_V3 = process.env.SPEECH_SPEAKER_V3 || "zh_female_vv_uranus_bigtts";
const SPEECH_SPEAKER_V2 = process.env.SPEECH_SPEAKER_V2 || "zh_female_vv_uranus_bigtts";
const DEFAULT_MOCK_MODE = (process.env.DEFAULT_MOCK_MODE || "false").toLowerCase() === "true";

// ===== 2. 读取提示词模板（自动注入个人审美画像） =====
function loadPrompts() {
  const sysPath = path.join(PROMPTS_DIR, "coach_system.md");
  const tplPath = path.join(PROMPTS_DIR, "templates.json");
  const profilePath = path.join(DATA_DIR, "taste_profile.md");
  let systemPrompt = fs.existsSync(sysPath) ? fs.readFileSync(sysPath, "utf8") : "";
  if (fs.existsSync(profilePath)) {
    const profile = fs.readFileSync(profilePath, "utf8").trim();
    if (profile) {
      systemPrompt += `\n\n## 用户个人审美画像（自由拍摄时优先迎合此偏好）\n${profile}\n`;
    }
  }
  const templates = fs.existsSync(tplPath) ? JSON.parse(fs.readFileSync(tplPath, "utf8")) : {};
  return { systemPrompt, templates };
}

function normalizeDataUrl(b64) {
  if (!b64) return "";
  if (b64.startsWith("data:image/") || b64.startsWith("http://") || b64.startsWith("https://")) {
    return b64;
  }
  return `data:image/jpeg;base64,${b64}`;
}

// 把前端传来的最近几轮对话拼成文本。内容来自客户端，只当作对话记录。
function formatHistory(history) {
  if (!Array.isArray(history) || history.length === 0) return "";
  const lines = history
    .slice(-8)
    .filter((h) => h && typeof h.text === "string" && h.text.trim())
    .map((h) => `${h.role === "assistant" ? "你" : "用户"}：${h.text.trim().slice(0, 200)}`);
  return lines.length ? `【前面的对话记录】\n${lines.join("\n")}\n【本次】\n` : "";
}

function buildUserText(reqBody, templates) {
  const mode = reqBody.mode || "proactive";
  const question = (reqBody.question || "").trim();
  const refMode = reqBody.ref_mode || "none";
  const refs = Array.isArray(reqBody.references) ? reqBody.references : [];

  if (mode === "qa" && question) {
    const tpl =
      templates.qa_instruction_template ||
      "用户正在拍照并和你通话：「{question}」。请结合当前画面和前面的对话，先回应用户的想法，再给一个具体动作，总共 2 到 3 句，口语化。";
    return formatHistory(reqBody.history) + tpl.replace("{question}", question);
  }

  if (refMode === "full_clone" && refs.length >= 1) {
    return (
      templates.single_ref_clone_instruction ||
      "用户开启了「单图一键复刻」模式。请对比参考图与当前实时画面，找出最需要调整的 1 点，用 15 字以内口语指令告诉用户怎么动。"
    );
  }

  if (refMode === "multi_tag" && refs.length >= 1) {
    const rules = refs
      .map((ref, idx) => {
        const tags = Array.isArray(ref.tags) && ref.tags.length > 0 ? ref.tags.join("、") : "综合参考";
        return `参考图${idx + 1}对齐【${tags}】`;
      })
      .join("；");
    const tpl =
      templates.multi_ref_fusion_template ||
      "用户开启了「多图要素融合」模式，参考图对齐规则如下：{rules}。请对比实时画面与目标要素，指出当前最优先调整的 1 个动作（15 字以内，口语化）。";
    return tpl.replace("{rules}", rules);
  }

  return (
    templates.proactive_instruction ||
    "请观察当前手机取景画面，给出 1 条 15 字以内的口语化拍照调整指令。如果已经不错，请直接说“角度很好，可以按快门！”。"
  );
}

function mockReply(reqBody, templates) {
  const mode = reqBody.mode || "proactive";
  const question = (reqBody.question || "").trim();
  const refMode = reqBody.ref_mode || "none";
  const refs = Array.isArray(reqBody.references) ? reqBody.references : [];

  if (mode === "qa" && question) {
    if (question.includes("腿")) return "手机再压低一点，脚贴近底边更显腿长！";
    if (question.includes("光") || question.includes("暗")) return "稍微往亮处转半步，脸部光线会更柔和。";
    return "整体不错，稍微往左移半步构图更稳。";
  }
  if (refMode === "full_clone" && refs.length > 0) {
    return "照参考图，手机压低半掌、人往右站半步";
  }
  if (refMode === "multi_tag" && refs.length > 0) {
    const tags = [...new Set(refs.flatMap((r) => r.tags || []))];
    const hint = tags.length > 0 ? tags.join("和") : "参考要素";
    return `按${hint}对齐，镜头稍微往左抬一点`;
  }
  const replies = templates.mock_proactive_replies || ["角度很好，可以按快门！"];
  return replies[Math.floor(Math.random() * replies.length)];
}

// ===== 3. 解析火山方舟 Responses API 返回文本 =====
function extractResponseText(data) {
  if (!data) return "";
  if (typeof data.output_text === "string" && data.output_text.trim()) {
    return data.output_text.trim();
  }
  if (Array.isArray(data.output)) {
    const chunks = [];
    for (const item of data.output) {
      if (item && Array.isArray(item.content)) {
        for (const block of item.content) {
          if (block && (block.type === "output_text" || block.type === "text") && typeof block.text === "string") {
            chunks.push(block.text);
          }
        }
      }
    }
    if (chunks.length > 0) return chunks.join("").trim();
  }
  if (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) {
    return String(data.choices[0].message.content).trim();
  }
  return "";
}

// 根据口语指导文本自动推导屏幕空间叠加提示 & 桌宠表情（零额外 token 开销，稳定不出错）
function inferVisualCues(instruction, mode) {
  const t = String(instruction || "");
  if (/左/.test(t)) {
    return { overlay: "arrow_left", overlay_label: "向左微调", pet_mood: "guide" };
  }
  if (/右/.test(t)) {
    return { overlay: "arrow_right", overlay_label: "向右微调", pet_mood: "guide" };
  }
  if (/压低|低一点|往下|蹲/.test(t)) {
    return { overlay: "arrow_down", overlay_label: "压低机位", pet_mood: "guide" };
  }
  if (/抬高|高一点|往上|仰/.test(t)) {
    return { overlay: "arrow_up", overlay_label: "抬高机位", pet_mood: "guide" };
  }
  if (/靠近|推近|往前|走近/.test(t)) {
    return { overlay: "zoom_in", overlay_label: "镜头推近半步", pet_mood: "encourage" };
  }
  if (/后退|拉远|往后|退半步/.test(t)) {
    return { overlay: "zoom_out", overlay_label: "稍微后退留白", pet_mood: "encourage" };
  }
  if (/光|亮|暗|暖|逆光|窗/.test(t)) {
    return { overlay: "light_hint", overlay_label: "寻光微调", pet_mood: "encourage" };
  }
  return {
    overlay: mode === "qa" ? "none" : "level_line",
    overlay_label: mode === "qa" ? "" : "保持水平稳定",
    pet_mood: mode === "qa" ? "encourage" : "guide",
  };
}

// ===== 4. 调用火山方舟豆包视觉模型（Responses 格式：input_image / input_text）=====
async function callDoubaoResponses(reqBody) {
  const { systemPrompt, templates } = loadPrompts();
  const useMock =
    Boolean(reqBody.mock_mode) ||
    DEFAULT_MOCK_MODE ||
    !ARK_API_KEY ||
    ARK_API_KEY === "your_ark_api_key_here";

  if (useMock) {
    const shot = coach.shotFor(reqBody);
    const text = shot && reqBody.mode !== "qa" ? shot.shot[1] : mockReply(reqBody, templates);
    return {
      instruction: text,
      ...coach.decision(text, true),
      used_mock: true,
      model: "mock-coach",
    };
  }

  const chosenModel = reqBody.model_override
    ? String(reqBody.model_override)
    : reqBody.deep_mode
      ? DEEP_MODEL
      : reqBody.fast_mode
        ? ARK_FAST_MODEL
        : VISION_MODEL;
  const userContent = [];
  const refs = Array.isArray(reqBody.references) ? reqBody.references : [];

  refs.forEach((ref, idx) => {
    const tagsLabel = Array.isArray(ref.tags) && ref.tags.length > 0 ? ref.tags.join("、") : "全面复刻";
    userContent.push({
      type: "input_text",
      text: `【参考图 ${idx + 1}（目标：${tagsLabel}）】`,
    });
    userContent.push({
      type: "input_image",
      image_url: normalizeDataUrl(ref.image_base64),
    });
  });

  userContent.push({
    type: "input_text",
    text: "【当前手机实时取景画面】",
  });
  userContent.push({
    type: "input_image",
    image_url: normalizeDataUrl(reqBody.frame_base64),
  });

  userContent.push({
    type: "input_text",
    text: buildUserText(reqBody, templates) + coach.context(reqBody) + (reqBody.mode === 'qa' ? '' :
      `\n上次指导：${JSON.stringify([reqBody.previous_stage, reqBody.prev_instruction])}`),
  });

  const payload = {
    model: chosenModel,
    reasoning: { effort: "minimal" },
    max_output_tokens: reqBody.mode === "qa" ? 260 : 220,
    store: false,
    input: [
      {
        role: "system",
        content: [{ type: "input_text", text: systemPrompt + (reqBody.mode === 'qa' ? '' : coach.schema) }],
      },
      {
        role: "user",
        content: userContent,
      },
    ],
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const resp = await fetch(ARK_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ARK_API_KEY}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const rawText = await resp.text();
    if (!resp.ok) {
      throw new Error(`Ark API HTTP ${resp.status}: ${rawText.slice(0, 300)}`);
    }

    const data = JSON.parse(rawText);
    const instruction = extractResponseText(data);
    if (!instruction) {
      throw new Error(`Ark API returned empty text: ${rawText.slice(0, 300)}`);
    }

    const advice = coach.decision(instruction, reqBody.mode === 'qa', reqBody.guide_part);
    const cues = advice.target === 'photographer' && !advice.ready_to_shoot && ['composition', 'light'].includes(advice.stage)
      ? inferVisualCues(advice.instruction, reqBody.mode) : {};
    return {
      ...advice,
      ...cues,
      used_mock: false,
      model: chosenModel,
    };
  } finally {
    clearTimeout(timer);
  }
}

const DEFAULT_RETOUCH_PLAN = [
  { key: "exposure", label: "曝光 +0.3", value: 0.3, reason: "提亮面部与暗部细节" },
  { key: "warmth", label: "色温偏暖 +12", value: 12, reason: "营造柔和杂志胶片氛围" },
  { key: "contrast", label: "对比度 +10", value: 10, reason: "增强画面通透与立体感" },
  { key: "saturation", label: "饱和度 +6", value: 6, reason: "让肤色与层次更自然" },
];

async function callDoubaoRetouchPlan(reqBody) {
  const useMock =
    Boolean(reqBody.mock_mode) ||
    DEFAULT_MOCK_MODE ||
    !ARK_API_KEY ||
    ARK_API_KEY === "your_ark_api_key_here";

  if (useMock) {
    return { plan: DEFAULT_RETOUCH_PLAN, used_mock: true, model: "mock-retouch" };
  }

  const chosenModel = reqBody.model_override ? String(reqBody.model_override) : DEEP_MODEL;
  const sysText =
    "你是资深时尚杂志后期调色师。请根据照片光线、肤色与氛围，只输出合法 JSON 数组（不要 Markdown 代码块，不要任何多余解释），包含 3~4 项非破坏性基础参数调整。" +
    "允许的 key：exposure(-1.0~1.0)、warmth(-40~40)、contrast(-30~30)、saturation(-30~30)。" +
    '格式示例：[{"key":"exposure","label":"曝光 +0.3","value":0.3,"reason":"提亮面部暗部"}]，reason 不超过 12 字。';

  const payload = {
    model: chosenModel,
    reasoning: { effort: "minimal" },
    max_output_tokens: 260,
    store: false,
    input: [
      { role: "system", content: [{ type: "input_text", text: sysText }] },
      {
        role: "user",
        content: [
          { type: "input_image", image_url: normalizeDataUrl(reqBody.image_base64) },
          {
            type: "input_text",
            text: reqBody.style_hint
              ? `请按「${reqBody.style_hint}」风格给出可追溯参数调整 JSON 数组。`
              : "请为这张照片给出 3~4 项高级杂志感基础参数调整 JSON 数组。",
          },
        ],
      },
    ],
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const resp = await fetch(ARK_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ARK_API_KEY}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const rawText = await resp.text();
    if (!resp.ok) throw new Error(`Ark Retouch HTTP ${resp.status}: ${rawText.slice(0, 300)}`);
    const data = JSON.parse(rawText);
    const outText = extractResponseText(data).replace(/^```json\s*|\s*```$/g, "").trim();
    const match = outText.match(/\[[\s\S]*\]/);
    const plan = match ? JSON.parse(match[0]) : DEFAULT_RETOUCH_PLAN;
    return { plan, used_mock: false, model: chosenModel };
  } finally {
    clearTimeout(timer);
  }
}

// ===== 4.5 豆包语音大模型 TTS V3（自动尝试 3.0 -> 2.0 -> 1.0 资源集群）=====
async function synthesizeDoubaoTTS(text) {
  if (!SPEECH_API_KEY || SPEECH_API_KEY === "your_doubao_speech_api_key_here") {
    throw new Error("SPEECH_API_KEY not configured");
  }
  const cleanText = String(text || "").trim().slice(0, 120);
  if (!cleanText) throw new Error("Empty text");

  const candidates = [
    { resourceId: "seed-tts-3.0", speaker: SPEECH_SPEAKER_V3 },
    { resourceId: "seed-tts-2.0", speaker: SPEECH_SPEAKER_V2 },
    { resourceId: "volc.service_type.10029", speaker: "zh_female_cancan_mars_bigtts" },
  ];

  let lastErr = "TTS resource not activated";
  for (const cand of candidates) {
    const resp = await fetch("https://openspeech.bytedance.com/api/v3/tts/unidirectional", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": SPEECH_API_KEY,
        "X-Api-Resource-Id": cand.resourceId,
      },
      body: JSON.stringify({
        user: { uid: "ai-photo-coach" },
        req_params: {
          text: cleanText,
          speaker: cand.speaker,
          audio_params: { format: "mp3", sample_rate: 24000, speech_rate: 5 },
        },
      }),
    });

    if (!resp.ok) {
      lastErr = `${cand.resourceId} HTTP ${resp.status}`;
      continue;
    }

    const raw = await resp.text();
    const audioBuffers = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const obj = JSON.parse(trimmed);
        const b64 = obj.data || obj.audio;
        if (b64) audioBuffers.push(Buffer.from(b64, "base64"));
      } catch (_) {
        // ignore non-JSON boundary lines
      }
    }
    if (audioBuffers.length > 0) {
      return { mp3: Buffer.concat(audioBuffers), resource: cand.resourceId };
    }
    lastErr = `${cand.resourceId} returned empty audio`;
  }

  throw new Error(lastErr);
}

const VALID_SCENES = ["人像", "建筑空间", "美食静物"];
const VALID_COMPS = ["三分构图", "对角线构图", "三角形构图", "对称/引导线", "框式/留白"];
const VALID_TAGS = ["构图", "光影", "姿势", "景别"];

async function callDoubaoClassifyRef(reqBody) {
  const fallback = {
    scene: "人像",
    comp: "三分构图",
    lighting: "自然柔光",
    title: "灵感参考 · 自然光影",
    en: "AI CURATED REF",
    presetTags: ["构图", "光影"],
    used_mock: true,
    model: "mock-classifier",
  };

  if (
    Boolean(reqBody.mock_mode) ||
    DEFAULT_MOCK_MODE ||
    !ARK_API_KEY ||
    ARK_API_KEY === "your_ark_api_key_here"
  ) {
    return fallback;
  }

  const sysPrompt =
    "你是专业摄影杂志图片编辑。请对用户上传的参考照片做严谨的摄影学分类与构图拆解，只输出合法 JSON 对象（禁止 Markdown 代码块或任何多余文字）。\n" +
    "字段规范：\n" +
    '1. "scene"：必须严格从 ["人像", "建筑空间", "美食静物"] 中选 1 个最匹配的题材（含人物主体选"人像"，建筑/室内/街景空间选"建筑空间"，餐饮/咖啡/静物桌面选"美食静物"）。\n' +
    '2. "comp"：必须严格从 ["三分构图", "对角线构图", "三角形构图", "对称/引导线", "框式/留白"] 中选 1 个画面最主导的几何构图法则。\n' +
    '3. "lighting"：4~5 字概括光线特征（如"侧窗柔光"、"落日逆光"、"冷暖霓虹"、"顶光高反差"）。\n' +
    '4. "title"：高级杂志感短标题，格式如"场景意境 · 光影或构图亮点"，不超过 11 个字。\n' +
    '5. "en"：简短英文大写副标，不超过 16 字符（如"BAZAAR PORTRAIT"、"SPATIAL LINE"、"TABLE STILL"）。\n' +
    '6. "presetTags"：从 ["构图", "光影", "姿势", "景别"] 中选 2 个该图最值得复刻的要素数组。';

  const payload = {
    model: ARK_FAST_MODEL,
    reasoning: { effort: "minimal" },
    max_output_tokens: 180,
    store: false,
    input: [
      { role: "system", content: [{ type: "input_text", text: sysPrompt }] },
      {
        role: "user",
        content: [
          { type: "input_image", image_url: normalizeDataUrl(reqBody.image_base64) },
          { type: "input_text", text: "请按摄影学标准分类并输出 JSON。" },
        ],
      },
    ],
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const resp = await fetch(ARK_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ARK_API_KEY}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const rawText = await resp.text();
    if (!resp.ok) throw new Error(`Ark Classify HTTP ${resp.status}: ${rawText.slice(0, 240)}`);
    const data = JSON.parse(rawText);
    const outText = extractResponseText(data).replace(/^```json\s*|\s*```$/g, "").trim();
    const match = outText.match(/\{[\s\S]*\}/);
    if (!match) return fallback;
    const parsed = JSON.parse(match[0]);

    const scene = VALID_SCENES.includes(parsed.scene) ? parsed.scene : "人像";
    const comp = VALID_COMPS.includes(parsed.comp) ? parsed.comp : "三分构图";
    const tags = Array.isArray(parsed.presetTags)
      ? parsed.presetTags.filter((t) => VALID_TAGS.includes(t)).slice(0, 2)
      : [];

    return {
      scene,
      comp,
      lighting: String(parsed.lighting || "自然光影").slice(0, 10),
      title: String(parsed.title || `${scene} · ${comp}`).slice(0, 22),
      en: String(parsed.en || "AI EDITORIAL").toUpperCase().slice(0, 26),
      presetTags: tags.length > 0 ? tags : ["构图", "光影"],
      used_mock: false,
      model: ARK_FAST_MODEL,
    };
  } finally {
    clearTimeout(timer);
  }
}

// ===== 4.7 全网杂志灵感搜图 + 安全图片代理（支持无限翻页 & 同源免跨域）=====
function isSafePublicImageUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const h = u.hostname.toLowerCase();
    if (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "::1" ||
      h.startsWith("10.") ||
      h.startsWith("192.168.") ||
      h.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    ) {
      return false;
    }
    return true;
  } catch (_) {
    return false;
  }
}

function cleanWebTitle(raw, fallback) {
  const txt = String(raw || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!txt) return fallback;
  return txt.length > 16 ? txt.slice(0, 16) : txt;
}

async function searchWebRefs({ query, page = 1, scene = "全部", comp = "全部构图" }) {
  const parts = [];
  if (query) parts.push(query);
  if (scene && scene !== "全部") parts.push(scene);
  if (comp && comp !== "全部构图") parts.push(comp);
  if (parts.length === 0) parts.push("中国时尚杂志 氛围感 摄影");
  else parts.push("高级感 摄影");

  const finalWord = parts.join(" ");
  const rn = 8;
  const pn = Math.max(0, (Number(page) - 1) * rn);
  const apiUrl =
    "https://image.baidu.com/search/acjson?tn=resultjson_com&ipn=rj&ct=201326592&fp=result&ie=utf-8&oe=utf-8" +
    `&word=${encodeURIComponent(finalWord)}&pn=${pn}&rn=${rn}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch(apiUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Referer: "https://image.baidu.com/",
      },
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`Search HTTP ${resp.status}`);
    const data = await resp.json();
    const rawList = Array.isArray(data.data) ? data.data : [];

    const inferredScene = VALID_SCENES.includes(scene)
      ? scene
      : /美食|甜点|咖啡|菜|茶|蛋糕|餐/.test(finalWord)
        ? "美食静物"
        : /建筑|楼梯|空间|街角|展馆|庭院|风景/.test(finalWord)
          ? "建筑空间"
          : "人像";
    const inferredComp = VALID_COMPS.includes(comp) ? comp : "三分构图";

    const items = [];
    for (let i = 0; i < rawList.length; i++) {
      const row = rawList[i];
      if (!row) continue;
      const imgUrl = row.middleURL || row.thumbURL || row.hoverURL;
      if (!imgUrl || !isSafePublicImageUrl(imgUrl)) continue;
      const w = Number(row.width) || 500;
      const h = Number(row.height) || 660;
      const cardH = Math.max(210, Math.min(280, Math.round(210 * (h / Math.max(w, 1)))));
      items.push({
        id: `web-${Date.now()}-${pn + i}`,
        isWeb: true,
        issue: "全网",
        en: "WEB DISCOVERY",
        title: cleanWebTitle(row.fromPageTitleEnc || row.fromPageTitle, `${query || inferredScene} · 灵感`),
        scene: inferredScene,
        comp: inferredComp,
        lighting: "全网精选",
        presetTags: ["构图", "光影"],
        h: cardH,
        src: `/api/img-proxy?url=${encodeURIComponent(imgUrl)}`,
      });
    }

    return { items, query: finalWord, page: Number(page), hasMore: items.length >= 4 };
  } finally {
    clearTimeout(timer);
  }
}

// ===== 5. HTTP 服务 + 静态资源托管 =====
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    });
    return res.end();
  }

  if (req.method === "GET" && urlPath === "/api/health") {
    return sendJson(res, 200, {
      status: "ok",
      service: "ai-photo-coach-node",
      vision_model: VISION_MODEL,
      deep_model: DEEP_MODEL,
      fast_model: ARK_FAST_MODEL,
      ark_configured: Boolean(ARK_API_KEY && ARK_API_KEY !== "your_ark_api_key_here"),
      speech_configured: Boolean(SPEECH_API_KEY && SPEECH_API_KEY !== "your_doubao_speech_api_key_here"),
    });
  }

  if (req.method === "POST" && urlPath === "/api/tts") {
    try {
      const body = await readJsonBody(req);
      const { mp3, resource } = await synthesizeDoubaoTTS(body.text);
      res.writeHead(200, {
        "Content-Type": "audio/mpeg",
        "X-TTS-Resource": resource,
        "Access-Control-Allow-Origin": "*",
      });
      return res.end(mp3);
    } catch (err) {
      return sendJson(res, 503, { fallback: true, reason: err.message });
    }
  }

  if (req.method === "POST" && urlPath === "/api/analyze") {
    try {
      const body = await readJsonBody(req);
      const result = await callDoubaoResponses(body);
      return sendJson(res, 200, result);
    } catch (err) {
      console.error("[/api/analyze error]", err.message);
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "POST" && urlPath === "/api/retouch") {
    try {
      const body = await readJsonBody(req);
      const result = await callDoubaoRetouchPlan(body);
      return sendJson(res, 200, result);
    } catch (err) {
      console.error("[/api/retouch error]", err.message);
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "GET" && urlPath === "/api/search-refs") {
    try {
      const fullUrl = new URL(req.url, `http://localhost:${PORT}`);
      const q = (fullUrl.searchParams.get("q") || "").trim();
      const page = Number(fullUrl.searchParams.get("page") || 1);
      const scene = (fullUrl.searchParams.get("scene") || "全部").trim();
      const comp = (fullUrl.searchParams.get("comp") || "全部构图").trim();
      const result = await searchWebRefs({ query: q, page, scene, comp });
      return sendJson(res, 200, result);
    } catch (err) {
      console.error("[/api/search-refs error]", err.message);
      return sendJson(res, 500, { error: err.message, items: [] });
    }
  }

  if (req.method === "GET" && urlPath === "/api/img-proxy") {
    try {
      const fullUrl = new URL(req.url, `http://localhost:${PORT}`);
      const target = fullUrl.searchParams.get("url") || "";
      if (!isSafePublicImageUrl(target)) {
        res.writeHead(400);
        return res.end("Invalid URL");
      }
      const upstream = await fetch(target, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          Referer: "https://image.baidu.com/",
        },
      });
      if (!upstream.ok) {
        res.writeHead(upstream.status);
        return res.end("Upstream error");
      }
      const ct = upstream.headers.get("content-type") || "image/jpeg";
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(200, {
        "Content-Type": ct,
        "Cache-Control": "public, max-age=86400",
        "Access-Control-Allow-Origin": "*",
      });
      return res.end(buf);
    } catch (err) {
      res.writeHead(502);
      return res.end("Proxy failed");
    }
  }

  if (req.method === "GET" && urlPath === "/api/taste") {
    const dbPath = path.join(DATA_DIR, "taste_db.json");
    const profilePath = path.join(DATA_DIR, "taste_profile.md");
    let items = [];
    let profile = "";
    try {
      if (fs.existsSync(dbPath)) {
        items = JSON.parse(fs.readFileSync(dbPath, "utf8")).items || [];
      }
      if (fs.existsSync(profilePath)) {
        profile = fs.readFileSync(profilePath, "utf8");
      }
    } catch (_) {}
    return sendJson(res, 200, { count: items.length, items, profile });
  }

  if (req.method === "GET" && urlPath.startsWith("/taste-photos/")) {
    const rel = urlPath.slice("/taste-photos/".length);
    const photoPath = path.resolve(TASTE_PHOTOS_DIR, rel);
    if (!photoPath.startsWith(TASTE_PHOTOS_DIR) || !fs.existsSync(photoPath) || fs.statSync(photoPath).isDirectory()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not Found");
    }
    const ext = path.extname(photoPath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "public, max-age=86400",
    });
    return fs.createReadStream(photoPath).pipe(res);
  }

  if (req.method === "POST" && urlPath === "/api/classify-ref") {
    try {
      const body = await readJsonBody(req);
      const result = await callDoubaoClassifyRef(body);
      return sendJson(res, 200, result);
    } catch (err) {
      console.error("[/api/classify-ref error]", err.message);
      return sendJson(res, 500, { error: err.message });
    }
  }

  // 静态文件托管（mobile/）
  let relPath = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const filePath = path.resolve(MOBILE_DIR, relPath);
  if (!filePath.startsWith(MOBILE_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not Found");
  }
  const ext = path.extname(filePath).toLowerCase();
  const isImage = [".jpg", ".jpeg", ".png", ".webp", ".svg", ".ico"].includes(ext);
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": isImage ? "public, max-age=86400" : "no-cache",
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[AI Photo Coach] Node server running on http://localhost:${PORT}`);
  if (process.platform === 'win32' && process.argv.includes('--open')) {
    console.log('Keep this window open. Press Ctrl+C to stop.');
    require('node:child_process').execFile('explorer.exe', [`http://localhost:${PORT}/`]);
  }
  console.log(`[AI Photo Coach] Vision: ${VISION_MODEL} | Deep: ${DEEP_MODEL} | Fast: ${ARK_FAST_MODEL}`);
});
