/**
 * Stage 19.4 — Standalone Document Builder
 *
 * Converts deterministic Web to Frame reconstruction snapshots into:
 *   1. Authenticated HF Frame new documents (`tx.immediate()` atomic SQLite + rollback)
 *   2. Authenticated HF Frame current-page subtree imports (atomic asset/font insert)
 *   3. Isolated Demo Workspace packages (base64 assets/fonts for IndexedDB; zero SQLite/disk writes)
 *
 * Zero Chromium dependencies. Zero Chrome extension APIs. Zero AI/LLM calls.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  DOCUMENT_SCHEMA_VERSION,
  createDocumentEngine,
  generateId,
  validateSerializedDocument,
} from '../../../../../packages/document-engine/src/index.js';
import { registerCustomFontFamilies } from '../../../../../packages/text-engine/src/index.js';
import { getDatabase } from '../../database/client.js';
import { AppHttpError, generateEntityId } from '../../security/crypto.js';
import { ensureStorageDirectories, resolveSafeStoragePath } from '../../storage/paths.js';
import { recordAuditLog } from '../auditService.js';
import {
  formatProjectUrl,
  formatProjectUrlId,
  getFolderById,
  getProjectByIdentifier,
  sanitizeProjectTitle,
} from '../projectService.js';

const MIME_TO_EXT = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
  ['image/avif', '.avif'],
  ['image/svg+xml', '.svg'],
  ['font/woff2', '.woff2'],
  ['font/woff', '.woff'],
  ['font/ttf', '.ttf'],
  ['font/otf', '.otf'],
]);

function createDiskRollbackTracker() {
  const writtenDiskPaths = [];
  return {
    track(diskPath) {
      writtenDiskPaths.push(diskPath);
    },
    rollback() {
      for (const diskPath of writtenDiskPaths) {
        try {
          if (fs.existsSync(diskPath)) {
            fs.unlinkSync(diskPath);
          }
        } catch {
          // Best-effort cleanup of orphan file on rollback
        }
      }
    },
  };
}

/**
 * Remap transient document/page/node/asset IDs from a reconstructed snapshot
 * onto persistent target entity IDs while preserving full hierarchy and references.
 */
export function remapSnapshotEntities(snapshot, { targetDocId, targetTitle, assetIdMap }) {
  const cloned = JSON.parse(JSON.stringify(snapshot));
  const pageIdMap = new Map();
  const nodeIdMap = new Map();

  for (const p of cloned.pages || []) {
    pageIdMap.set(p.id, generateEntityId('page'));
  }
  for (const n of cloned.nodes || []) {
    nodeIdMap.set(n.id, generateId('node'));
  }

  cloned.document.id = targetDocId;
  cloned.document.name = targetTitle;
  cloned.document.pageIds = (cloned.document.pageIds || []).map((pid) => pageIdMap.get(pid) || pid);
  cloned.document.activePageId = pageIdMap.get(cloned.document.activePageId) || cloned.document.pageIds[0] || null;
  if (cloned.document.metadata && Array.isArray(cloned.document.metadata.customFonts)) {
    cloned.document.metadata.customFonts = cloned.document.metadata.customFonts.map((f) => ({
      ...f,
      assetId: assetIdMap.get(f.assetId) || f.assetId,
    }));
  }

  cloned.pages = (cloned.pages || []).map((p) => ({
    ...p,
    id: pageIdMap.get(p.id) || p.id,
    documentId: targetDocId,
    rootNodeIds: (p.rootNodeIds || []).map((nid) => nodeIdMap.get(nid) || nid),
  }));

  cloned.nodes = (cloned.nodes || []).map((n) => {
    const nextFills = Array.isArray(n.fills)
      ? n.fills.map((f) => {
        if (f && f.type === 'IMAGE' && typeof f.assetId === 'string' && assetIdMap.has(f.assetId)) {
          return { ...f, assetId: assetIdMap.get(f.assetId) };
        }
        return f;
      })
      : [];

    return {
      ...n,
      id: nodeIdMap.get(n.id) || n.id,
      documentId: targetDocId,
      pageId: pageIdMap.get(n.pageId) || n.pageId,
      parentId: n.parentId ? (nodeIdMap.get(n.parentId) ?? null) : null,
      childIds: (n.childIds || []).map((cid) => nodeIdMap.get(cid)).filter(Boolean),
      fills: nextFills,
    };
  });

  return cloned;
}

/**
 * Persist a reconstructed Web to Frame session onto an existing authenticated project page.
 * Returns remapped page subtrees for atomic client Undo/Redo insertion.
 */
export function buildAndPersistCurrentPageImport({
  userId,
  session,
  targetProjectSlug = '',
  targetPageId = '',
} = {}) {
  const targetProject = getProjectByIdentifier(userId, targetProjectSlug);
  if (!targetProject) {
    throw new AppHttpError(404, 'Target project was not found.', 'PROJECT_NOT_FOUND');
  }
  if (targetProject.isTrashed) {
    throw new AppHttpError(409, 'Restore this project from Trash before importing.', 'PROJECT_TRASHED');
  }

  const { sqlite } = getDatabase();
  const pageRow = sqlite
    .prepare('SELECT id FROM pages WHERE id = ? AND document_id = ?')
    .get(targetPageId, targetProject.id);
  if (!pageRow) {
    throw new AppHttpError(404, 'Target page was not found inside this project.', 'PAGE_NOT_FOUND');
  }

  const now = Date.now();
  ensureStorageDirectories();
  const tracker = createDiskRollbackTracker();
  const assetIdMap = new Map();
  const assetInserts = [];
  const fontInserts = [];

  try {
    for (const staged of [...session.stagedAssets, ...(session.stagedFonts || [])]) {
      const realAssetId = generateEntityId('ast');
      const ext = MIME_TO_EXT.get(staged.mimeType) || '.bin';
      const storageFileName = `${crypto.randomUUID()}${ext}`;
      const diskPath = resolveSafeStoragePath('assets', storageFileName);
      fs.writeFileSync(diskPath, staged.buffer, { flag: 'wx' });
      tracker.track(diskPath);
      assetIdMap.set(staged.tempAssetId, realAssetId);
      const rec = {
        id: realAssetId,
        userId,
        documentId: targetProject.id,
        fileName: staged.fileName,
        mimeType: staged.mimeType,
        byteSize: staged.byteSize,
        storagePath: storageFileName,
      };
      assetInserts.push(rec);
      if (staged.kind === 'font') {
        fontInserts.push({
          ...rec,
          family: staged.family,
          weight: staged.weight || '400',
          style: staged.style || 'normal',
          unicodeRange: staged.unicodeRange || '',
        });
      }
    }

    const tx = sqlite.transaction(() => {
      const ownedDoc = sqlite
        .prepare('SELECT id, is_trashed AS isTrashed, metadata_json AS metadataJson FROM documents WHERE id = ? AND user_id = ?')
        .get(targetProject.id, userId);
      if (!ownedDoc || ownedDoc.isTrashed) {
        throw new AppHttpError(409, 'Target project is unavailable.', 'PROJECT_UNAVAILABLE');
      }
      const insertAsset = sqlite.prepare(
        `INSERT INTO assets (
          id, user_id, document_id, file_name, mime_type, byte_size, storage_path, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const a of assetInserts) {
        insertAsset.run(a.id, a.userId, a.documentId, a.fileName, a.mimeType, a.byteSize, a.storagePath, now);
      }
      if (fontInserts.length > 0) {
        let meta = {};
        try { meta = JSON.parse(ownedDoc.metadataJson || '{}'); } catch { meta = {}; }
        const existingFonts = Array.isArray(meta.customFonts) ? meta.customFonts : [];
        const nextFonts = [...existingFonts];
        for (const f of fontInserts) {
          nextFonts.push({
            assetId: f.id,
            family: f.family,
            weight: f.weight,
            style: f.style,
            unicodeRange: f.unicodeRange,
            mimeType: f.mimeType,
            fileName: f.fileName,
          });
        }
        meta.customFonts = nextFonts;
        sqlite
          .prepare('UPDATE documents SET metadata_json = ?, updated_at = ? WHERE id = ? AND user_id = ?')
          .run(JSON.stringify(meta), now, targetProject.id, userId);
      }
    });
    tx.immediate();
  } catch (err) {
    tracker.rollback();
    throw err;
  }

  const remapped = remapSnapshotEntities(session.reconstructed.serializedSnapshot, {
    targetDocId: targetProject.id,
    targetTitle: targetProject.title,
    assetIdMap,
  });

  const importedPagesNodes = (remapped.pages || []).map((p) => ({
    pageId: p.id,
    name: p.name,
    nodes: (remapped.nodes || []).filter((n) => n.pageId === p.id),
  }));

  recordAuditLog({
    actorUserId: userId,
    targetUserId: userId,
    action: 'web_to_frame_imported',
    details: {
      mode: 'current-page',
      sourceMode: session.sourceMode || 'capture-package',
      documentId: targetProject.id,
      targetPageId,
      sourceUrl: session.sourceUrl,
      nodeCount: session.reconstructed.totals.nodeCount,
      assetCount: assetInserts.length,
      fontCount: fontInserts.length,
    },
  });

  return {
    mode: 'current-page',
    projectSlug: targetProject.slug,
    documentId: targetProject.id,
    targetPageId,
    uploadedAssets: assetInserts.filter((a) => !fontInserts.some((f) => f.id === a.id)).map((a) => ({
      id: a.id,
      documentId: a.documentId,
      fileName: a.fileName,
      mimeType: a.mimeType,
      byteSize: a.byteSize,
      url: `/api/assets/${encodeURIComponent(a.id)}`,
      createdAt: now,
    })),
    uploadedFonts: fontInserts.map((f) => ({
      assetId: f.id,
      family: f.family,
      weight: f.weight,
      style: f.style,
      unicodeRange: f.unicodeRange,
      mimeType: f.mimeType,
      fileName: f.fileName,
      url: `/api/assets/${encodeURIComponent(f.id)}`,
    })),
    importedPagesNodes,
    totals: session.reconstructed.totals,
    diagnostics: session.reconstructed.diagnostics,
    responsive: session.reconstructed.responsive,
  };
}

/**
 * Persist a reconstructed Web to Frame session as a new authenticated HF Frame document.
 * Runs strict schema validation (`validateSerializedDocument`) and commits atomically via `tx.immediate()`.
 */
export function buildAndPersistNewDocument({
  userId,
  session,
  title = '',
  folderId = null,
} = {}) {
  const cleanTitle = sanitizeProjectTitle(title || session.defaultTitle, session.defaultTitle || 'Web Import');
  let safeFolderId = null;
  let folderName = 'All Files';
  if (folderId) {
    const folder = getFolderById(userId, folderId);
    if (!folder) {
      throw new AppHttpError(404, 'Selected folder was not found.', 'FOLDER_NOT_FOUND');
    }
    if (folder.isTrashed) {
      throw new AppHttpError(409, 'Cannot import inside a trashed folder.', 'FOLDER_TRASHED');
    }
    safeFolderId = folder.id;
    folderName = folder.name;
  }

  const { sqlite } = getDatabase();
  const now = Date.now();
  ensureStorageDirectories();
  const tracker = createDiskRollbackTracker();
  const docId = generateEntityId('doc');
  const slug = docId;
  const assetIdMap = new Map();
  const assetInserts = [];

  try {
    for (const staged of [...session.stagedAssets, ...(session.stagedFonts || [])]) {
      const realAssetId = generateEntityId('ast');
      const ext = MIME_TO_EXT.get(staged.mimeType) || '.bin';
      const storageFileName = `${crypto.randomUUID()}${ext}`;
      const diskPath = resolveSafeStoragePath('assets', storageFileName);
      fs.writeFileSync(diskPath, staged.buffer, { flag: 'wx' });
      tracker.track(diskPath);
      assetIdMap.set(staged.tempAssetId, realAssetId);
      assetInserts.push({
        id: realAssetId,
        userId,
        documentId: docId,
        fileName: staged.fileName,
        mimeType: staged.mimeType,
        byteSize: staged.byteSize,
        storagePath: storageFileName,
      });
    }

    const remapped = remapSnapshotEntities(session.reconstructed.serializedSnapshot, {
      targetDocId: docId,
      targetTitle: cleanTitle,
      assetIdMap,
    });
    remapped.document.metadata = {
      ...(remapped.document.metadata || {}),
      folder: folderName,
      product: 'frame',
      importSourceMode: session.sourceMode || 'capture-package',
    };

    const customFontNames = (remapped.document.metadata.customFonts || [])
      .map((f) => f?.family)
      .filter(Boolean);
    if (customFontNames.length > 0) {
      registerCustomFontFamilies(customFontNames);
    }

    const check = validateSerializedDocument(remapped);
    if (!check.valid) {
      throw new AppHttpError(
        500,
        `Reconstructed document failed schema validation: ${check.errors.join(' ')}`,
        'INVALID_RECONSTRUCTED_DOCUMENT',
      );
    }

    const engine = createDocumentEngine();
    engine.deserializeDocument(check.snapshot);
    const engineDoc = engine.getDocument(docId);

    const pageInserts = engineDoc.pageIds.map((pid, idx) => {
      const p = engine.getPage(pid);
      return {
        id: pid,
        documentId: docId,
        name: p.name,
        sortOrder: idx,
        backgroundColor: p.backgroundColor || '#2A2C32',
        nodesJson: engine.exportPageNodesJson(pid),
        metadataJson: JSON.stringify(p.metadata || {}),
      };
    });

    const tx = sqlite.transaction(() => {
      sqlite
        .prepare(
          `INSERT INTO documents (
            id, user_id, folder_id, slug, title, status, schema_version,
            active_page_id, metadata_json, revision, thumbnail_path,
            is_trashed, trashed_at, last_opened_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, 1, NULL, 0, NULL, ?, ?, ?)`,
        )
        .run(
          docId,
          userId,
          safeFolderId,
          slug,
          cleanTitle,
          DOCUMENT_SCHEMA_VERSION,
          engineDoc.activePageId,
          JSON.stringify(engineDoc.metadata || { product: 'frame', folder: folderName }),
          now,
          now,
          now,
        );

      const insertPage = sqlite.prepare(
        `INSERT INTO pages (
          id, document_id, name, sort_order, background_color, nodes_json, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const p of pageInserts) {
        insertPage.run(
          p.id,
          docId,
          p.name,
          p.sortOrder,
          p.backgroundColor,
          p.nodesJson,
          p.metadataJson,
          now,
          now,
        );
      }

      const insertAsset = sqlite.prepare(
        `INSERT INTO assets (
          id, user_id, document_id, file_name, mime_type, byte_size, storage_path, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const a of assetInserts) {
        insertAsset.run(a.id, a.userId, a.documentId, a.fileName, a.mimeType, a.byteSize, a.storagePath, now);
      }
    });
    tx.immediate();
  } catch (err) {
    tracker.rollback();
    throw err;
  }

  recordAuditLog({
    actorUserId: userId,
    targetUserId: userId,
    action: 'web_to_frame_imported',
    details: {
      mode: 'new-document',
      sourceMode: session.sourceMode || 'capture-package',
      documentId: docId,
      slug,
      sourceUrl: session.sourceUrl,
      nodeCount: session.reconstructed.totals.nodeCount,
      assetCount: assetInserts.length,
    },
  });

  const urlId = formatProjectUrlId(docId);
  const canonicalUrl = formatProjectUrl(docId, { userId });

  return {
    mode: 'new-document',
    project: {
      id: docId,
      slug,
      urlId,
      canonicalUrl,
      title: cleanTitle,
      editorUrl: canonicalUrl,
    },
    editorUrl: canonicalUrl,
    assetCount: assetInserts.length,
    totals: session.reconstructed.totals,
  };
}

/**
 * Package a reconstructed Demo Web to Frame session for client IndexedDB storage.
 * Performs ZERO SQLite database writes and ZERO server disk writes.
 */
export function buildDemoPackagePayload(session) {
  const tempDocId = generateEntityId('doc');
  const assetIdMap = new Map();
  for (const staged of [...session.stagedAssets, ...(session.stagedFonts || [])]) {
    assetIdMap.set(staged.tempAssetId, staged.tempAssetId);
  }

  const remapped = remapSnapshotEntities(session.reconstructed.serializedSnapshot, {
    targetDocId: tempDocId,
    targetTitle: session.defaultTitle || 'Web Import',
    assetIdMap,
  });
  remapped.document.metadata = {
    ...(remapped.document.metadata || {}),
    folder: 'Demo Workspace',
    product: 'frame',
    importSourceMode: session.sourceMode || 'capture-package',
  };

  const check = validateSerializedDocument(remapped);
  if (!check.valid) {
    throw new AppHttpError(
      500,
      `Reconstructed document failed schema validation: ${check.errors.join(' ')}`,
      'INVALID_RECONSTRUCTED_DOCUMENT',
    );
  }

  const importedPagesNodes = (check.snapshot.pages || []).map((p) => ({
    pageId: p.id,
    name: p.name,
    nodes: (check.snapshot.nodes || []).filter((n) => n.pageId === p.id),
  }));

  const assets = (session.stagedAssets || []).map((a) => ({
    assetId: a.tempAssetId,
    fileName: a.fileName,
    mimeType: a.mimeType,
    byteSize: a.byteSize,
    width: a.width ?? null,
    height: a.height ?? null,
    dataBase64: Buffer.from(a.buffer).toString('base64'),
  }));

  const fonts = (session.stagedFonts || []).map((f) => ({
    assetId: f.tempAssetId,
    family: f.family,
    weight: f.weight || '400',
    style: f.style || 'normal',
    unicodeRange: f.unicodeRange || '',
    fileName: f.fileName,
    mimeType: f.mimeType,
    byteSize: f.byteSize,
    dataBase64: Buffer.from(f.buffer).toString('base64'),
  }));

  const missingFonts = Array.isArray(check.snapshot?.document?.metadata?.missingFonts)
    ? check.snapshot.document.metadata.missingFonts
    : [];

  return {
    mode: 'demo-package',
    sourceMode: session.sourceMode || 'capture-package',
    defaultTitle: session.defaultTitle,
    sourceUrl: session.sourceUrl,
    snapshot: check.snapshot,
    importedPagesNodes,
    assets,
    fonts,
    missingFonts,
    totals: session.reconstructed.totals,
    diagnostics: session.reconstructed.diagnostics,
    responsive: session.reconstructed.responsive,
    assetStats: session.assetStats || null,
  };
}
