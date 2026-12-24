#!/usr/bin/env node
/**
 * 个人审美库批量建库脚本（零第三方依赖）
 * 用法：
 *   node tools/ingest.mjs                     # 自动扫描 data/photos（若为空则扫描 mobile/assets/refs）
 *   node tools/ingest.mjs D:\my_photos        # 扫描指定文件夹
 *   node tools/ingest.mjs --force             # 强制重新识别所有图片
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const ENV_PATH = path.join(ROOT_DIR, "backend-node", ".env");
const DATA_DIR = path.join(ROOT_DIR, "data");
const PHOTOS_DIR = path.join(DATA_DIR, "photos");
const REFS_DIR = path.join(ROOT_DIR, "mobile", "assets", "refs");
const DB_PATH = path.join(DATA_DIR, "taste_db.json");
const PROFILE_PATH = path.join(DATA_DIR, "taste_profile.md");

const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const VALID_SCENES = ["人像", "建筑空间", "美食静物"];
const VALID_COMPS = ["三分构图", "对角线构图", "三角形构图", "对称/引导线", "框式/留白"];
const VALID_TAGS = ["构图", "光影", "姿势", "景别"];

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const raw of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
    if (!(k in process.env)) process.env[k] = v;
  }
}

loadEnv(ENV_PATH);
fs.mkdirSync(PHOTOS_DIR, { recursive: true });

const ARK_API_URL = process.env.ARK_API_URL || "https://ark.cn-beijing.volces.com/api/v3/responses";
const ARK_API_KEY = process.env.ARK_API_KEY || "";
const VISION_MODEL = process.env.VISION_MODEL || "doubao-seed-2-1-lite-260915";
const DEEP_MODEL = process.env.DEEP_MODEL || "doubao-seed-2-1-pro-260915";

function listImages(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listImages(full));
    } else if (IMAGE_EXTS.has(path.extname(entry.name).toLowerCase())) {
      results.push(full);
    }
  }
  return results.sort();
}

function toDataUrl(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
  const b64 = fs.readFileSync(filePath).toString("base64");
  return `data:${mime};base64,${b64}`;
}

function extractText(data) {
  if (!data) return "";
  if (typeof data.output_text === "string" && data.output_text.trim()) return data.output_text.trim();
  if (Array.isArray(data.output)) {
    const parts = [];
    for (const item of data.output) {
      if (item && Array.isArray(item.content)) {
        for (const c of item.content) {
          if (c && (c.type === "output_text" || c.type === "text") && typeof c.text === "string") {
            parts.push(c.text);
          }
        }
      }
    }
    if (parts.length > 0) return parts.join("").trim();
  }
  return "";
}

async function callArk(model, sysText, userContent, maxTokens = 200) {
  const resp = await fetch(ARK_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${ARK_API_KEY}`,
    },
    body: JSON.stringify({
      model,
      reasoning: { effort: "minimal" },
      max_output_tokens: maxTokens,
      store: false,
      input: [
        { role: "system", content: [{ type: "input_text", text: sysText }] },
        { role: "user", content: userContent },
      ],
    }),
  });
  const raw = await resp.text();
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${raw.slice(0, 200)}`);
  return extractText(JSON.parse(raw));
}

async function classifyImage(filePath, inputDir) {
  const rel = path.relative(inputDir, filePath).replace(/\\/g, "/");
  const isBuiltinRefs = path.resolve(inputDir) === path.resolve(REFS_DIR);
  const isDataPhotos = path.resolve(inputDir) === path.resolve(PHOTOS_DIR);
  const webSrc = isBuiltinRefs
    ? `assets/refs/${rel}`
    : isDataPhotos
      ? `taste-photos/${rel}`
      : toDataUrl(filePath);

  const sysPrompt =
    "你是专业摄影杂志图片编辑。请对用户收藏的参考图做严谨的摄影学分类与审美拆解，只输出合法 JSON 对象（禁止 Markdown 代码块）。\n" +
    '字段："scene" 严格选自 ["人像", "建筑空间", "美食静物"]；' +
    '"comp" 严格选自 ["三分构图", "对角线构图", "三角形构图", "对称/引导线", "框式/留白"]；' +
    '"lighting" 4~6字光线/色调特征；' +
    '"title" 不超过12字的杂志感短标题；' +
    '"en" 不超过18字符的英文大写副标；' +
    '"presetTags" 从 ["构图", "光影", "姿势", "景别"] 选2个最核心复刻要素。';

  const out = await callArk(
    VISION_MODEL,
    sysPrompt,
    [
      { type: "input_image", image_url: toDataUrl(filePath) },
      { type: "input_text", text: "请拆解该图并返回 JSON。" },
    ],
    180
  );

  const cleaned = out.replace(/^```json\s*|\s*```$/g, "").trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  const parsed = match ? JSON.parse(match[0]) : {};

  return {
    id: `taste-${Buffer.from(rel).toString("base64url").slice(0, 12)}`,
    file: rel,
    src: webSrc,
    issue: "TASTE",
    en: String(parsed.en || "TASTE ARCHIVE").toUpperCase().slice(0, 22),
    title: String(parsed.title || path.parse(rel).name).slice(0, 18),
    scene: VALID_SCENES.includes(parsed.scene) ? parsed.scene : "人像",
    comp: VALID_COMPS.includes(parsed.comp) ? parsed.comp : "三分构图",
    lighting: String(parsed.lighting || "自然光影").slice(0, 10),
    presetTags: Array.isArray(parsed.presetTags)
      ? parsed.presetTags.filter((t) => VALID_TAGS.includes(t)).slice(0, 2)
      : ["构图", "光影"],
    h: 246,
    ingested_at: new Date().toISOString(),
  };
}

function countBy(items, key) {
  const map = {};
  for (const it of items) {
    const k = it[key] || "未知";
    map[k] = (map[k] || 0) + 1;
  }
  return Object.entries(map).sort((a, b) => b[1] - a[1]);
}

async function generateProfile(items) {
  const sceneStats = countBy(items, "scene").map(([k, v]) => `${k}(${v})`).join("、");
  const compStats = countBy(items, "comp").map(([k, v]) => `${k}(${v})`).join("、");
  const lightStats = countBy(items, "lighting").slice(0, 6).map(([k, v]) => `${k}(${v})`).join("、");

  const sampleLines = items
    .slice(0, 40)
    .map((x) => `- [${x.scene}｜${x.comp}｜${x.lighting}] ${x.title}`)
    .join("\n");

  const sysPrompt =
    "你是 AI 拍照搭子的审美分析师。请根据用户收藏的摄影样张统计与清单，输出一份精炼、可直接注入拍照指导 Prompt 的《个人审美画像》(Markdown 格式，300字以内)。" +
    "必须包含：1) 偏爱题材与构图习惯；2) 光影与色调偏好；3) 拍中指挥时 AI 应重点迎合的 3 条指令偏好（例如优先建议哪种机位、光线或留白）。";

  const summary = await callArk(
    DEEP_MODEL,
    sysPrompt,
    [
      {
        type: "input_text",
        text: `总样本数：${items.length}\n题材分布：${sceneStats}\n构图分布：${compStats}\n高频光线：${lightStats}\n\n样本明细：\n${sampleLines}`,
      },
    ],
    420
  );

  return [
    `# 用户个人审美画像（AI Photo Coach Taste Profile）`,
    ``,
    `> 更新时间：${new Date().toISOString()} ｜ 样本总数：${items.length} 张 ｜ 分析模型：${DEEP_MODEL}`,
    ``,
    `- **题材分布**：${sceneStats}`,
    `- **构图分布**：${compStats}`,
    `- **高频光影**：${lightStats}`,
    ``,
    summary.trim(),
    ``,
  ].join("\n");
}

async function main() {
  if (!ARK_API_KEY || ARK_API_KEY === "your_ark_api_key_here") {
    console.error("错误：未在 backend-node/.env 中配置 ARK_API_KEY");
    process.exit(1);
  }

  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const dirArg = args.find((a) => !a.startsWith("--"));

  let inputDir = dirArg ? path.resolve(dirArg) : PHOTOS_DIR;
  let files = listImages(inputDir);
  if (!dirArg && files.length === 0) {
    console.log(`[ingest] data/photos 为空，自动改用内置样张目录 mobile/assets/refs`);
    inputDir = REFS_DIR;
    files = listImages(inputDir);
  }

  if (files.length === 0) {
    console.log(`[ingest] 未找到图片文件：${inputDir}`);
    return;
  }

  let existing = [];
  if (!force && fs.existsSync(DB_PATH)) {
    try {
      existing = JSON.parse(fs.readFileSync(DB_PATH, "utf8")).items || [];
    } catch (_) {}
  }
  const byFile = new Map(existing.map((x) => [x.file, x]));

  const todo = files.filter((f) => {
    const rel = path.relative(inputDir, f).replace(/\\/g, "/");
    return force || !byFile.has(rel);
  });

  console.log(`[ingest] 目录: ${inputDir}`);
  console.log(`[ingest] 共 ${files.length} 张图片，跳过已入库 ${files.length - todo.length} 张，待处理 ${todo.length} 张`);

  // 并发 3 路调用豆包视觉模型批量打标
  const CONCURRENCY = 3;
  let cursor = 0;
  async function worker() {
    while (cursor < todo.length) {
      const idx = cursor++;
      const file = todo[idx];
      const rel = path.relative(inputDir, file).replace(/\\/g, "/");
      try {
        const item = await classifyImage(file, inputDir);
        byFile.set(rel, item);
        console.log(`  ✓ [${idx + 1}/${todo.length}] ${rel} -> ${item.scene} · ${item.comp} · ${item.title}`);
      } catch (err) {
        console.error(`  ✗ [${idx + 1}/${todo.length}] ${rel} 失败: ${err.message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, worker));

  const finalItems = Array.from(byFile.values());
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(
    DB_PATH,
    JSON.stringify({ updated_at: new Date().toISOString(), count: finalItems.length, items: finalItems }, null, 2),
    "utf8"
  );
  console.log(`[ingest] 已写入 ${DB_PATH}（共 ${finalItems.length} 条）`);

  if (finalItems.length > 0) {
    console.log(`[ingest] 正在用 ${DEEP_MODEL} 汇总生成审美画像...`);
    const profileMd = await generateProfile(finalItems);
    fs.writeFileSync(PROFILE_PATH, profileMd, "utf8");
    console.log(`[ingest] 已生成 ${PROFILE_PATH}`);
  }
}

main().catch((err) => {
  console.error("[ingest fatal]", err);
  process.exit(1);
});
