"""One bounded connection probe shared by every model-management surface.

The administrator catalog and a user's personal catalog must test a draft the
same way chat will build it: the same ``runtime_config()``, the same reasoning
contract and the same :func:`create_chat_model`. Keeping the probe here means a
new scope cannot grow a second construction path.
"""

from __future__ import annotations

import asyncio
from contextlib import aclosing

from langchain_core.messages import HumanMessage

from deerflow.config.app_config import AppConfig
from deerflow.config.managed_models import ManagedModel, ManagedModelInputError
from deerflow.config.model_config import ModelConfig
from deerflow.models.factory import create_chat_model
from deerflow.models.reasoning import resolve_reasoning_contract

PROBE_TOOL = {
    "type": "function",
    "function": {
        "name": "connection_check",
        "description": "Check the connection",
        "parameters": {"type": "object", "properties": {}},
    },
}


def build_probe_model(profile: ManagedModel):
    """Build the probe with exactly the resolution, transforms and factory chat uses."""
    return _probe_model(profile.runtime_config(), provider=profile.provider)


def build_probe_model_from_config(config: ModelConfig):
    """Probe a profile that already carries its wire settings (a YAML model).

    A ``config.yaml`` model names its adapter and body parameters itself, so
    nothing is derived from a managed provider preset here — the probe builds
    the same class chat builds, which is what makes the answer meaningful.
    """
    return _probe_model(config, provider=None)


def _probe_model(config: ModelConfig, *, provider: str | None):
    contract = resolve_reasoning_contract(config)
    # Required-thinking models cannot accept forced tool selection. Keep the
    # bounded probe honest: auto selection may report tool_call_missing.
    required = contract.thinking_required
    # For an unrecognized model on a third-party preset, tool_choice forcing is
    # not a verified capability. Use auto instead of inventing a contract.
    force_tool = not required and ((provider in {"openai-compatible", "openai", "anthropic"}) or config.when_thinking_disabled is not None)
    app_config = AppConfig.model_validate({"models": [config], "sandbox": {"use": "deerflow.sandbox.local:LocalSandboxProvider"}})
    model = create_chat_model(
        name=config.name,
        app_config=app_config,
        thinking_enabled=False,
        attach_tracing=False,
        model_overrides={"timeout": 15, "max_retries": 0, "max_tokens": 2048 if required else 32},
    )
    return model.bind_tools([PROBE_TOOL], tool_choice="connection_check" if force_tool else "auto")


async def run_probe(profile: ManagedModel) -> dict:
    """Send a bounded streaming tool-call probe without saving the profile."""
    return await _run_probe(build_probe_model, profile)


async def run_config_probe(config: ModelConfig) -> dict:
    """The same bounded probe for a ``config.yaml`` model and its console edits."""
    return await _run_probe(build_probe_model_from_config, config)


async def _run_probe(build, target) -> dict:
    try:
        response = None
        size = 0
        chunks = 0
        async with asyncio.timeout(20):
            probe = await asyncio.to_thread(build, target)
            async with aclosing(probe.astream([HumanMessage(content="Call connection_check.")], config={"callbacks": []})) as stream:
                async for chunk in stream:
                    size += len(str(chunk.content)) + len(str(chunk.tool_call_chunks)) + len(str(chunk.additional_kwargs))
                    chunks += 1
                    if size > 16384 or chunks > 256:
                        return {"ok": False, "message": "response_limit"}
                    response = chunk if response is None else response + chunk
        if response is None or not any(call["name"] == "connection_check" and call["args"] == {} for call in response.tool_calls):
            return {"ok": False, "message": "tool_call_missing"}
        return {"ok": True, "message": "success"}
    except ManagedModelInputError:
        return {"ok": False, "message": "missing_api_key"}
    except Exception as exc:
        # Provider exception strings may contain keys, URLs or response bodies.
        return {"ok": False, "message": "authentication_failed" if getattr(exc, "status_code", None) in (401, 403) else "connection_failed"}
