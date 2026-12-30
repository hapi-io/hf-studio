import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildZipArchive } from '../../../../../packages/editor-core/src/dev/zipBuilder.js';
import { AppHttpError } from '../../security/crypto.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(MODULE_DIR, '../../../../..');
const EXTENSION_SOURCE_ROOT = path.resolve(REPO_ROOT, 'extensions', 'hf-capture');
const ARCHIVE_ROOT_FOLDER = 'hf-capture';

// Strict allowlist of runtime extension artifacts (never zips tests, README, git, env, or repo files).
const ALLOWED_TOP_FILES = Object.freeze(['manifest.json']);
const ALLOWED_SUBDIRS = Object.freeze(['background', 'popup', 'content', 'lib', 'assets']);
const ALLOWED_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.css',
  '.html',
  '.json',
  '.png',
  '.svg',
  '.jpg',
  '.jpeg',
  '.webp',
  '.woff',
  '.woff2',
]);
const SAFE_VERSION_RE = /^[0-9]+(?:\.[0-9]+){0,3}(?:-[a-z0-9.-]+)?$/i;
// Fixed UTC timestamp ensures reproducible byte-for-byte ZIP archives for identical source files.
const REPRODUCIBLE_MODIFIED_AT = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));

let cachedArchive = null;
let cachedFingerprint = '';

function assertInsideExtensionRoot(candidatePath) {
  const resolved = path.resolve(candidatePath);
  const boundary = `${EXTENSION_SOURCE_ROOT}${path.sep}`;
  if (resolved !== EXTENSION_SOURCE_ROOT && !resolved.startsWith(boundary)) {
    throw new AppHttpError(500, 'Extension archive path check failed.', 'HF_CAPTURE_ARCHIVE_ERROR');
  }
  return resolved;
}

function isDisallowedFileName(name) {
  if (!name || name.startsWith('.')) return true;
  const lower = name.toLowerCase();
  return (
    lower === 'node_modules'
    || lower.endsWith('.test.js')
    || lower.endsWith('.spec.js')
    || lower.endsWith('.map')
    || lower.endsWith('.tmp')
    || lower.endsWith('.log')
    || lower.endsWith('.bak')
  );
}

function collectAllowedFilesFromDir(dirPath, relPrefix, outList) {
  const safeDir = assertInsideExtensionRoot(dirPath);
  if (!fs.existsSync(safeDir)) return;

  const dirents = fs.readdirSync(safeDir, { withFileTypes: true });
  dirents.sort((a, b) => a.name.localeCompare(b.name, 'en'));

  for (const dirent of dirents) {
    if (isDisallowedFileName(dirent.name)) continue;
    // Refuse symlinks so nothing outside extensions/hf-capture can ever be bundled.
    if (dirent.isSymbolicLink()) continue;

    const fullPath = assertInsideExtensionRoot(path.join(safeDir, dirent.name));
    const relPath = `${relPrefix}/${dirent.name}`;

    if (dirent.isDirectory()) {
      collectAllowedFilesFromDir(fullPath, relPath, outList);
      continue;
    }

    if (!dirent.isFile()) continue;
    const ext = path.extname(dirent.name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) continue;

    const stat = fs.statSync(fullPath);
    outList.push({
      fullPath,
      relPath,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    });
  }
}

function collectExtensionSourceFiles() {
  if (!fs.existsSync(EXTENSION_SOURCE_ROOT)) {
    throw new AppHttpError(500, 'HF Capture extension source is unavailable.', 'HF_CAPTURE_ARCHIVE_ERROR');
  }

  const collected = [];

  for (const fileName of ALLOWED_TOP_FILES) {
    const fullPath = assertInsideExtensionRoot(path.join(EXTENSION_SOURCE_ROOT, fileName));
    if (!fs.existsSync(fullPath)) {
      throw new AppHttpError(500, 'HF Capture manifest is missing.', 'HF_CAPTURE_ARCHIVE_ERROR');
    }
    const stat = fs.lstatSync(fullPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new AppHttpError(500, 'HF Capture manifest is invalid.', 'HF_CAPTURE_ARCHIVE_ERROR');
    }
    collected.push({
      fullPath,
      relPath: fileName,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    });
  }

  for (const subdir of ALLOWED_SUBDIRS) {
    const fullSubdir = assertInsideExtensionRoot(path.join(EXTENSION_SOURCE_ROOT, subdir));
    if (!fs.existsSync(fullSubdir)) continue;
    const stat = fs.lstatSync(fullSubdir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
    collectAllowedFilesFromDir(fullSubdir, subdir, collected);
  }

  collected.sort((a, b) => a.relPath.localeCompare(b.relPath, 'en'));
  return collected;
}

function parseAndValidateManifest(rawBuffer, relPathSet) {
  let manifest;
  try {
    manifest = JSON.parse(rawBuffer.toString('utf8'));
  } catch {
    throw new AppHttpError(500, 'HF Capture manifest could not be parsed.', 'HF_CAPTURE_ARCHIVE_ERROR');
  }

  if (!manifest || manifest.manifest_version !== 3) {
    throw new AppHttpError(500, 'HF Capture must use Manifest V3.', 'HF_CAPTURE_ARCHIVE_ERROR');
  }

  const version = typeof manifest.version === 'string' ? manifest.version.trim() : '';
  if (!SAFE_VERSION_RE.test(version)) {
    throw new AppHttpError(500, 'HF Capture manifest version is invalid.', 'HF_CAPTURE_ARCHIVE_ERROR');
  }

  const name = typeof manifest.name === 'string' ? manifest.name.trim() : 'HF Capture';
  const requiredEntries = [
    manifest.background?.service_worker,
    manifest.action?.default_popup,
  ].filter((p) => typeof p === 'string' && p.trim().length > 0);

  for (const entryPath of requiredEntries) {
    const normalized = entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!relPathSet.has(normalized)) {
      throw new AppHttpError(
        500,
        'HF Capture archive is missing a required manifest entry.',
        'HF_CAPTURE_ARCHIVE_ERROR',
      );
    }
  }

  return {
    name,
    version,
    manifestVersion: 3,
    permissions: Array.isArray(manifest.permissions) ? [...manifest.permissions] : [],
  };
}

function computeSourceFingerprint(files) {
  return files
    .map((file) => `${file.relPath}:${file.size}:${Math.trunc(file.mtimeMs)}`)
    .join('|');
}

export function buildHfCaptureZipArchive() {
  const files = collectExtensionSourceFiles();
  const fingerprint = computeSourceFingerprint(files);

  if (cachedArchive && cachedFingerprint === fingerprint) {
    return cachedArchive;
  }

  const relPathSet = new Set(files.map((f) => f.relPath));
  const rawByPath = new Map();

  for (const file of files) {
    const bytes = fs.readFileSync(file.fullPath);
    rawByPath.set(file.relPath, bytes);
  }

  const manifestBytes = rawByPath.get('manifest.json');
  const manifest = parseAndValidateManifest(manifestBytes, relPathSet);

  const zipEntries = files.map((file) => ({
    name: `${ARCHIVE_ROOT_FOLDER}/${file.relPath}`,
    data: new Uint8Array(rawByPath.get(file.relPath)),
  }));

  const zipBytes = buildZipArchive(zipEntries, { modifiedAt: REPRODUCIBLE_MODIFIED_AT });
  const buffer = Buffer.from(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const fileName = `hf-capture-v${manifest.version}.zip`;

  const archive = Object.freeze({
    buffer,
    byteSize: buffer.byteLength,
    name: manifest.name,
    version: manifest.version,
    manifestVersion: manifest.manifestVersion,
    permissions: manifest.permissions,
    fileName,
    rootFolder: ARCHIVE_ROOT_FOLDER,
    entryNames: Object.freeze(zipEntries.map((entry) => entry.name)),
    sha256,
    etag: `"${sha256.slice(0, 32)}"`,
  });

  cachedArchive = archive;
  cachedFingerprint = fingerprint;
  return archive;
}

export function getHfCaptureExtensionMeta() {
  try {
    const archive = buildHfCaptureZipArchive();
    return {
      available: true,
      name: archive.name,
      version: archive.version,
      manifestVersion: archive.manifestVersion,
      fileName: archive.fileName,
      rootFolder: archive.rootFolder,
      downloadUrl: '/api/web-to-frame/hf-capture.zip',
      byteSize: archive.byteSize,
      sha256: archive.sha256,
    };
  } catch {
    return {
      available: false,
      name: 'HF Capture',
      version: null,
      manifestVersion: 3,
      fileName: null,
      rootFolder: ARCHIVE_ROOT_FOLDER,
      downloadUrl: '/api/web-to-frame/hf-capture.zip',
      byteSize: 0,
      sha256: null,
    };
  }
}
