"""`python -m app` — run the development server using BACKEND_HOST / BACKEND_PORT."""

import uvicorn

from app.core.config import get_settings

if __name__ == "__main__":
    settings = get_settings()
    uvicorn.run(
        "app.main:app",
        host=settings.backend_host,
        port=settings.backend_port,
        reload=settings.is_development,
        reload_dirs=["app"] if settings.is_development else None,
    )
