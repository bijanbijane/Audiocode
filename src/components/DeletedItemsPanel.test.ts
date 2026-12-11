import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('DeletedItemsPanel exposes restore-all and select controls', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/DeletedItemsPanel.tsx'),
    'utf8',
  );
  assert.match(src, /data-testid="deleted-items-panel"/);
  assert.match(src, /data-testid="btn-restore-all-deleted"/);
  assert.match(src, /data-testid="btn-deleted-select-all"/);
  assert.match(src, /Confirm restore all|تأیید بازگردانی کامل/);
});

test('UnifiedSelectionActionBar requires soft-delete confirmation', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/UnifiedSelectionActionBar.tsx'),
    'utf8',
  );
  assert.match(src, /dataTestId="confirm-soft-delete-modal"/);
  assert.match(src, /data-testid="btn-confirm-soft-delete"/);
  assert.match(src, /setConfirmSoftDeleteOpen\(true\)/);
  assert.match(src, /onClick=\{\(\) => setConfirmSoftDeleteOpen\(true\)\}/);
});

test('EdlReviewPanel ships Phase B filter bulk and confirm-apply', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/EdlReviewPanel.tsx'),
    'utf8',
  );
  assert.match(src, /data-testid="edl-phase-b-toolbar"/);
  assert.match(src, /data-testid="edl-category-filter"/);
  assert.match(src, /data-testid="btn-edl-bulk-approve"/);
  assert.match(src, /data-testid="btn-confirm-apply-edl-deletions"/);
  assert.match(src, /Confirm and Apply Deletions|تأیید و اعمال حذف‌ها/);
});

test('SuggestionsPanel confirm CTA uses product contract copy', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/SuggestionsPanel.tsx'),
    'utf8',
  );
  assert.match(src, /Confirm and Apply Deletions/);
  assert.match(src, /تأیید و اعمال حذف‌ها/);
});

test('SuggestionsPanel Phase B routes single-item Apply through approve when confirmBeforeApply', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/SuggestionsPanel.tsx'),
    'utf8',
  );
  assert.match(src, /btn-suggestion-phase-b-approve/);
  assert.match(src, /if \(confirmBeforeApply\)/);
  assert.match(src, /setApprovedIds/);
});

test('EdlReviewPanel exposes approve-all low-risk CTA', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/EdlReviewPanel.tsx'),
    'utf8',
  );
  assert.match(src, /data-testid="btn-edl-approve-low-risk"/);
  assert.match(src, /isProposalLowRiskApprovable/);
});

test('UnifiedEditorialInspector defaults to EDL Engine III surface', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/UnifiedEditorialInspector.tsx'),
    'utf8',
  );
  assert.match(src, /useState<EditorialInspectorFocus>\('edl'\)/);
  assert.match(src, /chooseFocus/);
});

test('App routes Smart Edit completion and review step to EDL inspector', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(src, /requestInspectorFocus\('edl'\)/);
  assert.match(src, /requestedFocusNonce: inspectorFocusNonce/);
  assert.match(src, /بازبینی EDL/);
  assert.equal(src.includes("setInspectorRequestedFocus('unified')"), false);
});

test('DeletedItemsPanel surfaces EDL vs manual soft-delete origin', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/DeletedItemsPanel.tsx'),
    'utf8',
  );
  assert.match(src, /softDeleteOrigins/);
  assert.match(src, /deleted-origin-/);
  assert.match(src, /From EDL|از EDL/);
});

test('TranscriptPanel keyboard Mark Deleted requires confirmation modal', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/TranscriptPanel.tsx'),
    'utf8',
  );
  assert.match(src, /dataTestId="transcript-confirm-soft-delete-modal"/);
  assert.match(src, /setConfirmSoftDeleteTokenIds\(ids\)/);
  assert.match(src, /data-testid="btn-confirm-transcript-soft-delete"/);
});
