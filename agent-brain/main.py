import os
import sys
import uvicorn

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

if __name__ == "__main__":
    port = int(os.environ.get("PORT", os.environ.get("BRAIN_PORT", 8082)))
    print(f"⚡ Starting Chatbolt Agent-Brain service on http://0.0.0.0:{port}")
    uvicorn.run("app.main:app", host="0.0.0.0", port=port, reload=False, app_dir=os.path.dirname(os.path.abspath(__file__)))
