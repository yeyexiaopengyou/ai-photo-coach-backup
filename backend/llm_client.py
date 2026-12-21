import json
import os
import random
from pathlib import Path
from typing import List, Optional

import httpx
from pydantic import BaseModel

PROMPTS_DIR = Path(__file__).resolve().parent.parent / "prompts"


class ReferenceImage(BaseModel):
    image_base64: str
    tags: List[str] = []  # e.g. ["构图", "光影", "姿势", "景别"]


class AnalyzeRequest(BaseModel):
    frame_base64: str
    mode: str = "proactive"  # "proactive" | "qa"
    question: Optional[str] = None
    ref_mode: str = "none"  # "none" | "full_clone" | "multi_tag"
    references: List[ReferenceImage] = []
    mock_mode: bool = False


class AnalyzeResponse(BaseModel):
    instruction: str
    used_mock: bool
    model: str


def _load_prompts():
    system_path = PROMPTS_DIR / "coach_system.md"
    templates_path = PROMPTS_DIR / "templates.json"
    system_prompt = system_path.read_text(encoding="utf-8") if system_path.exists() else ""
    templates = json.loads(templates_path.read_text(encoding="utf-8")) if templates_path.exists() else {}
    return system_prompt, templates


def _normalize_data_url(b64_str: str) -> str:
    if b64_str.startswith("data:image/"):
        return b64_str
    return f"data:image/jpeg;base64,{b64_str}"


def _build_user_text(req: AnalyzeRequest, templates: dict) -> str:
    if req.mode == "qa" and req.question:
        tpl = templates.get(
            "qa_instruction_template",
            "用户提问：「{question}」。请结合当前画面直接回答并给一句简短调整建议（25字以内）。",
        )
        return tpl.format(question=req.question.strip())

    if req.ref_mode == "full_clone" and len(req.references) >= 1:
        return templates.get(
            "single_ref_clone_instruction",
            "对比参考图与当前实时画面，给出一句 15 字以内的一键复刻调整指令。",
        )

    if req.ref_mode == "multi_tag" and len(req.references) >= 1:
        rule_parts = []
        for idx, ref in enumerate(req.references, start=1):
            tags_str = "、".join(ref.tags) if ref.tags else "综合参考"
            rule_parts.append(f"参考图{idx}对齐【{tags_str}】")
        tpl = templates.get(
            "multi_ref_fusion_template",
            "参考图规则：{rules}。对比实时画面给出 15 字以内口语调整指令。",
        )
        return tpl.format(rules="；".join(rule_parts))

    return templates.get(
        "proactive_instruction",
        "观察当前取景画面，给出一句 15 字以内的口语化拍照调整指令。",
    )


def _mock_reply(req: AnalyzeRequest, templates: dict) -> str:
    if req.mode == "qa" and req.question:
        q = req.question
        if "腿" in q:
            return "手机再压低一点，脚贴近底边更显腿长！"
        if "光" in q or "暗" in q:
            return "稍微往亮处转半步，脸部光线会更柔和。"
        return "整体不错，稍微往左移半步构图更稳。"

    if req.ref_mode == "full_clone" and req.references:
        return "照参考图，手机压低半掌、人往右站半步"

    if req.ref_mode == "multi_tag" and req.references:
        all_tags = [t for r in req.references for t in r.tags]
        tag_hint = "和".join(dict.fromkeys(all_tags)) if all_tags else "参考要素"
        return f"按{tag_hint}对齐，镜头稍微往左抬一点"

    replies = templates.get("mock_proactive_replies", ["角度很好，可以按快门！"])
    return random.choice(replies)


async def analyze_frame(req: AnalyzeRequest) -> AnalyzeResponse:
    system_prompt, templates = _load_prompts()
    api_base = os.getenv("VISION_API_BASE", "").rstrip("/")
    api_key = os.getenv("VISION_API_KEY", "")
    model = os.getenv("VISION_MODEL", "qwen-vl-max")
    default_mock = os.getenv("DEFAULT_MOCK_MODE", "false").lower() == "true"

    if req.mock_mode or default_mock or not api_key or api_key == "your_api_key_here":
        return AnalyzeResponse(
            instruction=_mock_reply(req, templates),
            used_mock=True,
            model="mock-coach",
        )

    user_content = []
    # 1. Attach reference images first if provided
    for idx, ref in enumerate(req.references, start=1):
        tags_label = "、".join(ref.tags) if ref.tags else "全面复刻"
        user_content.append({"type": "text", "text": f"【参考图 {idx}（目标：{tags_label}）】"})
        user_content.append({
            "type": "image_url",
            "image_url": {"url": _normalize_data_url(ref.image_base64)},
        })

    # 2. Attach live camera frame
    user_content.append({"type": "text", "text": "【当前手机实时取景画面】"})
    user_content.append({
        "type": "image_url",
        "image_url": {"url": _normalize_data_url(req.frame_base64)},
    })

    # 3. Attach instruction prompt
    user_content.append({"type": "text", "text": _build_user_text(req, templates)})

    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_content},
        ],
        "max_tokens": 80,
        "temperature": 0.4,
    }

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(f"{api_base}/chat/completions", json=payload, headers=headers)
        resp.raise_for_status()
        data = resp.json()
        text = data["choices"][0]["message"]["content"].strip()

    return AnalyzeResponse(instruction=text, used_mock=False, model=model)
