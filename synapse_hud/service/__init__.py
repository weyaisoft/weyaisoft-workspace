"""The tool server (ARC-0007, ARC-0014): server.py serves the UTCP manual and tools on 127.0.0.1 at the config
record's port (default 8850, never 8840); tools.py answers the tool records; tokens.py keeps the principals' tokens as
SHA-256; matrix.py generates the element and tool matrix. build() makes what `pythonw -m synapse_hud` serves, with the window
host (synapse_hud/host)."""
from __future__ import annotations

from pathlib import Path


def build(runtime, port=None, emit=lambda line: None):
    """The running parts on a runtime folder: (store, services, server, parts), parts holding the permissions,
    behaviours and answers the window host shares with the tool server, the providers (answer-back), whose worker
    the caller starts, the runner of the services Synapse runs (services_run.py), which the caller starts and
    closes, the attention items (core/attention.py: their answer lines go out through the providers), and the seed
    load's report (seed). The seed is loaded first, then the asset files no record names are
    deleted (unsaved renders live only in the service's memory, so theirs end with it)."""
    from synapse_hud.core.answers import Answers
    from synapse_hud.core.attention import Attention
    from synapse_hud.core.behaviours import Behaviours
    from synapse_hud.core.capabilities import framework_registry
    from synapse_hud.core.permissions import Permissions
    from synapse_hud.core.programs import System
    from synapse_hud.core.services import Services
    from synapse_hud.core.services_run import Runner
    from synapse_hud.core.store import Store

    from .providers import Providers
    from .server import ToolServer
    from .tools import Tools

    runtime = Path(runtime)
    store = Store(runtime / "hud.db", assets=runtime / "assets")
    try:
        seed = store.load_seed()
        store.drop_unused_files()
        permissions = Permissions(store)
        services = Services(store)
        runner = Runner(store, services)  # Started by the caller (start_enabled), closed before the store.
        behaviours = Behaviours(store, permissions, framework_registry(System(), services, runner=runner))
        answers = Answers(permissions)
        providers = Providers(store, permissions, emit=emit)
        answers.listeners.append(providers.answered)
        attention = Attention(store)
        attention.listeners.append(providers.item_answered)  # the owner's answer line, to the poster's thread.
        providers.outcomes.append(lambda key, outcome, why: key.startswith("item-") and attention.delivered(
            key[len("item-"):], outcome, why))
        server = ToolServer(store, Tools(store, permissions, behaviours, answers, attention=attention,
                                         providers=providers), port=port, emit=emit, providers=providers)
    except BaseException:
        store.close()
        raise
    return store, services, server, {"permissions": permissions, "behaviours": behaviours, "answers": answers,
                                    "providers": providers, "runner": runner, "seed": seed, "attention": attention}
