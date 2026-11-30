# Execution Task 04 — Core Engine Completion

## Implemented

- Fixed streaming RIFF/WAVE validation to continue parsing through the declared RIFF boundary after the `data` chunk. It now rejects malformed trailing chunks, trailing bytes that cannot form a complete chunk header, duplicate `fmt ` or `data` chunks, and incomplete chunk walks instead of treating an early `data` chunk as proof of a complete file.
- Added parity regressions covering legal post-data metadata, malformed post-data chunk bounds, and duplicate `data` chunks in both streaming and native WAV parsers.

## Changed files

- `src/engine/streamingIngest.ts`
- `src/workflow/WavNativeDecoder.test.ts`
- `docs/AVAPARDAZ/EXECUTION_TASK_04.md`

## Tests executed

| Command | Result |
| --- | --- |
| `node --import tsx --test src/workflow/WavNativeDecoder.test.ts src/engine/streamingIngest.memory.test.ts src/audio-engine/SharedRingBuffer.test.ts packages/audio-runtime/src/StreamingPlaybackPumpController.test.ts src/engine/peakPyramid.test.ts` | Passed: 20 tests, 0 failures. |
| `npm run typecheck` | Passed. |
| `git diff --check` | Passed. |

## Remaining blockers

- None identified for the implemented RIFF parser correction. Native release fixtures remain an environment-specific release qualification and are not required to validate this streaming-parser change.
