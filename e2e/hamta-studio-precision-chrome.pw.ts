/**
 * Studio chrome smoke for HAMTA precision surfaces.
 * Opens/creates a real project (with audio fixture), then verifies honesty wiring.
 */
import { expect, test, type Page } from '@playwright/test';
import { createTempAudioFixtures, type GeneratedAudioFixtureSet } from './fixtures/audioFixtures';

let fixtures: GeneratedAudioFixtureSet;

test.beforeAll(() => {
  fixtures = createTempAudioFixtures();
});

test.afterAll(() => {
  fixtures?.cleanup();
});

async function openStudioWithProject(page: Page): Promise<void> {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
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
  await page.getByTestId('new-project-name-input').fill(`HAMTA Precision ${Date.now()}`);
  await expect(page.getByTestId('btn-confirm-create-project')).toBeEnabled();
  await page.getByTestId('btn-confirm-create-project').click();

  await expect(page.getByTestId('project-title')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('audition-transport-deck')).toBeVisible({ timeout: 15_000 });
}

test.describe('HAMTA Studio precision chrome', () => {
  test('Studio opens with transcript chrome and keeps word-timestamp claim false', async ({
    page,
  }) => {
    await openStudioWithProject(page);
    await expect(page.getByTestId('transcript-word-stream')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('btn-run-persian-asr')).toBeVisible();
    await expect(page.getByTestId('hamta-session-honesty-banner')).toHaveCount(0);

    const capability = await page.evaluate(async () => {
      const url = new URL('/src/product/WordAlignmentCapability.ts', window.location.origin).href;
      const mod = await import(url);
      return {
        supportsWordTimestamps: mod.WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps,
        productionGranularity: mod.WORD_ALIGNMENT_CAPABILITY.productionGranularity,
      };
    });
    expect(capability.supportsWordTimestamps).toBe(false);
    expect(capability.productionGranularity).toBe('SEGMENT_LEVEL');
  });

  test('Session honesty helper distinguishes WORD_LEVEL vs SEGMENT_LEVEL in browser', async ({
    page,
  }) => {
    await openStudioWithProject(page);
    const notices = await page.evaluate(async () => {
      const url = new URL('/src/studio/hamtaSessionHonesty.ts', window.location.origin).href;
      const mod = await import(url);
      const word = mod.buildHamtaSessionStatusNotice({
        isFa: false,
        effectiveGranularity: 'WORD_LEVEL',
        tokens: [
          {
            id: 'w1',
            trackId: 't1',
            speakerName: 'Speaker',
            originalText: 'hello',
            normalizedText: 'hello',
            displayText: 'hello',
            range: { startFlicks: 0, endFlicks: 1000 },
            confidence: 0.9,
            timingValid: true,
            alignmentSource: 'ForcedAlignment',
          },
        ],
        hadCtcEvidence: true,
      });
      const segment = mod.buildHamtaSessionStatusNotice({
        isFa: false,
        effectiveGranularity: 'SEGMENT_LEVEL',
        tokens: [],
        hadCtcEvidence: false,
      });
      return { word, segment };
    });
    expect(notices.word.toLowerCase()).toContain('word-level');
    expect(notices.segment.toLowerCase()).toMatch(/segment-level|unavailable/);
  });
});
