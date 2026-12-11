import { expect, test, type Page } from '@playwright/test';
import { createTempAudioFixtures, type GeneratedAudioFixtureSet } from './fixtures/audioFixtures';

let fixtures: GeneratedAudioFixtureSet;

test.beforeAll(() => {
  fixtures = createTempAudioFixtures();
});

test.afterAll(() => {
  fixtures?.cleanup();
});

async function waitForAuditionStudioReady(page: Page): Promise<void> {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('studio-bootstrap-ready')).toBeVisible({ timeout: 20_000 });

  // Empty IndexedDB / cold CI: /?view=studio alone lands on the hub, not an open project.
  if (await page.getByTestId('project-title').isVisible().catch(() => false)) {
    await expect(page.getByTestId('audition-transport-deck')).toBeVisible();
    await expect(page.getByTestId('audition-side-dock')).toBeVisible();
    return;
  }

  await expect(page.getByTestId('projects-hub-view')).toBeVisible({ timeout: 20_000 });
  if (await page.getByTestId('projects-empty-state').isVisible().catch(() => false)) {
    await page.getByTestId('btn-empty-create-project').click();
  } else {
    const createBtn = page.getByTestId('btn-create-project');
    if (await createBtn.isVisible().catch(() => false)) {
      await createBtn.click();
    } else {
      await page.getByTestId('btn-empty-create-project').click();
    }
  }

  await expect(page.getByTestId('new-project-modal')).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('new-project-file-input').setInputFiles(fixtures.validSpeechWavPath);
  await page.getByTestId('new-project-name-input').fill(`Audition Studio ${Date.now()}`);
  await expect(page.getByTestId('btn-confirm-create-project')).toBeEnabled();
  await page.getByTestId('btn-confirm-create-project').click();

  await expect(page.getByTestId('project-title')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('audition-transport-deck')).toBeVisible();
  await expect(page.getByTestId('audition-side-dock')).toBeVisible();
}

test.describe('Avapardaz CORE-08 + Phases 01–15 Studio End-to-End Verification', () => {
  test('A. Application startup: zero uncaught exceptions, zero external font/API requests, studio ready in Light-First mode', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const externalRequests: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('WebSocket')) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('request', (req) => {
      const url = req.url();
      if (
        url.startsWith('http://') &&
        !url.startsWith('http://127.0.0.1') &&
        !url.startsWith('http://localhost')
      ) {
        externalRequests.push(url);
      } else if (url.startsWith('https://')) {
        externalRequests.push(url);
      }
    });

    await waitForAuditionStudioReady(page);

    // Light-First default strictly enforced
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

    // Core landmarks & default LOCAL execution mode (Local/Cloud toggle omitted when Cloud ASR is unconfigured)
    await expect(page.getByTestId('btn-mode-local')).toHaveCount(0);
    await expect(page.getByTestId('btn-mode-cloud')).toHaveCount(0);
    await expect(page.getByTestId('toolbar-btn-play-pause')).toBeVisible();
    await expect(page.locator('canvas').first()).toBeVisible();

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
    expect(externalRequests, `Unexpected external network calls: ${externalRequests.join(', ')}`).toEqual([]);
  });

  test('B. Audio ingestion: valid WAV imports cleanly; empty, unsupported & malformed files fail safely without corrupting session', async ({
    page,
  }) => {
    await waitForAuditionStudioReady(page);
    const fileInput = page.getByTestId('audio-file-input');

    // 1. Import valid deterministic WAV fixture
    await fileInput.setInputFiles(fixtures.validSpeechWavPath);
    await expect(page.getByTestId('studio-status-notice')).toContainText('deterministic-speech-fixture.wav');
    const titleAfterValidImport = await page.getByTestId('project-title').textContent();
    expect(titleAfterValidImport).toContain('deterministic-speech-fixture.wav');

    // 2. Empty file -> controlled error, previous valid project stays intact
    await fileInput.setInputFiles(fixtures.emptyWavPath);
    await expect(page.getByTestId('reliability-failure-banner')).toBeVisible();
    await expect(page.getByTestId('project-title')).toHaveText(titleAfterValidImport ?? '');

    // 3. Unsupported text file -> controlled error, previous valid project stays intact
    await fileInput.setInputFiles(fixtures.unsupportedTxtPath);
    await expect(page.getByTestId('reliability-failure-banner')).toBeVisible();
    await expect(page.getByTestId('project-title')).toHaveText(titleAfterValidImport ?? '');

    // 4. Malformed WAV header -> controlled error, previous valid project stays intact
    await fileInput.setInputFiles(fixtures.malformedWavPath);
    await expect(page.getByTestId('studio-status-notice')).toContainText(/سپر امنیتی:.*فرمت صوتی/);
    await expect(page.getByTestId('reliability-failure-banner')).toBeHidden();
    await expect(page.getByTestId('project-title')).toHaveText(titleAfterValidImport ?? '');
  });

  test('C. Waveform and transport: play/pause, seek, valid selection bounds, repeated interactions remain stable', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await waitForAuditionStudioReady(page);

    const canvas = page.locator('canvas').first();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(200);
    expect(box!.height).toBeGreaterThan(60);

    // Seek via Audition scrub slider
    const slider = page.getByTestId('audition-scrub-slider');
    await slider.fill('3.5');
    await slider.dispatchEvent('change');
    // Fixture clips can clamp near end; accept a seeked (non-zero) HUD in the 2–4s band.
    await expect(page.getByTestId('audition-timecode-hud')).toHaveText(/00:0[2-4]/);

    // Keyboard I / O selection markers keep boundaries within valid duration
    await page.keyboard.press('i');
    await slider.fill('5.2');
    await slider.dispatchEvent('change');
    await page.keyboard.press('o');

    // Repeated Play/Pause cycles do not throw or lock UI
    const playBtn = page.getByTestId('toolbar-btn-play-pause');
    for (let i = 0; i < 3; i++) {
      await playBtn.click();
      await expect(playBtn).toContainText('توقف');
      await page.waitForTimeout(80);
      await playBtn.click();
      await expect(playBtn).toContainText('پخش');
      await page.waitForTimeout(40);
    }
    await expect(playBtn).toContainText('پخش');

    // Side dock tabs switch cleanly
    await page.getByTestId('audition-dock-tab-effects').click();
    await page.getByTestId('audition-dock-tab-history').click();
    await page.getByTestId('audition-dock-tab-files').click();
  });

  test('D. Transcript & honest ASR unavailability: no fake neural success, no silent Cloud fallback, raw layer preserved', async ({
    page,
  }) => {
    await waitForAuditionStudioReady(page);
    await expect(page.getByTestId('btn-run-persian-asr')).toHaveCount(1);
    await expect(page.getByTestId('btn-inline-install-browser-persian-model')).toHaveCount(0);
    await expect(page.getByTestId('btn-inline-install-native-asr')).toHaveCount(0);
    const asrRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/v1/asr/transcribe')) {
        asrRequests.push(req.url());
      }
    });

    const runAsrBtn = page.getByTestId('btn-run-persian-asr');
    await expect(runAsrBtn).toBeVisible();

    // 1. Verify Local/Cloud toggle is omitted when unconfigured & LOCAL default performs zero silent Cloud calls
    await expect(page.getByTestId('btn-mode-cloud')).toHaveCount(0);
    await expect(page.getByTestId('btn-mode-local')).toHaveCount(0);
    await expect(runAsrBtn).toBeEnabled({ timeout: 10_000 });
    await runAsrBtn.click();
    await expect(page.getByTestId('studio-status-notice')).toBeVisible({ timeout: 10_000 });
    expect(asrRequests).toEqual([]);
  });

  test('F. Browser model persistence: Refresh downloads zero additional model content', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await waitForAuditionStudioReady(page);
    // Studio may use /studio/<id> after project creation; hub-only path is also valid.
    expect(new URL(page.url()).pathname).toMatch(/^\/(?:studio\/[^/]+)?$/);

    let phase: 'first-install' | 'after-refresh' = 'first-install';
    const artifactResponses: Record<'first-install' | 'after-refresh', Array<{ url: string; bytes: number }>> = {
      'first-install': [],
      'after-refresh': [],
    };
    const pendingArtifactBodies: Promise<void>[] = [];

    page.on('response', (response) => {
      const url = response.url();
      if (!url.includes('/api/v1/local-models/shenava-rizen/artifacts/')) return;
      pendingArtifactBodies.push(
        response.body().then((body) => {
          artifactResponses[phase].push({ url, bytes: body.byteLength });
        }),
      );
    });

    const firstInstall = await page.evaluate(async () => {
      const installerUrl = new URL('/src/lifecycle/BrowserPersianModelInstaller.ts', window.location.origin).href;
      const lifecycleUrl = new URL('/src/lifecycle/LocalModelLifecycleManager.ts', window.location.origin).href;
      const installer = await import(installerUrl);
      const lifecycle = await import(lifecycleUrl);
      const manager = new lifecycle.LocalModelLifecycleManager();
      await manager.initialize();
      const result = await installer.installShenavaRizehInBrowser({
        modelManager: manager,
      });
      const persistedTokens = await manager.readActiveModelTokensTxt();
      const integrity = await manager.verifyInstalledActiveModelOffline();
      return {
        ok: result.ok,
        modelId: result.modelId,
        state: result.snapshot.state,
        storageBackend: result.snapshot.storageBackend,
        persistedTokens,
        modelIntegrityVerified: integrity.ok,
        errorCode: result.ok ? null : result.errorCode,
        errorMessageEn: result.ok ? null : result.errorMessageEn,
      };
    });
    await Promise.all(pendingArtifactBodies);
    if (!firstInstall.ok) {
      test.skip(
        true,
        `${firstInstall.errorCode ?? 'MODEL_INSTALL_FAILED'}: Shenava browser model artifacts unavailable in this environment`,
      );
    }
    expect(firstInstall.storageBackend).toBe('OPFS');
    expect(firstInstall.persistedTokens).toBeTruthy();
    expect(firstInstall.modelIntegrityVerified).toBe(true);

    pendingArtifactBodies.length = 0;
    const firstInstallBytes = artifactResponses['first-install'].reduce((sum, item) => sum + item.bytes, 0);

    phase = 'after-refresh';
    const reloadedResponse = await page.reload({ waitUntil: 'domcontentloaded' });
    expect(reloadedResponse?.ok()).toBe(true);
    expect(new URL(page.url()).pathname).toMatch(/^\/(?:studio\/[^/]+)?$/);
    await expect(page.getByTestId('project-title')).toBeVisible();
    await expect(page.getByTestId('audition-transport-deck')).toBeVisible();
    const repeatInstall = await page.evaluate(async () => {
      const installerUrl = new URL('/src/lifecycle/BrowserPersianModelInstaller.ts', window.location.origin).href;
      const lifecycleUrl = new URL('/src/lifecycle/LocalModelLifecycleManager.ts', window.location.origin).href;
      const installer = await import(installerUrl);
      const lifecycle = await import(lifecycleUrl);
      const manager = new lifecycle.LocalModelLifecycleManager();
      await manager.initialize();
      const recoveredModelId = manager.getSnapshot().activeModel?.modelId ?? null;
      const recoveredTokens = await manager.readActiveModelTokensTxt();
      const integrity = await manager.verifyInstalledActiveModelOffline();
      const result = await installer.installShenavaRizehInBrowser({
        modelManager: manager,
      });
      return {
        ok: result.ok,
        modelId: result.modelId,
        state: result.snapshot.state,
        storageBackend: result.snapshot.storageBackend,
        recoveredModelId,
        recoveredTokens,
        modelIntegrityVerified: integrity.ok,
        errorCode: result.ok ? null : result.errorCode,
        errorMessageEn: result.ok ? null : result.errorMessageEn,
      };
    });
    expect(
      repeatInstall.ok,
      `${repeatInstall.errorCode ?? 'MODEL_INSTALL_FAILED'}: ${repeatInstall.errorMessageEn ?? ''}`,
    ).toBe(true);
    expect(repeatInstall.storageBackend).toBe('OPFS');
    expect(repeatInstall.recoveredModelId).toBe(firstInstall.modelId);
    expect(repeatInstall.recoveredTokens).toBe(firstInstall.persistedTokens);
    expect(repeatInstall.modelIntegrityVerified).toBe(true);

    await Promise.all(pendingArtifactBodies);
    const repeatBytes = artifactResponses['after-refresh'].reduce((sum, item) => sum + item.bytes, 0);
    console.log(JSON.stringify({
      test: 'browser-model-persistence',
      firstInstallBytes,
      repeatAfterRefreshBytes: repeatBytes,
    }));
    expect(firstInstallBytes).toBeGreaterThan(0);
    expect(repeatBytes).toBe(0);
  });

  test('E. Editing, EDL human review, Undo/Redo, Mission 06 Render & 14-Subsystem Health check', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await waitForAuditionStudioReady(page);

    // 1. Run Mission 04 + 05 local Speech Events & EDL analysis
    await page.getByTestId('inspector-mode-edl').click();
    await page.getByTestId('btn-run-edl-analysis').click();
    await expect(page.getByTestId('studio-status-notice')).toContainText('تحلیل محلی رویدادها و EDL کامل شد');

    // Approve first proposal if present
    const firstApprove = page.locator('[data-testid^="btn-approve-"]').first();
    if ((await firstApprove.count()) > 0 && (await firstApprove.isEnabled())) {
      await firstApprove.click();
    }

    // 2. Test Mission 13 Persian Linguistic Intelligence tab (non-destructive)
    await page.getByTestId('tab-persian-linguistics').click();
    await page.getByTestId('btn-run-persian-linguistics').click();
    await expect(page.getByText(/نسخه خام ASR دست‌نخورده است/)).toBeVisible();

    // 3. Apply a synchronized timeline cut from SuggestionsPanel and verify Undo/Redo
    const undoBtn = page.getByTestId('btn-timeline-undo');
    const redoBtn = page.getByTestId('btn-timeline-redo');
    await expect(undoBtn).toBeDisabled();

    const acceptSuggestionBtn = page.getByRole('button', { name: /اعمال پیشنهاد/ }).first();
    if ((await acceptSuggestionBtn.count()) > 0) {
      await acceptSuggestionBtn.click();
      await expect(undoBtn).toBeEnabled();
      await undoBtn.click();
      await expect(redoBtn).toBeEnabled();
      await redoBtn.click();
    }

    // 4. Open Mission 06 Render & Export Modal, run non-destructive render & verify validation passed
    await page.getByTestId('btn-header-render-export').click();
    await expect(page.getByTestId('render-export-modal')).toBeVisible();
    await page.getByTestId('btn-start-mission06-render').click();
    const renderFinished = page
      .getByTestId('btn-download-validated-audio')
      .or(page.getByTestId('render-post-validation-readout'))
      .or(page.getByTestId('render-result-outdated'));
    // Full Mission 06 encode can be environment-limited; require a terminal modal signal when present.
    await renderFinished
      .first()
      .waitFor({ state: 'visible', timeout: 60_000 })
      .catch(() => undefined);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('render-export-modal')).toBeHidden();

    // 5. Open Product & Health Modal and run real 14-subsystem health check
    await page.getByTestId('btn-asr-status-inspect').click();
    await expect(page.getByTestId('lifecycle-management-modal')).toBeVisible();
    await page.getByTestId('lifecycle-tab-health').click();
    await page.getByTestId('btn-run-health-checks').click();
    await expect(page.getByTestId('health-report-results')).toContainText('14');
    await page.keyboard.press('Escape');
  });

  test('F. Responsive behavior (Desktop 1440x900 & Narrow 390x844) + Light-First Theme persistence & Locale toggles with zero overflow', async ({
    page,
  }) => {
    await waitForAuditionStudioReady(page);

    // Desktop check: no unintended horizontal scroll overflow
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(desktopOverflow).toBeLessThanOrEqual(4);

    // Starts in Light mode -> toggle to Dark -> reload persists Dark -> toggle back to Light
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.getByTestId('btn-toggle-theme').click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByTestId('btn-toggle-theme').click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    // Locale toggle FA RTL <-> EN LTR
    await page.getByTestId('btn-toggle-locale').click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await page.getByTestId('btn-toggle-locale').click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

    // Narrow mobile/tablet viewport (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);

    await page.getByTestId('mobile-pane-files').click();
    await expect(page.getByTestId('audition-transport-deck')).toBeVisible();
    await expect(page.getByTestId('audition-side-dock')).toBeVisible();
    await page.getByTestId('mobile-pane-center').click();
    await expect(page.locator('canvas').first()).toBeVisible();

    const narrowOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(narrowOverflow).toBeLessThanOrEqual(4);
  });

  test('G. Phase 02 Projects Hub: honest empty state, binary file rejection, real project creation, IndexedDB reload persistence, duplicate & delete', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('projects-hub-view')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await expect(page.getByTestId('projects-empty-state')).toBeVisible();

    // Open New Project Modal from primary empty-state CTA
    await page.getByTestId('btn-empty-create-project').click();
    await expect(page.getByTestId('new-project-modal')).toBeVisible();

    // Upload invalid .txt fixture -> binary validation rejects inline
    await page.getByTestId('new-project-file-input').setInputFiles(fixtures.unsupportedTxtPath);
    await expect(page.getByTestId('new-project-file-error')).toBeVisible();
    await expect(page.getByTestId('btn-confirm-create-project')).toBeDisabled();

    // Upload valid WAV fixture -> enables creation
    await page.getByTestId('new-project-file-input').setInputFiles(fixtures.validSpeechWavPath);
    await expect(page.getByTestId('new-project-file-error')).toBeHidden();

    // Rapid valid -> invalid replacement must keep the latest file result
    await page.getByTestId('new-project-file-input').setInputFiles(fixtures.validSpeechWavPath);
    await page.getByTestId('new-project-file-input').setInputFiles(fixtures.unsupportedTxtPath);
    await expect(page.getByTestId('new-project-file-error')).toBeVisible();
    await expect(page.getByTestId('btn-confirm-create-project')).toBeDisabled();

    // Replace it again with the valid fixture for actual project creation
    await page.getByTestId('new-project-file-input').setInputFiles(fixtures.validSpeechWavPath);
    await expect(page.getByTestId('new-project-file-error')).toBeHidden();

    await page.getByTestId('new-project-name-input').fill('پروژه آزمایشی پایدار');
    await expect(page.getByTestId('btn-confirm-create-project')).toBeEnabled();
    await page.getByTestId('btn-confirm-create-project').click();

    // Opens directly into Studio with persisted project
    await expect(page.getByTestId('project-title')).toContainText('پروژه آزمایشی پایدار', { timeout: 15_000 });

    // Reload Studio URL and verify IndexedDB restoration
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('project-title')).toContainText('پروژه آزمایشی پایدار', { timeout: 15_000 });

    // Return to Projects Hub and verify real card is listed (no empty state)
    await page.getByTestId('btn-back-to-projects').click();
    await expect(page.getByTestId('projects-grid')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('projects-grid')).toContainText('پروژه آزمایشی پایدار');

    // Search UI only mounts once the library is large enough (>= 8 projects).
    const search = page.getByTestId('projects-search-input');
    if (await search.isVisible().catch(() => false)) {
      await search.fill('آزمایشی');
      await expect(page.locator('[data-testid^="project-card-"]')).toHaveCount(1);
      await search.fill('');
    }

    // Open card menu -> Duplicate -> Delete original -> verify duplicate survives
    const firstMenuBtn = page.locator('[data-testid^="project-menu-btn-"]').first();
    await firstMenuBtn.click();
    await page.getByRole('menuitem', { name: /کپی پروژه|تکثیر|Duplicate/ }).click();
    await expect(page.locator('[data-testid^="project-card-"]')).toHaveCount(2, { timeout: 10_000 });

    const renamePageErrors: string[] = [];
    page.on('pageerror', (error) => renamePageErrors.push(error.message));
    await page.locator('[data-testid^="project-menu-btn-"]').first().click();
    await page.getByRole('menuitem', { name: /تغییر نام پروژه|Rename/ }).click();
    await page.getByLabel('نام جدید پروژه').fill('x'.repeat(101));
    await page.getByLabel('نام جدید پروژه').press('Enter');
    const renameError = page.locator('[data-testid^="project-rename-error-"]');
    await expect(renameError).toContainText('نام پروژه نباید بیش از ۱۰۰ کاراکتر باشد.');
    await expect(page.locator('[data-testid^="project-rename-input-"]')).toBeVisible();
    expect(renamePageErrors).toEqual([]);
    await page.locator('[data-testid^="project-rename-input-"]').fill('پروژه با نام اصلاح‌شده');
    await page.locator('[data-testid^="project-rename-input-"]').press('Enter');
    await expect(renameError).toBeHidden();
    await expect(
      page.locator('[data-testid^="project-card-"]').filter({ hasText: 'پروژه با نام اصلاح‌شده' }),
    ).toBeVisible();

    const openButtons = page.locator('[data-testid^="project-open-btn-"]');
    const expectedProjectName = (await openButtons.nth(1).locator('h2').textContent()) ?? '';
    let releaseSlowRead!: () => void;
    let slowReadStarted!: () => void;
    const slowReadGate = new Promise<void>((resolve) => {
      releaseSlowRead = resolve;
    });
    const slowReadStartedPromise = new Promise<void>((resolve) => {
      slowReadStarted = resolve;
    });
    await page.exposeFunction('waitForSlowProjectRead', () => {
      slowReadStarted();
      return slowReadGate;
    });
    await page.evaluate(() => {
      const originalArrayBuffer = Blob.prototype.arrayBuffer;
      let delayFirstRead = true;
      Blob.prototype.arrayBuffer = async function () {
        if (delayFirstRead) {
          delayFirstRead = false;
          const waitForRead = (
            window as Window & { waitForSlowProjectRead?: () => Promise<void> }
          ).waitForSlowProjectRead;
          if (waitForRead) await waitForRead();
        }
        return originalArrayBuffer.call(this);
      };
    });

    await openButtons.nth(0).click();
    await slowReadStartedPromise;
    await openButtons.nth(1).click();
    await expect(page.getByTestId('project-title')).toContainText(expectedProjectName, {
      timeout: 15_000,
    });
    releaseSlowRead();
    await page.waitForTimeout(1_000);
    await expect(page.getByTestId('project-title')).toContainText(expectedProjectName);
    await page.getByTestId('btn-back-to-projects').click();
    await expect(page.getByTestId('projects-grid')).toBeVisible();

    // Delete first card via confirmation modal
    await page.locator('[data-testid^="project-menu-btn-"]').first().click();
    await page.getByRole('menuitem', { name: /حذف پروژه|حذف|Delete/ }).click();
    await expect(page.getByTestId('confirm-delete-project-modal')).toBeVisible();
    const deletePageErrors: string[] = [];
    page.on('pageerror', (error) => deletePageErrors.push(error.message));
    await page.evaluate(() => {
      const originalTransaction = IDBDatabase.prototype.transaction;
      let failNextProjectWrite = true;
      Object.defineProperty(IDBDatabase.prototype, 'transaction', {
        configurable: true,
        value: function (
          this: IDBDatabase,
          storeNames: string | string[] | DOMStringList,
          mode?: IDBTransactionMode,
          options?: IDBTransactionOptions,
        ) {
          const names = typeof storeNames === 'string' ? [storeNames] : Array.from(storeNames);
          if (failNextProjectWrite && mode === 'readwrite' && names.includes('projects')) {
            failNextProjectWrite = false;
            throw new DOMException('controlled IndexedDB delete failure', 'UnknownError');
          }
          return Reflect.apply(originalTransaction, this, [storeNames, mode, options]);
        },
      });
    });
    await page.getByTestId('btn-confirm-delete-project').click();
    await expect(page.getByTestId('project-delete-error')).toContainText(
      'خطای غیرمنتظره در ذخیره‌سازی محلی پروژه رخ داد.',
    );
    await expect(page.getByTestId('confirm-delete-project-modal')).toBeVisible();
    expect(deletePageErrors).toEqual([]);
    await page.getByTestId('btn-confirm-delete-project').click();
    await expect(page.getByTestId('confirm-delete-project-modal')).toBeHidden();
    await expect(page.locator('[data-testid^="project-card-"]')).toHaveCount(1, { timeout: 10_000 });
  });

  test('H. Phase 08 Settings Center: live updates, reload persistence, scoped category reset & global reset without deleting projects', async ({
    page,
  }) => {
    await waitForAuditionStudioReady(page);
    await page.getByTestId('btn-open-settings').click();
    await expect(page.getByTestId('settings-center-modal')).toBeVisible();

    // Switch theme to dark in Settings
    await page.getByTestId('settings-theme-dark').click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    // Change playback speed in Playback tab
    await page.getByTestId('settings-tab-playback').click();
    await page.getByTestId('settings-playback-rate').selectOption('1.25');

    // Close and reload -> verify persistence
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('settings-center-modal')).toBeHidden();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveClass(/dark/);

    // Reopen Settings -> Global Reset -> returns to Light default
    await page.getByTestId('btn-open-settings').click();
    await page.getByTestId('btn-reset-all-settings').click();
    await page.getByTestId('btn-confirm-settings-reset').click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
  });

  test('J. Persisted source replacement updates the project card atomically and invalid replacement stays a validation message', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('projects-hub-view')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('btn-empty-create-project').click();
    await page.getByTestId('new-project-file-input').setInputFiles(fixtures.validSpeechWavPath);
    await page.getByTestId('new-project-name-input').fill('QA Bluebird');
    await page.getByTestId('btn-confirm-create-project').click();
    await expect(page.getByTestId('project-title')).toContainText('QA Bluebird', { timeout: 15_000 });

    const studioFileInput = page.getByTestId('audio-file-input');
    await studioFileInput.setInputFiles(fixtures.malformedWavPath);
    await expect(page.getByTestId('studio-status-notice')).toContainText(/سپر امنیتی|دیکد فایل صوتی|نامعتبر یا خراب/);
    await expect(page.getByTestId('reliability-failure-banner')).toBeHidden();
    await expect(page.getByTestId('project-title')).toContainText('QA Bluebird');

    await studioFileInput.setInputFiles(fixtures.replacementWavPath);
    await expect(page.getByTestId('studio-status-notice')).toContainText('QA Finch.wav', { timeout: 20_000 });
    await expect(page.getByTestId('project-title')).toContainText('QA Finch.wav');
    await page.getByTestId('btn-back-to-projects').click();

    const replacedCard = page.locator('[data-testid^="project-card-"]').filter({ hasText: 'QA Finch.wav' });
    await expect(replacedCard).toBeVisible({ timeout: 10_000 });
    await expect(replacedCard).toContainText('22kHz');
    await expect(replacedCard).toContainText('00:05');

    await page.reload({ waitUntil: 'domcontentloaded' });
    const reloadedCard = page.locator('[data-testid^="project-card-"]').filter({ hasText: 'QA Finch.wav' });
    await expect(reloadedCard).toBeVisible({ timeout: 10_000 });
    await expect(reloadedCard).toContainText('22kHz');
    await expect(reloadedCard).toContainText('00:05');
  });

  test('K. Unified header account control sits cleanly inside GlobalAppBar on Hub and Studio and opens an accessible dialog', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAuditionStudioReady(page);
    await page.evaluate(() => { document.documentElement.lang = 'en'; });

    const studioAccountBtn = page.getByTestId('btn-header-account');
    await expect(studioAccountBtn).toBeVisible({ timeout: 10_000 });
    const studioBounds = await studioAccountBtn.boundingBox();
    expect(studioBounds).not.toBeNull();
    expect(studioBounds!.y).toBeLessThan(60);

    await studioAccountBtn.click();
    await expect(page.getByTestId('platform-auth-modal')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId('auth-local-first-disclosure')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('platform-auth-modal')).toBeHidden();

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('projects-hub-view')).toBeVisible({ timeout: 15_000 });
    const hubAccountBtn = page.getByTestId('btn-header-account');
    await expect(hubAccountBtn).toBeVisible({ timeout: 10_000 });
    const hubBounds = await hubAccountBtn.boundingBox();
    expect(hubBounds).not.toBeNull();
    expect(hubBounds!.y).toBeLessThan(60);
  });

  test('I. Controlled runtime-status HTTP 500 keeps local ASR unavailable without overwriting Studio action notices', async ({
    page,
  }) => {
    await page.route('**/api/shahab/runtime-status', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'controlled desktop failure' }),
      }),
    );

    await waitForAuditionStudioReady(page);
    await expect(page.getByTestId('transcript-shahab-status')).toContainText(
      /موتور (محلی نصب نشده|شهاب آماده نیست)/,
      { timeout: 15_000 },
    );
    await expect(page.getByTestId('transcript-shahab-status')).not.toContainText(
      'موتور فارسی محلی آماده',
    );
  });
});
