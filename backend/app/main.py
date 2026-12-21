"""FastAPI application factory and ASGI entry point (`uvicorn app.main:app`)."""

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import __version__
from app.api.router import build_api_router
from app.core.config import Settings, get_settings
from app.core.errors import register_exception_handlers
from app.core.logging import RequestMiddleware, configure_logging
from app.core.telemetry import REQUEST_ID_HEADER, Telemetry, activate, deactivate
from app.core.upload_limit import UploadSizeLimitMiddleware
from app.db.seed import seed_database
from app.db.session import create_db_engine, create_session_factory, init_db
from app.domains.ops import service as ops
from app.domains.teacher import coverage_service, library_service
from app.domains.teacher.processing_service import recover_interrupted

logger = logging.getLogger("app")


async def _watch_alerts(app: FastAPI) -> None:
    """Check for problems every minute and log when one starts or ends."""
    alerts = ops.AlertLogger()
    while True:
        await asyncio.sleep(ops.ALERT_INTERVAL_S)
        state = app.state
        try:
            status = await asyncio.to_thread(
                ops.status, state.engine, state.session_factory, state.settings, state.telemetry
            )
            alerts.update(status.alerts)
        except Exception:
            logger.exception("The alert check failed")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)
    telemetry = Telemetry()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        settings.resolved_file_storage_dir.mkdir(parents=True, exist_ok=True)
        init_db(app.state.engine)
        if settings.seed_on_startup and seed_database(app.state.engine):
            logger.info("Seeded empty database with sample data.")
        # Background processing is in-process: jobs from a previous run cannot still be alive.
        recover_interrupted(app.state.session_factory)
        library_service.recover_interrupted(app.state.session_factory)
        coverage_service.recover_interrupted(app.state.session_factory)
        ops.delete_old_calls(app.state.session_factory)
        writer = ops.AiCallWriter(app.state.session_factory)
        writer.start()
        telemetry.sink = writer.add
        activate(telemetry)
        watcher = asyncio.create_task(_watch_alerts(app))
        try:
            yield
        finally:
            watcher.cancel()
            deactivate(telemetry)
            telemetry.sink = None
            await asyncio.to_thread(writer.stop)
            app.state.engine.dispose()

    app = FastAPI(
        title="AI Education Ecosystem API",
        version=__version__,
        description="Shared API for the student instructor, teacher virtual TA and "
        "learning-intelligence services. See docs/api-contracts.md.",
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.telemetry = telemetry
    app.state.engine = create_db_engine(settings)
    app.state.session_factory = create_session_factory(app.state.engine)

    app.add_middleware(
        UploadSizeLimitMiddleware,
        paths={"/api/v1/teacher/recordings"},
        max_file_mb=settings.max_upload_mb,
    )
    app.add_middleware(
        UploadSizeLimitMiddleware,
        paths={"/api/v1/teacher/library/documents", "/api/v1/papers"},
        max_file_mb=settings.max_document_mb,
    )
    app.add_middleware(RequestMiddleware, telemetry=telemetry)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=[REQUEST_ID_HEADER],
    )
    register_exception_handlers(app)
    app.include_router(build_api_router(include_dev=settings.app_env != "production"))
    return app


app = create_app()
