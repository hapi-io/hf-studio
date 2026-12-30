import { createFormTimingToken } from '../security/crypto.js';
import { assertPublicFormGuards } from '../security/formGuard.js';
import {
  deleteContactMessage,
  getContactMessageById,
  getUnreadContactMessageCount,
  listContactMessages,
  submitContactMessage,
  updateContactMessageStatus,
} from '../services/contactService.js';
import { getActivePasswordRecoveryCount } from '../services/passwordRecoveryService.js';
import { getPendingRegistrationCount } from '../services/registrationService.js';

const CONTACT_ALLOWED_FIELDS = Object.freeze([
  '_csrf',
  '_formToken',
  'company',
  'name',
  'email',
  'subject',
  'message',
]);

const ADMIN_BRAND_LOCALS = {
  ogSiteName: 'HF Studio',
  brandImage: '/assets/hf-studio-logo.png',
  metaDescription: 'HF Studio Admin Console — manage user accounts, registration approvals, and messages.',
};

function wantsInlineFeedbackJson(req) {
  return (
    req.get('x-hf-inline-feedback') === '1'
    || String(req.get('accept') || '').includes('application/json')
  );
}

function getContactShortStatusLabel(err, status) {
  if (err?.code === 'INVALID_EMAIL') return 'Invalid email';
  if (err?.code === 'SUBMISSION_TOO_FAST') return 'Wait a moment';
  if (err?.code === 'DUPLICATE_MESSAGE') return 'Already sent';
  if (status === 429) return 'Too many attempts';
  return 'Send failed';
}

function getSuperAdminCounts() {
  return {
    pendingRegistrations: getPendingRegistrationCount(),
    unreadMessages: getUnreadContactMessageCount(),
    pendingRecoveries: getActivePasswordRecoveryCount(),
  };
}

export function renderContactPage(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.render('pages/contact', {
    title: 'Contact — HF Studio',
    error: null,
    success: null,
    buttonStatus: null,
    buttonState: null,
    formToken: createFormTimingToken('contact'),
    formValues: {
      name: '',
      email: '',
      subject: '',
      message: '',
    },
  });
}

export function handleContactSubmit(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const rawBody = req.body || {};
  const preservedValues = {
    name: typeof rawBody.name === 'string' ? rawBody.name.slice(0, 100) : '',
    email: typeof rawBody.email === 'string' ? rawBody.email.slice(0, 254) : '',
    subject: typeof rawBody.subject === 'string' ? rawBody.subject.slice(0, 160) : '',
    message: typeof rawBody.message === 'string' ? rawBody.message.slice(0, 4000) : '',
  };
  const nextFormToken = createFormTimingToken('contact');

  try {
    assertPublicFormGuards(rawBody, {
      purpose: 'contact',
      allowedFields: CONTACT_ALLOWED_FIELDS,
      honeypotField: 'company',
    });

    submitContactMessage({
      name: rawBody.name,
      email: rawBody.email,
      subject: rawBody.subject,
      message: rawBody.message,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    const successMessage = 'Your message has been sent. Thank you for reaching out to HF Studio.';

    if (wantsInlineFeedbackJson(req)) {
      res.status(201).json({
        ok: true,
        statusText: 'Message sent',
        message: successMessage,
        formToken: nextFormToken,
        resetForm: true,
      });
      return;
    }

    res.status(201).render('pages/contact', {
      title: 'Message Sent — HF Studio',
      error: null,
      success: successMessage,
      buttonStatus: 'Message sent',
      buttonState: 'success',
      formToken: nextFormToken,
      formValues: {
        name: '',
        email: '',
        subject: '',
        message: '',
      },
    });
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const safeError = status >= 500
      ? 'Unable to send your message right now. Please try again.'
      : (err?.message || 'Please check your message fields and try again.');
    const shortLabel = getContactShortStatusLabel(err, status);

    if (wantsInlineFeedbackJson(req)) {
      res.status(status).json({
        ok: false,
        statusText: shortLabel,
        message: safeError,
        formToken: nextFormToken,
      });
      return;
    }

    res.status(status).render('pages/contact', {
      title: 'Contact — HF Studio',
      error: safeError,
      success: null,
      buttonStatus: shortLabel,
      buttonState: 'error',
      formToken: nextFormToken,
      formValues: preservedValues,
    });
  }
}

export function renderAdminMessages(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const statusFilter = req.query.status === 'unread' || req.query.status === 'read'
    ? req.query.status
    : 'all';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const messages = listContactMessages({ status: statusFilter, search });

  res.render('pages/admin-messages', {
    ...ADMIN_BRAND_LOCALS,
    title: 'Messages — Admin Console — HF Studio',
    messages,
    filters: { status: statusFilter, search },
    notice: typeof req.query.notice === 'string' ? req.query.notice : null,
    superAdminCounts: getSuperAdminCounts(),
    activeNav: 'messages',
  });
}

export function renderAdminMessageDetail(req, res, {
  status = 200,
  error = null,
  success = null,
} = {}) {
  const messageItem = getContactMessageById(req.params.id);
  if (!messageItem) {
    res.status(404).render('pages/not-found', {
      ...ADMIN_BRAND_LOCALS,
      title: 'Message Not Found — HF Studio',
      platformName: 'HF Studio',
      path: req.originalUrl,
    });
    return;
  }

  res.status(status).render('pages/admin-message-detail', {
    ...ADMIN_BRAND_LOCALS,
    title: `${messageItem.subject} — Messages — HF Studio`,
    messageItem,
    error,
    success,
    superAdminCounts: getSuperAdminCounts(),
    activeNav: 'messages',
  });
}

export function handleAdminMessageStatus(req, res) {
  const nextStatus = req.body?.status === 'unread' ? 'unread' : 'read';
  const returnToDetail = req.body?.returnTo === 'detail';
  try {
    updateContactMessageStatus({
      actorUserId: req.auth.user.id,
      messageId: req.params.id,
      status: nextStatus,
    });
    if (returnToDetail) {
      res.redirect(302, `/admin/messages/${encodeURIComponent(req.params.id)}?notice=status-updated`);
      return;
    }
    res.redirect(302, '/admin/messages?notice=status-updated');
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const messageItem = getContactMessageById(req.params.id);
    if (!messageItem) {
      res.redirect(302, '/admin/messages?notice=message-missing');
      return;
    }
    const safeError = status < 500 && err?.message
      ? err.message
      : 'Unable to update message status.';
    renderAdminMessageDetail(req, res, {
      status,
      error: safeError,
    });
  }
}

export function handleAdminDeleteMessage(req, res) {
  try {
    deleteContactMessage({
      actorUserId: req.auth.user.id,
      messageId: req.params.id,
    });
    res.redirect(302, '/admin/messages?notice=message-deleted');
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const messageItem = getContactMessageById(req.params.id);
    if (!messageItem) {
      res.redirect(302, '/admin/messages?notice=message-missing');
      return;
    }
    const safeError = status < 500 && err?.message
      ? err.message
      : 'Unable to delete message.';
    renderAdminMessageDetail(req, res, {
      status,
      error: safeError,
    });
  }
}

export function apiListMessages(req, res) {
  const statusFilter = req.query.status === 'unread' || req.query.status === 'read'
    ? req.query.status
    : 'all';
  const search = typeof req.query.q === 'string' ? req.query.q.slice(0, 120) : '';
  const messages = listContactMessages({ status: statusFilter, search });
  res.status(200).json({
    messages,
    unreadCount: getUnreadContactMessageCount(),
  });
}

export function apiUpdateMessageStatus(req, res) {
  const messageItem = updateContactMessageStatus({
    actorUserId: req.auth.user.id,
    messageId: req.params.id,
    status: req.body?.status,
  });
  res.status(200).json({ message: messageItem });
}

export function apiDeleteMessage(req, res) {
  const result = deleteContactMessage({
    actorUserId: req.auth.user.id,
    messageId: req.params.id,
  });
  res.status(200).json(result);
}
