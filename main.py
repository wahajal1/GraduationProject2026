from fastapi import FastAPI, HTTPException, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import os
from typing import Optional, List, Dict, Any
from fastapi import Form, UploadFile, File
import traceback
import tempfile
import shutil
from typing import Optional
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from google import genai
from dotenv import load_dotenv

from testmodel import predict_video
from PhishingDetector import check_link

load_dotenv()

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/src", StaticFiles(directory="myapp/src"), name="static")

@app.get("/", response_class=HTMLResponse)
async def serve_react():
    with open("myapp/index.html", encoding="utf-8") as f:
        return HTMLResponse(content=f.read())

client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

class ChatQuery(BaseModel):
    message: str
    applications: Optional[List[Dict[str, Any]]] = []

@app.post("/api/check-security")
async def check_security(
    companyName: str = Form(...),
    position: str = Form(...),
    source: str = Form(""),
    description: str = Form(""),
    video: Optional[UploadFile] = File(None)
):
    try:
        if video is not None:
            print("CHECK SECURITY HIT", companyName, position, source, video.filename if video else "NO_VIDEO")
            suffix = os.path.splitext(video.filename or "")[1] or ".mp4"

            with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
                shutil.copyfileobj(video.file, tmp)
                temp_video_path = tmp.name

            try:
                result = predict_video(temp_video_path)
            finally:
                try:
                    os.remove(temp_video_path)
                except OSError:
                    pass

            return {
                "isTrusted": str(result.get("label", "")).upper() == "REAL",
                "reason": f"Video checked: {result}"
            }

        result = check_link(source)

        if isinstance(result, dict):
            return {
                "isTrusted": result.get("status") == "Safe",
                "reason": result.get("reason", "")
            }

        return {
            "isTrusted": True,
            "reason": str(result)
        }

    except Exception as e:
        print("CHECK SECURITY ERROR:")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))
@app.post("/api/chat")
async def chat(query: ChatQuery):
    try:
        context = ""

        for app in query.applications or []:
            context += f"""
            Company: {app.get("companyName", "")}
            Position: {app.get("position", "")}
            Date: {app.get("date", "")}
            Status: {app.get("status", "")}
            Trusted: {"موثوق" if app.get("isTrusted") else "غير موثوق"}
            Description: {app.get("description", "")}
            """

        prompt = f"""
        أنت مساعد ذكي لموقع تقديماتي.
        لديك بيانات تقديمات المستخدم التالية:

        {context}

        أجب فقط بناءً على هذه البيانات.
        إذا سُئلت عن موثوقية التقديم (Trusted)، استخدم حقل Trusted للإجابة.
        إذا لم تجد المعلومة في البيانات، قل بوضوح أنك لا تجدها في التقديمات الحالية.

        سؤال المستخدم:
        {query.message}
        """

        response = client.models.generate_content(
            model="gemini-flash-latest",
            contents=prompt
        )

        text = getattr(response, "text", None)

        if not text:
            candidates = getattr(response, "candidates", None)
            if candidates and len(candidates) > 0:
                first_candidate = candidates[0]
                content = getattr(first_candidate, "content", None)
                parts = getattr(content, "parts", None) if content else None
                if parts and len(parts) > 0:
                    text = getattr(parts[0], "text", None)

        if not text:
            raise ValueError("No valid text returned from Gemini")

        return {"response": text}

    except Exception as e:
        print("CHAT ERROR:")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))