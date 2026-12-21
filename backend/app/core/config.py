"""Application settings, loaded from environment variables and the repo-root `.env` file.

Every variable is documented in `/.env.example`. The app must start with no AI credentials:
AI-dependent endpoints report `ai_not_configured` instead of failing at startup.
"""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=REPO_ROOT / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # --- Application ---
    app_env: Literal["development", "test", "production"] = "development"
    log_level: str = "INFO"
    backend_host: str = "127.0.0.1"
    backend_port: int = 8000
    # Comma-separated list of allowed browser origins (the Next.js dev server).
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    # --- Persistence ---
    # Relative SQLite paths are resolved against the backend/ directory.
    database_url: str = "sqlite:///./data/app.db"
    # Load backend/seed/*.json into an empty database on startup (development convenience).
    seed_on_startup: bool = True
    file_storage_dir: str = "./data/uploads"
    max_upload_mb: int = Field(default=200, ge=1)
    # Library documents (PDF, PowerPoint, Word, text); recordings use MAX_UPLOAD_MB.
    max_document_mb: int = Field(default=25, ge=1)

    # --- AI providers (all optional; leave blank until a provider is chosen) ---
    llm_provider: str = ""
    llm_api_key: str = ""
    llm_model: str = ""
    # Local / self-hosted OpenAI-compatible server (LLM_PROVIDER=ollama or openai_compatible).
    # Blank = http://localhost:11434/v1 (Ollama). No API key needed for local servers.
    llm_base_url: str = ""
    # Handwriting recognition for past-paper analysis (E03): a vision model on the LLM provider
    # (Groq only for now, using LLM_API_KEY). Blank = off; typed working is still analysed.
    # Check the provider's model list for an image-capable model, e.g. a Llama 4 or Qwen VL model.
    vision_model: str = ""
    stt_provider: str = ""
    stt_api_key: str = ""
    # Speech-to-text model; blank = the provider's default (groq: whisper-large-v3, which is more
    # accurate than -turbo for mixed English/Urdu speech).
    stt_model: str = ""
    # Optional ISO-639-1 hint for transcription (e.g. "en"); blank = auto-detect per chunk, which
    # is what mixed English/Urdu lectures need.
    stt_language: str = ""
    # Optional vocabulary/style hint sent with every chunk (max ~224 tokens, e.g. technical terms).
    # The tail of the previous chunk's transcript is appended automatically for continuity.
    stt_prompt: str = ""
    # Client-side pacing below the Groq free-tier limits (20 RPM speech; 30 RPM / 8K TPM LLM).
    stt_requests_per_minute: int = Field(default=18, ge=1)
    llm_requests_per_minute: int = Field(default=25, ge=1)
    llm_tokens_per_minute: int = Field(default=7_000, ge=500)
    # Tutor narration. Blank = the browser's voices. kokoro = local, free, offline (see
    # requirements-tts.txt); openai_compatible = any local speech server (TTS_BASE_URL).
    tts_provider: str = ""
    tts_api_key: str = ""
    tts_base_url: str = ""
    tts_model: str = ""
    tts_voices: str = ""  # comma-separated voice names of an openai_compatible server
    tts_threads: int = Field(default=0, ge=0, le=64)  # CPU threads for kokoro; 0 = automatic
    # Free the local voice model's memory (about 0.4-0.65 GB) after this many idle seconds.
    tts_idle_unload_seconds: int = Field(default=300, ge=0, le=86400)  # 0 = keep it loaded
    # Expressive (acted) narration from a cloud voice: "orpheus" (Groq; uses LLM_API_KEY when the
    # LLM provider is Groq) or "gemini" (GEMINI_API_KEY). Blank = no Expressive mode.
    tts_expressive_provider: str = ""
    tts_expressive_model: str = ""
    tts_expressive_api_key: str = ""
    tts_expressive_rpm: int = Field(default=10, ge=1, le=1000)  # stay inside the free plan
    gemini_api_key: str = ""

    # --- Operations (S07) ---
    # Required (as the X-Ops-Token header) to read /ops/status when APP_ENV=production.
    ops_token: str = ""
    # Prices for the cost estimate, in USD. 0 = free tier (nothing is billed).
    ai_price_prompt_per_million: float = Field(default=0, ge=0)
    ai_price_completion_per_million: float = Field(default=0, ge=0)
    ai_price_audio_per_hour: float = Field(default=0, ge=0)

    # --- Media processing (P08) ---
    # Path to an ffmpeg executable; blank = `ffmpeg` on PATH, then the bundled imageio-ffmpeg.
    ffmpeg_binary: str = ""
    # Longest audio chunk sent in one transcription request (also capped by the 25 MB limit).
    # Shorter chunks let Whisper re-detect the language more often in code-switched lectures.
    stt_chunk_seconds: int = Field(default=120, ge=10, le=1200)

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def resolved_database_url(self) -> str:
        """Resolve `sqlite:///./relative.db` against backend/ so the CWD does not matter."""
        prefix = "sqlite:///"
        if self.database_url.startswith(prefix) and not self.database_url.startswith("sqlite:////"):
            raw = self.database_url[len(prefix) :]
            if raw != ":memory:" and not Path(raw).is_absolute():
                return prefix + (BACKEND_DIR / raw).resolve().as_posix()
        return self.database_url

    @property
    def resolved_file_storage_dir(self) -> Path:
        path = Path(self.file_storage_dir)
        return path if path.is_absolute() else (BACKEND_DIR / path).resolve()

    @property
    def is_development(self) -> bool:
        return self.app_env == "development"


@lru_cache
def get_settings() -> Settings:
    return Settings()
