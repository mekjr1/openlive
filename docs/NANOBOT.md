# Nanobot integration

OpenLive can use Nanobot as its agent brain while keeping microphone capture,
speech recognition, camera/screen capture, and speech synthesis on the desktop.
Nanobot owns the model choice, session memory, workspace, and tool execution.

## Start the Nanobot API

Use the matching
[`mekjr1/nanobot` integration branch](https://github.com/mekjr1/nanobot/tree/feat/openlive-integration),
then start its OpenAI-compatible API:

```bash
nanobot serve
```

The default base URL is:

```text
http://127.0.0.1:8900/v1
```

Do not point OpenLive at Nanobot's WebUI port (`8765`) or gateway health port
(`18790`).

## Connect OpenLive

1. Open **Settings → Models**.
2. Select **Nanobot**.
3. Enter the API base URL.
4. Enter an API key when the endpoint requires one.
5. Select the model returned by Nanobot and start a call.

For a Nanobot instance on another machine, either expose `nanobot serve` through
TLS with `api.apiKey`, or keep it loopback-only and create an SSH tunnel:

```bash
ssh -N -L 8900:127.0.0.1:8900 box2
```

Then configure OpenLive with `http://127.0.0.1:8900/v1`.

Interactive login redirects such as an Authentik browser flow are not suitable
for the API connection. Use Nanobot's bearer API key or an SSH tunnel.

## Runtime contract

- OpenLive sends one user turn per request, including base64 camera/screen images.
- The OpenLive conversation ID becomes Nanobot's `session_id`.
- Nanobot streams the final response as OpenAI-compatible SSE.
- Nanobot manages conversation history and executes its own tools.
- OpenLive does not resend its system prompt, history, or provider-side tools.

This keeps the two agent loops from duplicating context or executing a request
twice. OpenLive's local transcript and voice interruption still work, but Nanobot
tool calls do not currently appear as OpenLive tool cards or permission prompts.
