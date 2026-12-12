import asyncio
import ipaddress
import hashlib
import os
import ssl
import uuid
from contextlib import suppress
from urllib.parse import urlsplit

from .contracts import strict_json, read_credential
from .privacy import canonical


class ProviderError(RuntimeError):
    def __init__(self, message, *, code=None, status=None):
        super().__init__(message)
        self.code, self.status = code, status


class LocalProvider:
    def __init__(self, config):
        self.config = config

    async def complete(self, body, on_dispatch=None):
        self.last_finish_reason = None
        response = await self.json_request("POST", "/chat/completions", body, on_dispatch)
        try:
            choices = response.get("choices")
            if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
                raise ProviderError("Local provider response has no usable choice")
            incoming = choices[0].get("message")
            if not isinstance(incoming, dict):
                raise ProviderError("Local provider response choice has no usable message")
            finish = choices[0].get("finish_reason")
            self.last_finish_reason = finish if isinstance(finish, str) else None
            message = {"role": "assistant", "content": incoming.get("content")}
            if incoming.get("tool_calls"):
                message["tool_calls"] = [{
                    "id": call.get("id") or str(uuid.uuid4()), "type": "function",
                    "function": {"name": call["function"]["name"],
                                 "arguments": call["function"]["arguments"]
                                 if isinstance(call["function"]["arguments"], str)
                                 else canonical(call["function"]["arguments"])},
                } for call in incoming["tool_calls"]]
            return message, response.get("usage", {})
        except (ValueError, KeyError, TypeError, IndexError) as error:
            raise ProviderError("Invalid local provider completion") from error

    async def json_request(self, method, suffix, body=None, on_dispatch=None, *, root=False):
        url = urlsplit(self.config["base_url"])
        port = url.port or (443 if url.scheme == "https" else 80)
        addresses = await asyncio.get_running_loop().getaddrinfo(url.hostname, port)
        if not addresses or any(not (ipaddress.ip_address(item[4][0]).is_private
                                     or ipaddress.ip_address(item[4][0]).is_loopback)
                                for item in addresses):
            raise ProviderError("Inference endpoint must resolve to local/private addresses")
        writer = None
        try:
            async with asyncio.timeout(self.config["timeout_seconds"]):
                reader, writer = await asyncio.open_connection(
                    url.hostname, port, ssl=ssl.create_default_context() if url.scheme == "https" else None)
                data = canonical(body).encode() if body is not None else b""
                path = ("" if root else url.path.rstrip("/")) + suffix
                host = f"[{url.hostname}]" if ":" in url.hostname else url.hostname
                headers = [f"{method} {path} HTTP/1.1", f"Host: {host}:{port}",
                           "Content-Type: application/json", "Accept: application/json",
                           "Accept-Encoding: identity", "Connection: close",
                           f"Content-Length: {len(data)}"]
                token = read_credential(self.config)
                if token:
                    if "\r" in token or "\n" in token:
                        raise ProviderError("Invalid configured credential")
                    headers.append("Authorization: Bearer " + token)
                writer.write(("\r\n".join(headers) + "\r\n\r\n").encode() + data)
                await writer.drain()
                if on_dispatch:
                    await on_dispatch(hashlib.sha256(data).hexdigest())
                status_line = (await reader.readline()).decode("latin1")
                try:
                    status = int(status_line.split()[1])
                except (IndexError, ValueError):
                    raise ProviderError("Invalid local provider HTTP response") from None
                response_headers = {}
                while True:
                    line = await reader.readline()
                    if line in (b"\r\n", b"\n", b""):
                        break
                    key, value = line.decode("latin1").split(":", 1)
                    response_headers[key.lower()] = value.strip()
                limit = self.config["max_response_bytes"]
                output = bytearray()
                if response_headers.get("transfer-encoding", "").lower() == "chunked":
                    while True:
                        size = int((await reader.readline()).split(b";", 1)[0].strip(), 16)
                        if size == 0:
                            break
                        if limit is not None and len(output) + size > limit:
                            raise ProviderError("Local provider response exceeds configured byte budget")
                        output.extend(await reader.readexactly(size))
                        if await reader.readexactly(2) != b"\r\n":
                            raise ProviderError("Invalid HTTP chunk boundary")
                elif "content-length" in response_headers:
                    size = int(response_headers["content-length"])
                    if size < 0 or (limit is not None and size > limit):
                        raise ProviderError("Local provider response exceeds configured byte budget")
                    output.extend(await reader.readexactly(size))
                else:
                    while chunk := await reader.read(65536 if limit is None else min(65536, limit + 1 - len(output))):
                        output.extend(chunk)
                        if limit is not None and len(output) > limit:
                            raise ProviderError("Local provider response exceeds configured byte budget")
                if status != 200:
                    diagnostic = ""
                    known_code = None
                    try:
                        details = strict_json(output.decode()).get("error", {})
                        code = details.get("code")
                        if status == 400 and isinstance(details.get("message"), str) and details["message"].startswith("request exceeds the context window:"):
                            code = "context_length_exceeded"
                        if code in ("structured_output_failed", "context_length_exceeded", "model_not_found"):
                            known_code = code
                            diagnostic = " (" + code + ")"
                    except (ValueError, AttributeError):
                        pass
                    raise ProviderError(f"Local provider returned HTTP {status}" + diagnostic, code=known_code, status=status)
                response = strict_json(output.decode())
                if not isinstance(response, dict):
                    raise ProviderError("Local provider response is not a JSON object")
                return response
        except TimeoutError:
            raise ProviderError("Local provider request timed out", code="timeout") from None
        except (OSError, ValueError, KeyError, IndexError, asyncio.IncompleteReadError) as error:
            raise ProviderError("Invalid or interrupted local provider response") from error
        finally:
            if writer:
                writer.close()
                with suppress(OSError, asyncio.CancelledError):
                    await writer.wait_closed()
