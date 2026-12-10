# App.tsx State Ownership Inventory (AC-02-002)

`src/App.tsx` remains the React composition root. Engine orchestration is moving into `src/studio/*` and `src/workflow/*`.

| Concern | Owner module | Still wired from App? |
|---|---|---|
| Local ASR run + HAMTA align | `src/studio/runStudioLocalAsr.ts`, `applyHamtaToAsrTokens.ts`, `UnifiedLocalAsrWorkflowService` | Yes (UI triggers) |
| HAMTA forced alignment UI | `src/studio/applyHamtaToAsrTokens.ts` + workflow controller | Yes |
| Project persistence / IndexedDB | `src/projects/projectLibraryStore.ts` | Yes (autosave/UI) |
| Playback / transport | audio engine hooks + App transport refs | Yes (UI) |
| Export / EDL | workflow export paths | Yes (UI) |
| Pure React UI state (selection, panels, notices) | App.tsx | Intentionally remains |

**Definition of done note:** engine ASR/HAMTA paths are not implemented inside App; App only composes and wires.
