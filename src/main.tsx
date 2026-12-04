import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { StudioRootBootstrapper } from './ui/bootstrap/StudioRootBootstrapper.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { PlatformAuthShell } from './platform/PlatformAuthShell.tsx';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <ErrorBoundary>
        <PlatformAuthShell>
          <StudioRootBootstrapper desktopStudioElement={<App />} />
        </PlatformAuthShell>
      </ErrorBoundary>
    </StrictMode>,
  );
}
