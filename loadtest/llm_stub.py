"""A stand-in for Gemini during the load test (OpenAI-compatible /v1/chat/completions).

The test measures our own code (nginx, Go, Postgres, the ai_ml service with its
search model), not Google's servers, and must not spend the real free quota.
It answers like the real model, after a realistic delay:
  - moderation checks: {"decision": "allow", "categories": []}, 0.3-0.8 s;
  - chat answers: a JSON answer with follow-ups, 1-3 s.
Counts what it served at GET /stats.
"""
import json
import random
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

STATS = {"moderation": 0, "answer": 0, "other": 0}
ANSWERS = {
    "en": ("This is a load-test answer from the stand-in AI. In the real system Gemini writes it from the knowledge base.",
           ["What else should I know?", "Where can I ask more?"]),
    "ru": ("Это ответ заглушки ИИ для нагрузочного теста. В настоящей системе его пишет Gemini по базе знаний.",
           ["Что ещё нужно знать?", "Где можно узнать подробнее?"]),
    "kk": ("Бұл жүктеме сынағына арналған уақытша ЖИ жауабы. Нақты жүйеде оны Gemini білім қорынан жазады.",
           ["Тағы не білу керек?", "Толығырақ қайдан білуге болады?"]),
}
LOCK = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def _send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        with LOCK:
            self._send(200, dict(STATS))

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        req = json.loads(self.rfile.read(length) or b"{}")
        system = " ".join(m.get("content", "") for m in req.get("messages", []) if m.get("role") == "system")
        if '"decision"' in system:
            kind, delay = "moderation", random.uniform(0.3, 0.8)
            content = {"decision": "allow", "categories": []}
        elif '"match"' in system or "FAQ CANDIDATES" in json.dumps(req):
            kind, delay = "answer", random.uniform(1.0, 3.0)
            # Answer in the language the prompt asks for (LANGUAGE: ...), as the real
            # model does; ai_ml rejects a wrong-language answer and retries.
            text = json.dumps(req, ensure_ascii=False)
            lang = "ru" if "LANGUAGE: Russian" in text else "kk" if "LANGUAGE: Kazakh" in text else "en"
            content = {"match": 0, "answer": ANSWERS[lang][0], "followups": ANSWERS[lang][1]}
        else:
            kind, delay = "other", random.uniform(0.5, 1.5)
            content = {"summary": "Load-test summary.", "liked": [], "warnings": []}
        time.sleep(delay)
        with LOCK:
            STATS[kind] += 1
        self._send(200, {
            "id": "stub", "object": "chat.completion", "model": req.get("model", "stub"),
            "choices": [{"index": 0, "finish_reason": "stop",
                         "message": {"role": "assistant", "content": json.dumps(content)}}],
        })


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
