import {
  DOCS_ARTICLES,
  buildDocsSearchIndex,
  getDocsArticleBySlug,
  getDocsCategoryForArticle,
  getDocsNavigationTree,
  getDocsPrevNext,
} from '../services/docsCatalog.js';
import { buildWorkspaceRootUrl } from '../../../../packages/shared/src/products.js';

function renderDocsView(req, res, slug) {
  const article = getDocsArticleBySlug(slug);
  if (!article) {
    res.status(404).render('pages/not-found', {
      title: 'Documentation Page Not Found — HF Studio',
      path: req.originalUrl,
      backUrl: '/docs',
      backLabel: 'Back to Documentation',
    });
    return;
  }

  const isHomeRoute = !slug;
  const activeCategory = getDocsCategoryForArticle(article);
  const navigationTree = getDocsNavigationTree();
  const prevNext = getDocsPrevNext(article.slug);
  const searchIndex = buildDocsSearchIndex();
  const serializedSearchIndex = JSON.stringify(searchIndex).replace(/</g, '\\u003c');

  const workspaceHomeUrl = req.auth?.user?.id
    ? buildWorkspaceRootUrl(req.auth.user.id)
    : '/';

  const pageTitle = isHomeRoute
    ? 'Documentation — HF Studio'
    : `${article.title} — HF Studio Documentation`;

  res.render('pages/docs', {
    title: pageTitle,
    metaDescription: article.summary,
    ogSiteName: 'HF Studio',
    brandImage: '/assets/hf-studio-logo.png',
    cssScope: 'docs',
    isHomeRoute,
    activeArticle: article,
    activeCategory,
    navigationTree,
    prevArticle: prevNext.prev,
    nextArticle: prevNext.next,
    serializedSearchIndex,
    currentUser: req.auth?.user || null,
    workspaceHomeUrl,
    totalArticles: DOCS_ARTICLES.length,
  });
}

export function renderDocsHome(req, res) {
  renderDocsView(req, res, null);
}

export function renderDocsArticle(req, res) {
  const rawSlug = String(req.params.slug || '').trim();
  const normalized = rawSlug.toLowerCase();
  if (!rawSlug || rawSlug !== normalized) {
    const target = getDocsArticleBySlug(normalized);
    if (target) {
      res.redirect(302, `/docs/${target.slug}`);
      return;
    }
  }
  renderDocsView(req, res, normalized);
}
