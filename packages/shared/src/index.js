export const STAGE_STATUSES = [
  'Planned',
  'In Progress',
  'Ready for Review',
  'Approved',
  'Rejected',
];

export const APP_INFO = {
  name: 'HF Fig',
  stack: 'Express + EJS + Vanilla JS ESM + SQLite + Drizzle ORM',
};

export {
  EDITOR_TOOLS,
  EDITOR_TOOL_GROUPS,
  TOOLBAR_GROUPS,
  TOOL_CATEGORIES,
  computeToolbarGroupOverflowSplit,
  computeToolbarOverflowSplit,
  getToolById,
  getToolbarGroupForTool,
  isPlaceholderTool,
  matchToolShortcut,
} from './tools.js';

export {
  DEFAULT_PRODUCT_ID,
  HF_STUDIO_BRAND,
  STRICT_UUID_PATTERN,
  STUDIO_PRODUCTS,
  STUDIO_PRODUCT_IDS,
  STUDIO_PRODUCT_MAP,
  USER_DB_PREFIX,
  buildAdminUserDetailUrl,
  buildProductWorkspaceUrl,
  buildUserScopedProducts,
  buildUserWorkspaceUrls,
  buildWorkspaceRecentUrl,
  buildWorkspaceRootUrl,
  buildWorkspaceSettingsUrl,
  buildWorkspaceTrashUrl,
  extractUserUuid,
  getProductById,
  isProductAvailable,
  isValidProductId,
  isValidUuid,
  normalizeProductId,
  parseExplicitProductId,
  toUserDatabaseId,
} from './products.js';

export {
  extractSvgDimensions,
  isLikelySvgText,
  sanitizeSvgContent,
} from './svgSanitizer.js';

