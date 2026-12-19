"""Lightweight local server for AgroPulse with clean multi-page routes + AI Plant Health API.

Usage:
    python server.py
Then open http://127.0.0.1:8080/dashboard
"""

import json
import os
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

PORT = 8080
ROOT = Path(__file__).resolve().parent

ROUTES = {
    "/": "/dashboard.html",
    "/dashboard": "/dashboard.html",
    "/login": "/login.html",
    "/risk": "/risk.html",
    "/forecast": "/forecast.html",
    "/hardware": "/hardware.html",
}

GEMINI_MODEL = ""


def load_env_key(name: str) -> str:
    """Read key from environment variable or local .env file."""
    value = os.environ.get(name, "").strip()
    if value:
        return value
    env_file = ROOT / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip() == name:
                return v.strip().strip('"').strip("'")
    return ""


def get_available_model(api_key: str) -> str:
    """Fetch an available Gemini Flash model supporting generateContent."""
    global GEMINI_MODEL
    if GEMINI_MODEL:
        return GEMINI_MODEL
    list_url = f"https://generativelanguage.googleapis.com/v1beta/models?key={api_key}"
    with urllib.request.urlopen(list_url, timeout=15) as r:
        models = json.loads(r.read().decode("utf-8")).get("models", [])
    candidates = [
        m["name"].replace("models/", "")
        for m in models
        if "generateContent" in m.get("supportedGenerationMethods", [])
        and "gemini" in m.get("name", "").lower()
    ]
    bad_words = ("tts", "image", "audio", "live", "embedding", "preview-tts")
    flash = [c for c in candidates if "flash" in c.lower() and not any(w in c.lower() for w in bad_words)]
    GEMINI_MODEL = flash[0] if flash else (candidates[0] if candidates else "gemini-2.5-flash")
    return GEMINI_MODEL


class AgroHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def _send_json(self, status_code: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        clean_path = parsed.path.rstrip("/") or "/"
        if clean_path in ROUTES:
            target = ROUTES[clean_path]
            self.path = target + (f"?{parsed.query}" if parsed.query else "")
        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        clean_path = parsed.path.rstrip("/")

        if clean_path != "/api/analyze-plant":
            return self._send_json(404, {"error": "Endpoint not found."})

        api_key = load_env_key("GEMINI_API_KEY")
        if not api_key or api_key == "YOUR_API_KEY_HERE":
            return self._send_json(
                500,
                {"error": "GEMINI_API_KEY is missing in your .env file."},
            )

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
            raw_body = self.rfile.read(content_length)
            data = json.loads(raw_body.decode("utf-8"))
        except Exception:
            return self._send_json(400, {"error": "Invalid JSON request body."})

        image_base64 = data.get("imageBase64", "")
        mime_type = data.get("mimeType", "image/jpeg")
        soil_moisture = data.get("soilMoisture")

        if not image_base64:
            return self._send_json(400, {"error": "No image provided."})

        if "," in image_base64:
            image_base64 = image_base64.split(",", 1)[1]

        soil_context = (
            f"Current ESP8266 soil moisture reading: {soil_moisture}%."
            if soil_moisture is not None and str(soil_moisture).strip() != ""
            else "No live ESP8266 soil moisture reading was provided."
        )

        prompt = (
            "You are an expert agricultural plant pathologist helping a farmer. "
            "Analyze the attached plant/leaf image carefully. "
            f"{soil_context}\n\n"
            "Do NOT claim uncertain predictions as confirmed diagnoses. Use words like "
            "'possible', 'suspected', or 'likely' where appropriate.\n"
            "If the image is blurry, too dark, or does not clearly show a plant or leaf, "
            "set is_clear_plant_image to false and explain why in notes.\n\n"
            "Respond strictly in valid JSON with these exact keys:\n"
            "{\n"
            '  "is_clear_plant_image": true or false,\n'
            '  "plant_name": "Species/crop name or Unknown",\n'
            '  "health_status": "Healthy | Potentially Affected | Unclear Image",\n'
            '  "detected_disease": "Suspected disease/pest/deficiency name or None detected",\n'
            '  "confidence_score": 0 to 100,\n'
            '  "symptoms": ["symptom 1", "symptom 2"],\n'
            '  "possible_causes": ["cause 1", "cause 2"],\n'
            '  "recommended_treatment": ["step 1", "step 2"],\n'
            '  "preventive_measures": ["measure 1", "measure 2"],\n'
            '  "further_monitoring": ["advice 1", "advice 2"],\n'
            '  "notes": "Brief honest disclaimer or guidance if image is unclear"\n'
            "}"
        )

        try:
            model_name = get_available_model(api_key)
            print("Using Gemini model:", model_name)
        except Exception as e:
            return self._send_json(
                502,
                {"error": f"Could not fetch Gemini model list: {str(e)}"},
            )

        gemini_url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model_name}:generateContent?key={api_key}"
        )
        payload = {
            "contents": [
                {
                    "parts": [
                        {"text": prompt},
                        {
                            "inline_data": {
                                "mime_type": mime_type,
                                "data": image_base64,
                            }
                        },
                    ]
                }
            ],
            "generationConfig": {"responseMimeType": "application/json"},
        }

        req = urllib.request.Request(
            gemini_url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )

        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                resp_data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="ignore")
            return self._send_json(
                502,
                {"error": f"Gemini API error ({e.code}).", "details": err_body[:300]},
            )
        except Exception as e:
            return self._send_json(
                502,
                {"error": f"Could not reach Gemini API: {str(e)}"},
            )

        try:
            text = resp_data["candidates"][0]["content"]["parts"][0]["text"]
            report = json.loads(text)
            return self._send_json(200, {"report": report})
        except Exception:
            return self._send_json(
                500,
                {"error": "AI response format could not be parsed. Please try again."},
            )

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), AgroHandler)
    print(f"AgroPulse running at http://localhost:{PORT}/dashboard")
    print(f"Login route:        http://localhost:{PORT}/login")
    print(f"Risk Center route:  http://localhost:{PORT}/risk")
    print(f"Forecast route:     http://localhost:{PORT}/forecast")
    print(f"Hardware route:     http://localhost:{PORT}/hardware")
    print(f"AI Scan API route:  POST http://localhost:{PORT}/api/analyze-plant")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
        server.server_close()