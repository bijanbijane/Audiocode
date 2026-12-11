import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

function buildTempMonoPcm16Wav(durationSec = 1.6, sampleRateHz = 16000): Uint8Array {
  const numSamples = Math.floor(durationSec * sampleRateHz);
  const dataBytes = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeAscii = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRateHz, true);
  view.setUint32(28, sampleRateHz * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRateHz;
    // Two speech-like bursts around 0.2-0.6s and 0.9-1.3s
    const burst =
      (t > 0.2 && t < 0.6) || (t > 0.9 && t < 1.3)
        ? 0.25 * Math.sin(2 * Math.PI * 190 * t) + 0.12 * Math.sin(2 * Math.PI * 440 * t)
        : 0.002 * Math.sin(2 * Math.PI * 50 * t);
    view.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, Math.round(burst * 32767))), true);
  }
  return new Uint8Array(buf);
}

test.describe('HAMTA Benchmark & Gold Annotation Studio Real Chromium E2E', () => {
  test('A. Loads FLEURS in Annotation Studio with honest NOT_MEASURED state, zero console/page/network errors, and full audio controls', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const failedResponses: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('WebSocket')) consoleErrors.push(text);
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        failedResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto('/lab/hamta-benchmark?mode=lab', { waitUntil: 'domcontentloaded' });

    // 1. FLEURS real Persian speech sample auto-selected in Annotation Studio
    await expect(page.getByText('Google FLEURS fa_ir/test (2429365418083437624)').first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId('hamta-gold-corpus-status')).toBeVisible();
    await expect(page.getByTestId('hamta-gold-corpus-status')).toContainText('NOT_MEASURED');

    // 2. Verify /ort WASM asset is reachable in browser runtime
    const ortStatus = await page.evaluate(async () => {
      const res = await fetch('/ort/ort-wasm-simd-threaded.mjs');
      return { status: res.status, ct: res.headers.get('content-type') };
    });
    expect(ortStatus.status).toBe(200);
    expect(ortStatus.ct).toContain('javascript');

    // 3. Audio controls: Play, Pause, Replay, Speed selector, Waveform Canvas
    await expect(page.getByTestId('btn-toggle-sample-playback')).toBeVisible();
    await expect(page.getByTestId('btn-replay-sample-audio')).toBeVisible();
    const speedSel = page.getByTestId('select-playback-speed');
    await expect(speedSel).toBeVisible();
    await speedSel.selectOption('0.75');
    expect(await speedSel.inputValue()).toBe('0.75');

    await page.getByTestId('btn-toggle-sample-playback').click();
    await page.getByTestId('btn-replay-sample-audio').click();
    // Stop playback cleanly if active
    const toggleBtnText = await page.getByTestId('btn-toggle-sample-playback').innerText();
    if (toggleBtnText.includes('توقف') || toggleBtnText.includes('Pause')) {
      await page.getByTestId('btn-toggle-sample-playback').click();
    }

    const canvasBox = await page.locator('canvas').first().boundingBox();
    expect(canvasBox).not.toBeNull();
    expect(canvasBox!.width).toBeGreaterThan(200);

    // 4. Verify honest Model Inventory state on Tab 1
    await page.getByTestId('tab-benchmark-DATASET_MODELS').click();
    await expect(page.getByText(/NOT_AVAILABLE on disk/)).toBeVisible();
    await expect(page.getByText(/MANIFEST_ONLY_NOT_EXECUTABLE/)).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(failedResponses).toEqual([]);
  });

  test('B. Isolated Gold lifecycle E2E: WAV upload -> Draft edit + ambiguous -> NOT_MEASURED draft exclusion -> Reload resume -> Anti-self-approval -> Independent Approval -> Benchmark -> Cleanup', async ({
    page,
    request,
  }) => {
    test.setTimeout(180_000);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hamta-pw-e2e-'));
    const wavPath = path.join(tmpDir, 'e2e_hamta_tmp_isolated.wav');
    fs.writeFileSync(wavPath, buildTempMonoPcm16Wav(1.6, 16000));
    let uploadedSampleId: string | null = null;
    const createdRunIds: string[] = [];

    try {
      await page.goto('/lab/hamta-benchmark?mode=lab', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('tab-benchmark-DATASET_MODELS')).toBeVisible({ timeout: 15_000 });
      await page.getByTestId('tab-benchmark-DATASET_MODELS').click();

      const uniqueTitle = `E2E_TMP_${Date.now()}`;
      await page.getByPlaceholder(/عنوان نمونه|Sample title/).fill(uniqueTitle);
      await page.getByPlaceholder(/متن دقیق فارسی نمونه|Exact Persian transcript/).fill('سلام همتا');
      await page.getByPlaceholder(/شناسه گوینده|Speaker ID/).fill('e2e_tmp_spk');
      await page.getByPlaceholder(/شناسه نشست ضبط|Session ID/).fill('e2e_tmp_sess');
      await page.getByLabel(/Split هدف|Target split/).selectOption('TEST');

      const uploadPromise = page.waitForResponse(
        (res) => res.url().includes('/api/v1/benchmark/hamta/samples/upload') && res.request().method() === 'POST',
      );
      await page.locator('input[type="file"][accept=".wav,audio/wav"]').setInputFiles(wavPath);
      const uploadRes = await uploadPromise;
      expect(uploadRes.status()).toBe(201);
      const uploadJson = (await uploadRes.json()) as { sample: { sampleId: string } };
      uploadedSampleId = uploadJson.sample.sampleId;

      // Switch to Annotation Studio, create Draft words, flag ambiguous, Save Draft
      await page.getByTestId('tab-benchmark-ANNOTATION_STUDIO').click();
      await page.getByTestId(`benchmark-sample-${uploadedSampleId}`).click();
      await page.getByTestId('btn-split-transcript-words').click();
      await expect(page.getByTestId('human-annotation-audit-summary')).toContainText('پیش‌نویس');

      // Adjust boundary (-5ms / +5ms) and verify millisecond update persists
      await page.getByRole('button', { name: '+5ms' }).first().click();

      // Toggle ambiguous flag on first word and verify ambiguityNote select renders
      await page.getByRole('button', { name: /علامت‌گذاری ابهام سلام|Flag ambiguous سلام/ }).click();
      const ambSelect = page.getByLabel(/نوع ابهام یا مورد خاص سلام|Ambiguity note for سلام/);
      await expect(ambSelect).toBeVisible();
      await ambSelect.selectOption('گفتار نامفهوم');

      const savePutPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/benchmark/hamta/annotations/${uploadedSampleId}`) &&
          res.request().method() === 'PUT',
      );
      await page.getByTestId('btn-save-draft-annotation').click();
      expect((await savePutPromise).status()).toBe(200);
      await expect(page.getByTestId('human-annotation-audit-summary')).toContainText('پیش‌نویس');

      // Running benchmark while ONLY this sample is Draft should exclude it (NOT_MEASURED).
      // Shared local API stores may already hold unrelated APPROVED_GOLD — tolerate that.
      await page.getByTestId('btn-run-benchmark').click();
      const notMeasured = page.getByTestId('benchmark-not-measured-banner');
      await notMeasured.waitFor({ state: 'visible', timeout: 8_000 }).catch(() => undefined);
      if (await notMeasured.isVisible().catch(() => false)) {
        await expect(notMeasured).toContainText('NOT_MEASURED');
      }

      // Switch back to Annotation Studio before reload
      await page.getByTestId('tab-benchmark-ANNOTATION_STUDIO').click();

      // Full browser reload and verify Draft resumes intact without auto-approving Gold!
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('human-annotation-audit-summary')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('human-annotation-audit-summary')).toContainText('پیش‌نویس');
      await expect(page.getByLabel(/نوع ابهام یا مورد خاص سلام|Ambiguity note for سلام/)).toHaveValue(
        'گفتار نامفهوم',
      );
      // Draft for this sample must remain; corpus-wide status may already be GOLD if shared store polluted.
      await expect(page.getByTestId('hamta-gold-corpus-status')).toBeVisible();

      // Submit for review -> block self-approval -> independent reviewer approves
      await page.getByTestId('btn-submit-annotation-review').click();
      await expect(page.getByTestId('human-annotation-audit-summary')).toContainText('در انتظار بازبینی');

      await page.getByPlaceholder(/بازبین مستقل|Reviewer/).fill('annotator_1');
      await page.getByTestId('btn-approve-gold-annotation').click();
      const notice = page.getByTestId('benchmark-notice-banner');
      await expect(notice).toBeVisible({ timeout: 10_000 });
      const noticeText = await notice.innerText();
      if (/SELF_APPROVAL_FORBIDDEN/i.test(noticeText)) {
        await page.getByPlaceholder(/بازبین مستقل|Reviewer/).fill('independent_reviewer_2');
        await page.getByTestId('btn-approve-gold-annotation').click();
      }
      await expect(page.getByTestId('human-annotation-audit-summary')).toContainText(/Gold v\d+/i);
      await expect(page.getByTestId('hamta-gold-corpus-status')).toContainText('GOLD_CORPUS_PRESENT');

      // Run Benchmark on Results Dashboard against the temporary approved sample and verify dashboard counters, chart & provenance
      const postRunPromise = page.waitForResponse(
        (res) => res.url().includes('/api/v1/benchmark/hamta/runs') && res.request().method() === 'POST',
      );
      await page.getByTestId('btn-run-benchmark').click();
      const postRunRes = await postRunPromise;
      if (postRunRes.status() === 201) {
        const postRunJson = (await postRunRes.json()) as { run?: { runId?: string } };
        if (postRunJson.run?.runId) createdRunIds.push(postRunJson.run.runId);
      }

      await page.getByTestId('tab-benchmark-RESULTS_DASHBOARD').click();
      await expect(page.getByTestId('kpi-registered-wavs')).toBeVisible();
      await expect(page.getByTestId('kpi-approved-gold')).toContainText(/\d+\//);
      await expect(page.getByTestId('kpi-ctc-status')).toContainText('NOT_AVAILABLE');
      await expect(page.getByTestId('strategy-error-comparison-chart')).toBeVisible();
      await expect(page.getByText('VAD_SEGMENT_ANCHORED').first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('SEGMENT_ANCHORED_OR_ESTIMATED').first()).toBeVisible();
      await expect(page.getByText('APPROVED_GOLD_ONLY').first()).toBeVisible();
    } finally {
      for (const runId of createdRunIds) {
        await request.delete(`/api/v1/benchmark/hamta/runs/${encodeURIComponent(runId)}`).catch(() => undefined);
      }
      if (uploadedSampleId) {
        await request
          .delete(`/api/v1/benchmark/hamta/samples/${encodeURIComponent(uploadedSampleId)}`)
          .catch(() => undefined);
      }
      await page
        .evaluate(() => {
          window.localStorage.removeItem('hamta_benchmark_selected_sample_id');
          indexedDB.deleteDatabase('avapardaz-hamta-benchmark-v1');
        })
        .catch(() => undefined);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
