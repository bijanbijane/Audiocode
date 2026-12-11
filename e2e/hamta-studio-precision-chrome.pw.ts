/**
 * Studio chrome smoke for HAMTA precision surfaces.
 * Does not claim word-level accuracy without CTC; verifies wiring/testids exist
 * and transcript word chrome attributes remain honest when tokens are present.
 */
import { expect, test, type Page } from '@playwright/test';

async function waitForAuditionStudioReady(page: Page): Promise<void> {
  await page.goto('/?view=studio', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('project-title')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('audition-transport-deck')).toBeVisible();
}

test.describe('HAMTA Studio precision chrome', () => {
  test('Studio mounts transcript stream and primary next-step CTA without claiming word timestamps', async ({
    page,
  }) => {
    await waitForAuditionStudioReady(page);

    await expect(page.getByTestId('transcript-word-stream')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('btn-run-persian-asr')).toBeVisible();

    // Honesty banner appears only after a HAMTA session notice is set.
    await expect(page.getByTestId('hamta-session-honesty-banner')).toHaveCount(0);

    // Inject a timed token into the live React tree is not supported; verify
    // capability copy remains available via module import for product honesty.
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
    await waitForAuditionStudioReady(page);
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
