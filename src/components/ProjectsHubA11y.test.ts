import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProjectsHubView } from './ProjectsHubView';
import { assertHonestOnboardingCopy } from '../product/HonestOnboardingCopy';
import { shouldAnnounceStatusOnce } from '../ui/accessibility/announceStatusOnce';

const noop = async () => {};

function renderHub(overrides: Partial<React.ComponentProps<typeof ProjectsHubView>> = {}) {
  return renderToStaticMarkup(
    React.createElement(ProjectsHubView, {
      locale: 'fa',
      theme: 'light',
      projects: [
        {
          id: 'p1',
          schemaVersion: 1,
          name: 'پروژه تست',
          sourceFileName: 'a.wav',
          sourceFileType: 'audio/wav',
          sourceFileSizeBytes: 1024,
          audioBlobId: 'blob-1',
          durationSec: 12,
          sampleRate: 48000,
          trackCount: 1,
          wordCount: 10,
          pendingSuggestionCount: 0,
          status: 'editing',
          storageState: 'memory-fallback',
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
          lastOpenedAtMs: Date.now(),
          waveformPreviewPeaks: null,
        },
      ],
      isLoading: false,
      errorMessage: null,
      corruptedCount: 0,
      onRetryLoad: () => {},
      onOpenNewProjectModal: () => {},
      onOpenProject: () => {},
      onOpenSampleStudio: () => {},
      onRenameProject: noop,
      onDuplicateProject: noop,
      onDeleteProject: noop,
      onToggleTheme: () => {},
      onToggleLocale: () => {},
      onOpenSettings: () => {},
      ...overrides,
    }),
  );
}

test('AC-04-006: projects search keeps stable accessible name before/after typed value', () => {
  // Search UI is intentionally gated to libraries with ≥8 projects (R2 density).
  const many = Array.from({ length: 8 }, (_, i) => ({
    id: `p${i + 1}`,
    schemaVersion: 1 as const,
    name: `پروژه ${i + 1}`,
    sourceFileName: `a${i}.wav`,
    sourceFileType: 'audio/wav',
    sourceFileSizeBytes: 1024,
    audioBlobId: `blob-${i}`,
    durationSec: 12,
    sampleRate: 48000,
    trackCount: 1,
    wordCount: 10,
    pendingSuggestionCount: 0,
    status: 'editing' as const,
    storageState: 'memory-fallback' as const,
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
    lastOpenedAtMs: Date.now(),
    waveformPreviewPeaks: null,
  }));
  const html = renderHub({ projects: many });
  assert.match(html, /aria-label="جستجوی پروژه‌ها"/);
  assert.match(html, /htmlFor="projects-hub-search"|id="projects-hub-search"/);
  // SSR cannot type, but accessible name is not the placeholder:
  assert.doesNotMatch(
    html.match(/id="projects-hub-search"[\s\S]*?>/)?.[0] ?? '',
    /aria-label="جستجو در نام پروژه یا فایل/,
  );
});

test('AC-04-007: error state is an alert; announce-once helper blocks spam', () => {
  const html = renderHub({
    projects: [],
    errorMessage: 'IndexedDB unavailable',
  });
  assert.match(html, /data-testid="projects-error-state"/);
  assert.match(html, /role="alert"/);
  assert.match(html, /data-testid="projects-error-retry"/);
  assert.equal(shouldAnnounceStatusOnce(null, 'IndexedDB unavailable'), true);
  assert.equal(shouldAnnounceStatusOnce('IndexedDB unavailable', 'IndexedDB unavailable'), false);
});

test('AC-04-009: empty hub onboarding copy is honest (no word-level magic claims)', () => {
  const html = renderHub({ projects: [], errorMessage: null });
  assert.doesNotThrow(() => assertHonestOnboardingCopy(html));
  assert.match(html, /بازبینی|تأیید|مشروط|بخشی/);
});
