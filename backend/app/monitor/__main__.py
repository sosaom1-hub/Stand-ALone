"""`python -m app.monitor` — the monitoring process (separate from the web server)."""

import asyncio
import logging
import signal

from sqlalchemy.orm import Session

from app.db import get_engine
from app.logsafe import install as install_log_filter
from app.monitor.scheduler import Scheduler
from app.production import require_production


async def main() -> None:
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stop.set)
    engine = get_engine()
    logging.getLogger("app.monitor").info("monitoring started")
    await Scheduler(lambda: Session(engine)).run_forever(stop)
    logging.getLogger("app.monitor").info("monitoring stopped")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    require_production()
    install_log_filter()  # webhook URLs are secrets and httpx logs them
    asyncio.run(main())
