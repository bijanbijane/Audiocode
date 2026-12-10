/**
 * AC-02-014 — Package boundary decision for CEP / audio-runtime / backend.
 */

export const PACKAGE_BOUNDARY_DECISION = {
  findingId: 'AC-02-014',
  status: 'CLOSED_WITH_LIMIT' as const,
  workspaces: {
    backend: {
      path: 'backend/',
      npmWorkspace: true,
      reason: 'Independent Platform API (Fastify) with its own package.json.',
    },
    audioRuntime: {
      path: 'packages/audio-runtime/',
      npmWorkspace: false,
      reason:
        'Local audio/host integration package kept in-tree without a separate workspace to avoid split-version churn; built/consumed from the monorepo root TypeScript project.',
    },
    auditionCepPlugin: {
      path: 'packages/audition-cep-plugin/',
      npmWorkspace: false,
      reason:
        'Adobe CEP plugin is a host extension with its own installers/CSXS layout; not part of the npm workspaces graph. Build via packages/audition-cep-plugin scripts.',
    },
  },
  currentCommands: {
    rootTypecheck: 'npm run typecheck',
    rootUnitTests: 'npm run test:unit',
    backendDev: 'npm run --prefix backend dev',
    separationContract: 'npm run test:separation',
  },
  rationale:
    'Only `backend` is an npm workspace today. CEP and audio-runtime remain path packages with CLOSED_WITH_LIMIT — promoting them to workspaces is optional and not required for Studio correctness.',
} as const;
