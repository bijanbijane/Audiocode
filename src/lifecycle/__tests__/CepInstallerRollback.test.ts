import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { AvapardazProductionInstaller } from '../ProductionReleaseAndBetaEngine';

describe('CEP installer rollback', () => {
  it('restores the previous CEP extension after a failed reinstall following CEP activation', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-cep-rollback-'));

    try {
      const runtimeDir = path.join(tmpRoot, 'runtime-source');
      const runtimeBinDir = path.join(runtimeDir, 'bin');
      const runtimeLibDir = path.join(runtimeDir, 'lib');
      fs.mkdirSync(runtimeBinDir, { recursive: true });
      fs.mkdirSync(runtimeLibDir, { recursive: true });

      // The installer readiness check needs an executable-sized CLI and the ONNX library.
      // This focused test does not execute Sherpa or claim native-runtime acceptance.
      const fakeOfflineCli = path.join(runtimeBinDir, 'sherpa-onnx-offline');
      fs.writeFileSync(fakeOfflineCli, '#!/bin/sh\nexit 0\n' + '#'.repeat(2048), { mode: 0o755 });
      fs.writeFileSync(path.join(runtimeLibDir, 'libonnxruntime.so'), 'test-only runtime marker', 'utf8');

      const companionBundleFile = path.join(tmpRoot, 'avapardaz-companion.mjs');
      fs.writeFileSync(
        companionBundleFile,
        '#!/usr/bin/env node\nconsole.log("AvaPardaz Companion test fixture");\n',
        { mode: 0o755 },
      );

      const cepPluginDir = path.join(tmpRoot, 'cep-plugin-source');
      fs.cpSync(
        path.join(process.cwd(), 'packages', 'audition-cep-plugin'),
        cepPluginDir,
        { recursive: true },
      );

      const sources = {
        appDistDir: path.join(tmpRoot, 'dist-not-present'),
        companionBundleFile,
        runtimeDir,
        cepPluginDir,
      };
      const installRoot = path.join(tmpRoot, 'installed-app');
      const install = () => AvapardazProductionInstaller.install({
        installRoot,
        sources,
        skipModelInstall: true,
      });

      const initialInstall = install();
      assert.strictEqual(initialInstall.ok, true);
      assert.strictEqual(initialInstall.status, 'MODEL_MISSING');

      const installedManifest = path.join(
        initialInstall.layout.cepExtensionDir,
        'CSXS',
        'manifest.xml',
      );
      const previousManifest = fs.readFileSync(installedManifest, 'utf8');
      const sourceManifest = path.join(cepPluginDir, 'CSXS', 'manifest.xml');
      const originalSourceManifest = fs.readFileSync(sourceManifest, 'utf8');
      const changedSourceManifest = originalSourceManifest.replace(
        '</ExtensionManifest>',
        '<!-- rollback test fixture -->\n</ExtensionManifest>',
      );
      assert.notStrictEqual(changedSourceManifest, originalSourceManifest);
      fs.writeFileSync(sourceManifest, changedSourceManifest, 'utf8');

      const failedReinstall = AvapardazProductionInstaller.install({
        installRoot,
        sources,
        skipModelInstall: true,
        failMidInstallAfterStep: 'CEP',
      });

      assert.strictEqual(failedReinstall.ok, false);
      assert.strictEqual(failedReinstall.errorCode, 'INSTALLATION_FAILED_ROLLED_BACK');
      assert.strictEqual(
        fs.readFileSync(installedManifest, 'utf8'),
        previousManifest,
        'failed reinstall must restore the previously installed CEP manifest',
      );
      assert.strictEqual(
        fs.readFileSync(sourceManifest, 'utf8'),
        changedSourceManifest,
        'the isolated source fixture must remain intact until its owner cleans it up',
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
