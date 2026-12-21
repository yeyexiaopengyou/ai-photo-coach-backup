from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from llm_client import AnalyzeRequest, AnalyzeResponse, analyze_frame

load_dotenv()

app = FastAPI(title="AI Photo Coach Backend", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health():
    return {"status": "ok", "service": "ai-photo-coach"}


@app.post("/api/analyze", response_model=AnalyzeResponse)
async def analyze(req: AnalyzeRequest):
    try:
        return await analyze_frame(req)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Vision analysis failed: {exc}") from exc


MOBILE_DIR = Path(__file__).resolve().parent.parent / "mobile"
if MOBILE_DIR.exists():
    app.mount("/", StaticFiles(directory=str(MOBILE_DIR), html=True), name="mobile")
