import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function isWithinDirectory(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..' + path.sep)
    && relative !== '..' && !path.isAbsolute(relative));
}

function nearestExistingRealPath(candidate) {
  let current = candidate;
  while (true) {
    try {
      return fs.realpathSync(current);
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      current = parent;
    }
  }
}

function inspectComponentPath(packageRootReal, resolved, target, manifestPath) {
  let entry;
  try {
    entry = fs.lstatSync(resolved);
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }

  // Resolve through parent symlinks as well as the final path. A lexical
  // path.relative check alone can be bypassed by a symlinked directory.
  const existingPath = entry ? resolved : path.dirname(resolved);
  const realPath = nearestExistingRealPath(existingPath);
  if (!isWithinDirectory(packageRootReal, realPath)) {
    throw new Error('RELEASE_COMPONENT_PATH_ESCAPES_PACKAGE: ' + target + '/' + manifestPath);
  }
  return entry;
}

export function verifyComponentEntries(value, packageRoot, target) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const entry of value) verifyComponentEntries(entry, packageRoot, target);
    return;
  }

  if (typeof value.path === 'string') {
    const packageRootReal = fs.realpathSync(packageRoot);
    const resolved = path.resolve(packageRoot, value.path);
    const relative = path.relative(packageRoot, resolved);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('RELEASE_COMPONENT_PATH_ESCAPES_PACKAGE: ' + target + '/' + value.path);
    }

    const entry = inspectComponentPath(packageRootReal, resolved, target, value.path);
    const exists = Boolean(entry);
    const hasHash = typeof value.sha256 === 'string';
    const declaresMissing = Object.prototype.hasOwnProperty.call(value, 'sha256') && value.sha256 === null;

    if (hasHash) {
      if (!entry?.isFile()) {
        throw new Error('RELEASE_COMPONENT_FILE_MISSING: ' + target + '/' + value.path);
      }
      const stat = fs.statSync(resolved);
      if (Object.prototype.hasOwnProperty.call(value, 'sizeBytes')
        && (!Number.isSafeInteger(value.sizeBytes) || value.sizeBytes <= 0 || stat.size !== value.sizeBytes)) {
        throw new Error('RELEASE_COMPONENT_SIZE_MISMATCH: ' + target + '/' + value.path);
      }
      const hash = crypto.createHash('sha256').update(fs.readFileSync(resolved)).digest('hex');
      if (hash !== value.sha256) {
        throw new Error('RELEASE_COMPONENT_HASH_MISMATCH: ' + target + '/' + value.path);
      }
    } else if (declaresMissing) {
      if (value.sizeBytes !== 0 || exists) {
        throw new Error('RELEASE_COMPONENT_MISSING_STATE_MISMATCH: ' + target + '/' + value.path);
      }
    } else if (!entry?.isFile()) {
      throw new Error('RELEASE_COMPONENT_FILE_MISSING: ' + target + '/' + value.path);
    }
  }

  for (const child of Object.values(value)) verifyComponentEntries(child, packageRoot, target);
}
