# OpenCode Kokoro TTS Plugin

Reads OpenCode assistant responses aloud through an existing Kokoro-FastAPI server. The plugin only talks HTTP to `POST /v1/audio/speech`; it never starts a Kokoro server, downloads a model, or creates a Python backend.

## Requirements

- OpenCode with plugin support (tested with OpenCode 1.19.3).
- A running Kokoro-FastAPI server, default `http://localhost:8880`.
- `mpv` on `PATH` for audio playback. Set `player` to an absolute path if it is not on `PATH`.
- Node.js 22+ only for local typecheck/tests. OpenCode runs the TypeScript plugin directly.

If `mpv` is missing, TTS is skipped with a warning and OpenCode continues normally.

## Install globally

Copy or clone this directory anywhere, then point OpenCode at it from your global config (`~/.config/opencode/opencode.jsonc` on Linux/macOS). This loads the plugin in every OpenCode instance for your user:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": [
    [
      "/absolute/path/to/opencode-kokoro-tts",
      {
        "kokoroTts": {
          "enabled": true,
          "apiUrl": "http://localhost:8880/v1/audio/speech",
          "model": "kokoro",
          "voice": "af_heart",
          "responseFormat": "mp3",
          "player": "mpv",
          "streaming": true,
          "readCodeBlocks": false,
          "interruptOnNewResponse": true,
          "speed": 1
        }
      }
    ]
  ]
}
```

To scope it to one project instead, put the same `plugin` entry in that project's `.opencode/opencode.json`.

For OpenCode builds using the newer `plugins` config key:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-kokoro-tts",
      "options": {
        "kokoroTts": {
          "voice": "af_heart",
          "streaming": true
        }
      }
    }
  ]
}
```

Both forms are supported by the same plugin entry. Options can also be passed flat, without the `kokoroTts` wrapper.

Verify loading:

```sh
opencode debug config
```

You should see the plugin path and a `tts` command in the resolved config.

## Configuration

All options are optional. Defaults:

| Option | Default | Purpose |
| --- | --- | --- |
| `enabled` | `true` | Enable/disable TTS |
| `apiUrl` | `http://localhost:8880/v1/audio/speech` | Kokoro speech endpoint |
| `model` | `kokoro` | Kokoro model name |
| `voice` | `af_heart` | Kokoro voice |
| `responseFormat` | `mp3` | `mp3`, `wav`, `opus`, `flac`, `aac`, or `pcm` |
| `player` | `mpv` | Player executable |
| `playerArgs` | `[]` | Extra player arguments |
| `streaming` | `true` | Sentence-by-sentence playback |
| `readCodeBlocks` | `false` | Read fenced/inline code when true |
| `interruptOnNewResponse` | `true` | Stop current audio when a new assistant message starts |
| `speed` | `1` | Kokoro speed, clamped to `0.25`–`4` |
| `apiKey` | unset | Bearer token if your server requires one |
| `extraBody` | `{}` | Extra JSON fields sent to Kokoro |
| `requestTimeoutMs` | `30000` | Per-sentence HTTP timeout |
| `minChunkChars` | `40` | Minimum text before flushing a sentence |
| `maxChunkChars` | `300` | Maximum text before forcing a split |
| `generationConcurrency` | `2` | Parallel Kokoro requests while preserving playback order |
| `verbose` | `false` | Debug logging |

Changing options reloads/restarts the plugin with OpenCode.

## Controls

```text
/tts on
/tts off
/tts stop
/tts replay
/tts voice af_bella
/tts speed 1.15
/tts pause
/tts resume
/tts status
```

TTS is enabled by default; `/tts on` is only needed after `/tts off` in the current process. On OpenCode 1.19.3, any custom command still starts one extra assistant turn. The TTS action is already applied, so press `Esc` to cancel that turn. On newer versions the command is registered as a native plugin command.

Pause/resume uses mpv's JSON IPC socket. If no mpv process is active, the command reports that mpv is unavailable.

## Voices

List voices from your running server:

```sh
curl -fsS http://localhost:8880/v1/audio/voices
```

Use any returned `id` in config or with `/tts voice <id>`. Kokoro-FastAPI also supports combined voices such as `af_bella+af_sky`; pass them as a string value.

## Architecture

```text
src/
├── index.ts          V1/V2 plugin entry, event subscription, commands
├── config.ts         option parsing and defaults
├── tts-controller.ts assistant detection, dedupe, streaming lifecycle
├── text-processor.ts markdown/HTML/code cleanup and chunking
├── sentence-buffer.ts incremental sentence detection
├── kokoro-client.ts  HTTP POST to existing Kokoro-FastAPI
├── audio-queue.ts    ordered generation/playback queue and interrupts
├── audio-player.ts   mpv process, IPC pause/resume, temp file cleanup
└── logger.ts         logging
```

Flow: OpenCode events are filtered to assistant text parts, markdown is cleaned, completed sentences are buffered, each sentence is sent to Kokoro with `stream: false`, and the resulting audio is placed in an ordered queue. Playback starts as soon as the first audio file is ready while later sentences continue generating. User messages, tool parts, reasoning, synthetic parts, and code blocks are ignored by default.

Temporary audio files are written to the OS temp directory with `0600` permissions and removed after playback or interruption.

## Testing

Run unit tests and typecheck:

```sh
npm install
npm run typecheck
npm test
```

Check your already-running Kokoro server:

```sh
npm run tts:health
curl -fsS -X POST http://localhost:8880/v1/audio/speech \
  -H 'Content-Type: application/json' \
  -d '{"model":"kokoro","input":"Hello from OpenCode.","voice":"af_heart","response_format":"mp3","speed":1,"stream":false}' \
  -o /tmp/kokoro-test.mp3
file /tmp/kokoro-test.mp3
```

To exercise the plugin's HTTP and queue without audible playback, temporarily set `"player": "/bin/true"` in the plugin options. Audio files will still be generated and cleaned up.

For an end-to-end check with mpv installed:

1. Start OpenCode in a project that loads this plugin.
2. Run `/tts voice af_heart`, then `/tts speed 1`.
3. Ask the assistant a question. Speech should begin before the full response finishes.
4. Run `/tts stop`, `/tts replay`, `/tts pause`, and `/tts resume` to verify controls.

## Platform notes

- Linux: mpv needs PulseAudio, PipeWire, or ALSA access from the OpenCode process.
- macOS: mpv works with the default CoreAudio output.
- Windows: mpv IPC uses a named pipe; `player` may be an absolute path such as `C:\\Tools\\mpv.exe`.
- If Kokoro returns a non-audio response or HTTP error, the sentence is skipped and OpenCode is unaffected.

## License

MIT
