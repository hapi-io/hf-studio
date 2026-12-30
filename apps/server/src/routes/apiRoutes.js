import { Router } from 'express';
import express from 'express';
import {
  apiDeleteAsset,
  apiDeleteProjectFont,
  apiListProjectAssets,
  apiListProjectFonts,
  apiUploadProjectAsset,
  apiUploadProjectFont,
  getProtectedAsset,
} from '../controllers/assetController.js';
import {
  apiExportProject,
  apiExportSharedDocument,
} from '../controllers/exportController.js';
import {
  apiExportProjectHandoff,
  apiExportSharedHandoff,
} from '../controllers/handoffController.js';
import {
  apiGetProjectShare,
  apiGetSharedDocument,
  apiGetSharedDocumentAsset,
  apiSaveSharedDocument,
  apiUpdateProjectShare,
} from '../controllers/shareController.js';
import {
  apiGetProjectThumbnail,
  apiUploadProjectThumbnail,
} from '../controllers/thumbnailController.js';
import {
  apiConfirmWebToFrameImport,
  apiDeleteWebToFramePreview,
  apiDemoDeleteWebToFramePreview,
  apiDemoGetWebToFramePreview,
  apiDemoGetWebToFramePreviewAsset,
  apiDemoGetWebToFrameStatus,
  apiDemoIngestWebToFramePackage,
  apiDemoPackageWebToFrame,
  apiDemoRejectActionDisabled,
  apiDemoRejectPersistenceDisabled,
  apiDownloadHfCaptureZip,
  apiGetWebToFrameCompatibility,
  apiGetWebToFramePreview,
  apiGetWebToFramePreviewAsset,
  apiGetWebToFrameStatus,
  apiIngestWebToFramePackage,
} from '../controllers/webToFrameController.js';
import { getDocuments, getHealth } from '../controllers/healthController.js';
import {
  apiCreateFolder,
  apiCreateProject,
  apiDeleteFolder,
  apiDeleteProjectPermanently,
  apiDeleteTrashBatch,
  apiDuplicateFolder,
  apiDuplicateProject,
  apiDuplicateProjectsBatch,
  apiEmptyTrash,
  apiGetProject,
  apiListFolders,
  apiListProjects,
  apiMoveFoldersBatch,
  apiMoveProjectsBatch,
  apiRestoreFolder,
  apiRestoreProject,
  apiRestoreTrashBatch,
  apiSaveProjectDocument,
  apiSetWorkspaceLayout,
  apiTrashFolder,
  apiTrashProject,
  apiTrashProjectsBatch,
  apiUpdateFolder,
  apiUpdateProject,
} from '../controllers/projectController.js';
import {
  requireAdmin,
  requireAuth,
  requirePasswordChanged,
  requireSuperAdmin,
} from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { getAdminDashboardStats, listManagedUsers } from '../services/adminService.js';
import {
  apiApproveRegistrationRequest,
  apiListRegistrationRequests,
  apiRejectRegistrationRequest,
} from '../controllers/registrationController.js';
import {
  apiDeleteMessage,
  apiListMessages,
  apiUpdateMessageStatus,
} from '../controllers/contactController.js';
import {
  apiDemoteSuperAdmin,
  apiListSuperAdmins,
  apiPromoteSuperAdmin,
  apiUpdateSuperAdminStatus,
} from '../controllers/adminController.js';
import {
  apiGeneratePasswordRecoveryLink,
  apiGetPasswordRecoveryRequest,
  apiListPasswordRecoveryRequests,
} from '../controllers/passwordRecoveryController.js';

const shareReadRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
  keyFn: (req) => `share-read:${req.ip || 'unknown'}`,
});

const shareWriteRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 90,
  keyFn: (req) => `share-write:${req.auth?.user?.id || req.ip || 'unknown'}`,
});

const exportRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 40,
  keyFn: (req) => `export:${req.auth?.user?.id || req.ip || 'unknown'}`,
});

const webToFrameRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 12,
  keyFn: (req) => `web-to-frame:${req.auth?.user?.id || req.ip || 'unknown'}`,
});

const demoWebToFrameRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 10,
  keyFn: (req) => `demo-wtf:${req.ip || 'unknown'}`,
});

const hfCaptureDownloadRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyFn: (req) => `hf-capture-dl:${req.ip || 'unknown'}`,
});

const documentSaveRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 180,
  keyFn: (req) => `doc-save:${req.auth?.user?.id || req.ip || 'unknown'}`,
});

const assetUploadRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 60,
  keyFn: (req) => `asset-upload:${req.auth?.user?.id || req.ip || 'unknown'}`,
});

const exportBodyParser = express.json({ limit: '16mb' });
const capturePackageBodyParser = express.json({ limit: '16mb' });

const apiRouter = Router();

apiRouter.get('/health', getHealth);

// Authenticated user document, project, folder, trash, and asset APIs
apiRouter.get('/documents', requireAuth, requirePasswordChanged, getDocuments);

apiRouter.get('/projects', requireAuth, requirePasswordChanged, apiListProjects);
apiRouter.post('/workspace/layout', requireAuth, requirePasswordChanged, apiSetWorkspaceLayout);
apiRouter.post('/projects', requireAuth, requirePasswordChanged, apiCreateProject);
apiRouter.post('/projects/move', requireAuth, requirePasswordChanged, apiMoveProjectsBatch);
apiRouter.post('/projects/duplicate', requireAuth, requirePasswordChanged, apiDuplicateProjectsBatch);
apiRouter.post('/projects/trash', requireAuth, requirePasswordChanged, apiTrashProjectsBatch);
apiRouter.get('/projects/:slug', requireAuth, requirePasswordChanged, apiGetProject);
apiRouter.patch('/projects/:slug', requireAuth, requirePasswordChanged, apiUpdateProject);
apiRouter.put('/projects/:slug/document', requireAuth, requirePasswordChanged, documentSaveRateLimiter, apiSaveProjectDocument);
apiRouter.get('/projects/:slug/share', requireAuth, requirePasswordChanged, apiGetProjectShare);
apiRouter.put('/projects/:slug/share', requireAuth, requirePasswordChanged, apiUpdateProjectShare);
apiRouter.post('/projects/:slug/export', requireAuth, requirePasswordChanged, exportRateLimiter, exportBodyParser, apiExportProject);
apiRouter.post('/projects/:slug/handoff', requireAuth, requirePasswordChanged, exportRateLimiter, apiExportProjectHandoff);
apiRouter.get('/projects/:slug/thumbnail', requireAuth, requirePasswordChanged, apiGetProjectThumbnail);
apiRouter.put('/projects/:slug/thumbnail', requireAuth, requirePasswordChanged, apiUploadProjectThumbnail);
apiRouter.post('/projects/:slug/duplicate', requireAuth, requirePasswordChanged, apiDuplicateProject);
apiRouter.post('/projects/:slug/trash', requireAuth, requirePasswordChanged, apiTrashProject);
apiRouter.post('/projects/:slug/restore', requireAuth, requirePasswordChanged, apiRestoreProject);
apiRouter.delete('/projects/:slug', requireAuth, requirePasswordChanged, apiDeleteProjectPermanently);

// Stage 15 Shared Document APIs (server-authoritative access matrix)
apiRouter.get('/share/frame/:documentId', shareReadRateLimiter, apiGetSharedDocument);
apiRouter.put('/share/frame/:documentId/document', shareWriteRateLimiter, apiSaveSharedDocument);
apiRouter.get('/share/frame/:documentId/assets/:assetId', shareReadRateLimiter, apiGetSharedDocumentAsset);
apiRouter.post('/share/frame/:documentId/export', exportRateLimiter, exportBodyParser, apiExportSharedDocument);
apiRouter.post('/share/frame/:documentId/handoff', exportRateLimiter, apiExportSharedHandoff);

apiRouter.post('/trash/restore', requireAuth, requirePasswordChanged, apiRestoreTrashBatch);
apiRouter.post('/trash/delete', requireAuth, requirePasswordChanged, apiDeleteTrashBatch);
apiRouter.post('/trash/empty', requireAuth, requirePasswordChanged, apiEmptyTrash);

apiRouter.get('/folders', requireAuth, requirePasswordChanged, apiListFolders);
apiRouter.post('/folders', requireAuth, requirePasswordChanged, apiCreateFolder);
apiRouter.post('/folders/move', requireAuth, requirePasswordChanged, apiMoveFoldersBatch);
apiRouter.patch('/folders/:id', requireAuth, requirePasswordChanged, apiUpdateFolder);
apiRouter.post('/folders/:id/duplicate', requireAuth, requirePasswordChanged, apiDuplicateFolder);
apiRouter.post('/folders/:id/trash', requireAuth, requirePasswordChanged, apiTrashFolder);
apiRouter.post('/folders/:id/restore', requireAuth, requirePasswordChanged, apiRestoreFolder);
apiRouter.delete('/folders/:id', requireAuth, requirePasswordChanged, apiDeleteFolder);

apiRouter.get('/projects/:slug/assets', requireAuth, requirePasswordChanged, apiListProjectAssets);
apiRouter.post('/projects/:slug/assets', requireAuth, requirePasswordChanged, assetUploadRateLimiter, apiUploadProjectAsset);
apiRouter.get('/projects/:slug/fonts', requireAuth, requirePasswordChanged, apiListProjectFonts);
apiRouter.post('/projects/:slug/fonts', requireAuth, requirePasswordChanged, assetUploadRateLimiter, apiUploadProjectFont);
apiRouter.delete('/projects/:slug/fonts/:assetId', requireAuth, requirePasswordChanged, apiDeleteProjectFont);
apiRouter.get('/assets/:id', requireAuth, requirePasswordChanged, getProtectedAsset);
apiRouter.delete('/assets/:id', requireAuth, requirePasswordChanged, apiDeleteAsset);

// Stage 19, 19.4 & 23.1 Web to Frame APIs (capture-package standard workflow, zero Chromium, zero AI)
apiRouter.get('/web-to-frame/compatibility', apiGetWebToFrameCompatibility);
apiRouter.get('/web-to-frame/hf-capture.zip', hfCaptureDownloadRateLimiter, apiDownloadHfCaptureZip);
apiRouter.get('/web-to-frame/status', requireAuth, requirePasswordChanged, apiGetWebToFrameStatus);
apiRouter.post('/web-to-frame/package', requireAuth, requirePasswordChanged, webToFrameRateLimiter, capturePackageBodyParser, apiIngestWebToFramePackage);
apiRouter.get('/web-to-frame/previews/:previewId', requireAuth, requirePasswordChanged, apiGetWebToFramePreview);
apiRouter.get('/web-to-frame/previews/:previewId/assets/:assetId', requireAuth, requirePasswordChanged, apiGetWebToFramePreviewAsset);
apiRouter.delete('/web-to-frame/previews/:previewId', requireAuth, requirePasswordChanged, apiDeleteWebToFramePreview);
apiRouter.post('/web-to-frame/confirm', requireAuth, requirePasswordChanged, webToFrameRateLimiter, apiConfirmWebToFrameImport);

// Stage 19.3, 19.4 & 19.5 Public Demo Session-Only Web to Frame APIs (zero SQLite writes)
apiRouter.get('/demo/web-to-frame/status', apiDemoGetWebToFrameStatus);
apiRouter.post('/demo/web-to-frame/package-upload', demoWebToFrameRateLimiter, capturePackageBodyParser, apiDemoIngestWebToFramePackage);
apiRouter.get('/demo/web-to-frame/previews/:previewId', apiDemoGetWebToFramePreview);
apiRouter.get('/demo/web-to-frame/previews/:previewId/assets/:assetId', apiDemoGetWebToFramePreviewAsset);
apiRouter.delete('/demo/web-to-frame/previews/:previewId', apiDemoDeleteWebToFramePreview);
apiRouter.post('/demo/web-to-frame/package', demoWebToFrameRateLimiter, apiDemoPackageWebToFrame);
apiRouter.post('/demo/web-to-frame/confirm', apiDemoRejectPersistenceDisabled);

// Stage 19.5 Session-Only Demo Sandbox Enforcement (zero persistence / document management)
apiRouter.all('/demo/documents', apiDemoRejectActionDisabled);
apiRouter.all('/demo/documents/*', apiDemoRejectActionDisabled);
apiRouter.all('/demo/projects', apiDemoRejectActionDisabled);
apiRouter.all('/demo/projects/*', apiDemoRejectActionDisabled);
apiRouter.all('/demo/import', apiDemoRejectActionDisabled);
apiRouter.all('/demo/import/*', apiDemoRejectActionDisabled);
apiRouter.all('/demo/export', apiDemoRejectActionDisabled);
apiRouter.all('/demo/export/*', apiDemoRejectActionDisabled);
apiRouter.all('/demo/package/import', apiDemoRejectActionDisabled);
apiRouter.all('/demo/package/export', apiDemoRejectActionDisabled);
apiRouter.all('/demo/save', apiDemoRejectPersistenceDisabled);
apiRouter.all('/demo/save/*', apiDemoRejectPersistenceDisabled);
apiRouter.all('/demo/assets', apiDemoRejectPersistenceDisabled);
apiRouter.all('/demo/assets/*', apiDemoRejectPersistenceDisabled);
apiRouter.all('/demo/fonts', apiDemoRejectPersistenceDisabled);
apiRouter.all('/demo/fonts/*', apiDemoRejectPersistenceDisabled);
apiRouter.all('/demo/thumbnail', apiDemoRejectPersistenceDisabled);
apiRouter.all('/demo/thumbnail/*', apiDemoRejectPersistenceDisabled);

const superAdminActionRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 60,
  keyFn: (req) => `super-admin-api:${req.auth?.user?.id || req.ip || 'unknown'}`,
});

// Admin read diagnostics endpoint
apiRouter.get('/admin/summary', requireAdmin, (_req, res) => {
  res.status(200).json({
    stats: getAdminDashboardStats(),
    userCount: listManagedUsers().length,
  });
});

// Admin & Super Admin Password Recovery Request APIs (strict requireAdmin; rejects regular user with 403)
apiRouter.get('/admin/password-recovery-requests', requireAdmin, apiListPasswordRecoveryRequests);
apiRouter.get('/admin/password-recovery-requests/:id', requireAdmin, apiGetPasswordRecoveryRequest);
apiRouter.post('/admin/password-recovery-requests/:id/generate-link', requireAdmin, superAdminActionRateLimiter, apiGeneratePasswordRecoveryLink);

// Super Admin APIs (strict requireSuperAdmin; rejects ordinary admin and user with 403)
apiRouter.get('/super-admin/super-admins', requireSuperAdmin, apiListSuperAdmins);
apiRouter.post('/super-admin/super-admins/:id/promote', requireSuperAdmin, superAdminActionRateLimiter, apiPromoteSuperAdmin);
apiRouter.post('/super-admin/super-admins/:id/demote', requireSuperAdmin, superAdminActionRateLimiter, apiDemoteSuperAdmin);
apiRouter.patch('/super-admin/super-admins/:id/status', requireSuperAdmin, superAdminActionRateLimiter, apiUpdateSuperAdminStatus);

apiRouter.get('/super-admin/registration-requests', requireSuperAdmin, apiListRegistrationRequests);
apiRouter.post('/super-admin/registration-requests/:id/approve', requireSuperAdmin, superAdminActionRateLimiter, apiApproveRegistrationRequest);
apiRouter.post('/super-admin/registration-requests/:id/reject', requireSuperAdmin, superAdminActionRateLimiter, apiRejectRegistrationRequest);
apiRouter.get('/super-admin/messages', requireSuperAdmin, apiListMessages);
apiRouter.patch('/super-admin/messages/:id', requireSuperAdmin, superAdminActionRateLimiter, apiUpdateMessageStatus);
apiRouter.delete('/super-admin/messages/:id', requireSuperAdmin, superAdminActionRateLimiter, apiDeleteMessage);

export default apiRouter;

