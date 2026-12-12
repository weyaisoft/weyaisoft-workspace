import asyncio
import time
import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from types import SimpleNamespace

from .contracts import OBSERVATIONS


class Timing:
    def __init__(self, journal, clock=None):
        self.journal = journal
        self.clock = clock or time.monotonic_ns
        self.domain = str(uuid.uuid4())
        self.parent = ContextVar("operation_parent", default=None)

    @contextmanager
    def operation(self, kind, purpose=None, references=None):
        identity, start = str(uuid.uuid4()), self.clock()
        self.journal.append("runtime.operation.started", {
            "operation_id": identity, "parent_operation_id": self.parent.get(),
            "clock_domain": self.domain, "kind": kind, "purpose": purpose,
            "started_ns": start, "references": references or {},
        }, OBSERVATIONS + "operation_started")
        token = self.parent.set(identity)
        state = SimpleNamespace(status="completed")
        error_code = None
        try:
            yield state
        except asyncio.CancelledError:
            state.status, error_code = "cancelled", "cancelled"
            raise
        except TimeoutError:
            state.status, error_code = "timeout", "timeout"
            raise
        except BaseException:
            state.status, error_code = "failed", "operation_failed"
            raise
        finally:
            self.parent.reset(token)
            end = self.clock()
            if end < start:
                raise ValueError("Monotonic operation clock moved backwards")
            status = "timeout" if state.status == "timed_out" else state.status
            if not self.journal.failed:
                self.journal.append("runtime.operation.finished", {
                    "operation_id": identity, "clock_domain": self.domain,
                    "ended_ns": end, "elapsed_ns": end - start,
                    "status": status, "error_code": error_code,
                }, OBSERVATIONS + "operation_finished")
