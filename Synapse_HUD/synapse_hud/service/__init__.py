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
    load's report (seed). The seed is loaded first, then the asset files no record names are deleted (unsaved
    renders live only in the service's memory, so theirs end with it). parts also holds the cameras
    (core/cameras/cameras.py), whose finder the caller starts and closes before the server, and whose window pictures
    the tool server serves (core/cameras/stream.py), the screens (core/screens/screens.py), whose loop the caller
    starts and closes before the cameras, whose pages the tool server serves (core/screens/pages.py) and whose battery
    alerts are attention items from synapse (core/screens/battery.py), the
    lights (core/lighting/lights.py), whose worker the caller starts and closes before the store, and the linked
    hosts (core/linked.py), whose worker the caller starts and closes after the cameras, and the voice
    (core/voice/service.py: Kokoro, the speakers and the speech queue), which the caller starts and closes before the
    store, and the scene's pictures (core/scene.py: scene_capture and scene_snapshot), whose host the window host
    sets when it runs, and the approvals (core/approvals.py: the approval modes' standing warnings, shown again at
    start, and the approval_mode and ask events). The tool server also serves
    each open attention item's HTML mock as its own page (core/attention_pages.py). parts also holds the tailnet
    listener (remote.py, issue 335: screen pages and items sent to phone on this PC's Tailscale address only, which
    also sends due items to phone), which the caller starts after the tool server and closes before it."""
    from synapse_hud.core.answers import Answers
    from synapse_hud.core.approvals import Approvals
    from synapse_hud.core.attention import Attention
    from synapse_hud.core.attention_pages import AttentionPages
    from synapse_hud.core.behaviours import Behaviours, View
    from synapse_hud.core.cameras.cameras import Cameras
    from synapse_hud.core.cameras.stream import CameraPages
    from synapse_hud.core.screens.pages import Routes, ScreenPages
    from synapse_hud.core.screens.battery import AttentionAlerts
    from synapse_hud.core.screens.quiz import QuizControls
    from synapse_hud.core.screens.screens import Screens
    from synapse_hud.core.settings import Secrets
    from synapse_hud.core.capabilities import framework_registry
    from synapse_hud.core.kept import Kept
    from synapse_hud.core.linked import LinkedHosts
    from synapse_hud.core.modes import Modes
    from synapse_hud.core.lighting.lights import Lights
    from synapse_hud.core.permissions import Permissions
    from synapse_hud.core.programs import System
    from synapse_hud.core.scene import Scene
    from synapse_hud.core.services import Services
    from synapse_hud.core.services_run import Runner
    from synapse_hud.core.store import Store
    from synapse_hud.core.voice.service import Voice

    from .providers import Providers
    from .remote import RemoteServer
    from .server import ToolServer
    from .tools import Tools

    def spoken_to(item):  # Characters of the item's text played before its current sentence.
        n = min(item.n, len(item.sentences))
        return item.words[item.sentences[n - 1][1] - 1]["end"] if n else 0

    runtime = Path(runtime)
    store = Store(runtime / "hud.db", assets=runtime / "assets")
    try:
        seed = store.load_seed()
        store.drop_unused_files()
        permissions = Permissions(store)
        services = Services(store, secret=Secrets(runtime / "secrets").get)  # Tokens sealed in Settings (DPAPI).
        runner = Runner(store, services)  # Started by the caller (start_enabled), closed before the store.
        view = View()
        modes = Modes(store)  # Capture modes and the override (REQ-0046): the tools, Settings and mode.ask.
        kept = Kept(store, services)  # Settings, Kept items: each keeping service's kept_list and kept_delete.
        screens = Screens(store, permissions, runtime / "tools", Secrets(runtime / "secrets"), emit=emit)
        linked = LinkedHosts(store, emit=emit)  # Each linked host's tunnel, status and cameras (synapse-host there).
        cameras = Cameras(store, view, emit=lambda line: emit({"cameras": line}), screens=screens, linked=linked,
                          allowed=lambda: modes.allows(cameras.capture()))  # A screen's picture: only by the mode.
        lights = Lights(store, runtime / "lighting", emit=lambda line: emit({"lights": line}),
                        state_path=runtime / "lighting" / "state.json",
                        bundled_openrgb=runtime / "tools" / "OpenRGB_1.1" / "OpenRGB.exe")
        voice = Voice(store, runtime, emit=lambda line: emit({"voice": line}))  # Started by the caller.
        screens.voice = voice.speech  # The screens' Stop.
        behaviours = Behaviours(store, permissions, framework_registry(System(), services, runner=runner,
                                                                       cameras=cameras, screens=screens,
                                                                       lights=lights, voice=voice, modes=modes),
                                view=view)
        answers = Answers(permissions)
        # Approval modes' warnings (again at start for each client stored as bypass), approval_mode and ask events.
        approvals = Approvals(store, permissions, behaviours)
        approvals.start()
        kept.permissions = permissions  # A kept item's tool that needs approval asks the owner first.
        providers = Providers(store, permissions, emit=emit)
        answers.listeners.append(providers.answered)
        attention = Attention(store)
        attention.listeners.append(providers.item_answered)  # the owner's answer line, to the poster's thread.
        providers.outcomes.append(lambda key, outcome, why: key.startswith("item-") and attention.delivered(
            key[len("item-"):], outcome, why))
        attention.resend()  # Lines still pending from before this start (Synapse_Overlay keeps them with the item).
        screens.alerts = AttentionAlerts(attention, screens)  # Battery alerts, items from synapse; leftovers withdrawn.
        scene = Scene(store, runtime, modes)  # The scene's pictures (capture only as the mode allows); host set later.
        server = ToolServer(store, Tools(store, permissions, behaviours, answers, cameras=cameras, screens=screens,
                                         lights=lights, attention=attention, providers=providers,
                                         linked=linked, runner=runner, voice=voice, modes=modes, scene=scene,
                                         services=services),
                            port=port, emit=emit, providers=providers)
        server.tools.containers.start()  # Toasts and lapsed containers go; the rest are drawn again.
        screens.feed = server.tools.feed
        screens.feed.emit = emit
        screens.feed.reader = voice.speech.read  # A screen's Read aloud (Full text's from here).
        voice.speech.on_state.append(lambda item, state, why: screens.feed.spoken(
            item.entry, state, item.offset + spoken_to(item), why))
        screens.quiz_results = services
        screens.quiz_controls = QuizControls(services, screens.secrets)
        screens.modes = modes
        cameras.port = screens.port = attention.port = server.port
        server.pages = Routes(CameraPages(cameras, server.port, emit=emit, screens=screens),
                              ScreenPages(screens, server.port, emit=emit))
        server.mocks = AttentionPages(attention, server.port, emit=emit)
        screens.attention = attention  # A screen's Attention view (issue 335).
        remote = RemoteServer(store, screens, attention, server.port, emit=emit)  # Started and closed by the caller.
        screens.remote_host = remote.host
    except BaseException:
        store.close()
        raise
    return store, services, server, {"permissions": permissions, "behaviours": behaviours, "answers": answers,
                                    "providers": providers, "runner": runner, "seed": seed, "cameras": cameras,
                                    "screens": screens, "lights": lights, "attention": attention,
                                    "linked": linked, "voice": voice, "modes": modes, "kept": kept,
                                    "scene": scene, "tools": server.tools, "approvals": approvals,
                                    "remote": remote}
