import json


class Redactor:
    def __init__(self, secrets=()):
        self.secrets = sorted({value for value in secrets if value}, key=len, reverse=True)

    def text(self, value):
        for secret in self.secrets:
            value = value.replace(secret, "[REDACTED]")
        return value

    def value(self, value):
        if isinstance(value, str):
            return self.text(value)
        if isinstance(value, list):
            return [self.value(item) for item in value]
        if isinstance(value, dict):
            return {self.text(key): self.value(item) for key, item in value.items()}
        return value

    def stream(self):
        return StreamRedactor(self.secrets)


class StreamRedactor:
    def __init__(self, secrets):
        self.secrets = [secret.encode() for secret in secrets]
        self.pending = b""
        self.keep = max((len(secret) for secret in self.secrets), default=1) - 1

    def feed(self, data, final=False):
        self.pending += data
        stop = len(self.pending) if final else max(0, len(self.pending) - self.keep)
        output = bytearray()
        offset = 0
        while offset < stop:
            match = next((secret for secret in self.secrets
                          if self.pending.startswith(secret, offset)), None)
            if match:
                output.extend(b"[REDACTED]")
                offset += len(match)
            else:
                output.append(self.pending[offset])
                offset += 1
        self.pending = self.pending[offset:]
        return bytes(output)


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
