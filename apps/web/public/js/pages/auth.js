function initPasswordToggles() {
  const buttons = document.querySelectorAll('[data-toggle-password]');
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.togglePassword;
      const input = targetId ? document.getElementById(targetId) : null;
      if (!input) return;
      const showing = input.type === 'text';
      const nextShowing = !showing;
      input.type = nextShowing ? 'text' : 'password';
      btn.setAttribute('aria-label', nextShowing ? 'Hide password' : 'Show password');
      btn.setAttribute('aria-pressed', String(nextShowing));
      if (btn.hasAttribute('data-toggle-icon')) {
        const showIcon = btn.querySelector('.login-toggle-icon--show');
        const hideIcon = btn.querySelector('.login-toggle-icon--hide');
        if (showIcon) showIcon.toggleAttribute('hidden', nextShowing);
        if (hideIcon) hideIcon.toggleAttribute('hidden', !nextShowing);
      } else {
        btn.textContent = nextShowing ? 'Hide' : 'Show';
      }
    });
  }
}

function initPasswordConfirmValidation() {
  const pairs = [
    ['[data-register-form]', '#register-password', '#register-confirm-password'],
    ['[data-reset-password-form]', '#reset-new-password', '#reset-confirm-password'],
  ];

  for (const [formSel, pwSel, confirmSel] of pairs) {
    const form = document.querySelector(formSel);
    if (!form) continue;
    const passwordInput = form.querySelector(pwSel);
    const confirmInput = form.querySelector(confirmSel);
    if (!passwordInput || !confirmInput) continue;

    const syncMatch = () => {
      if (confirmInput.value && passwordInput.value !== confirmInput.value) {
        confirmInput.setCustomValidity('Passwords do not match.');
      } else {
        confirmInput.setCustomValidity('');
      }
    };

    passwordInput.addEventListener('input', syncMatch);
    confirmInput.addEventListener('input', syncMatch);
  }
}

function getClientValidationLabel(form, fallbackLabel) {
  const invalid = form.querySelector(':invalid');
  if (!invalid) return fallbackLabel;

  const name = invalid.getAttribute('name') || '';
  if (invalid.validity.customError) {
    return 'Passwords mismatch';
  }
  if (invalid.validity.valueMissing) {
    if (name === 'email') return 'Email required';
    if (name === 'password' || name === 'newPassword') return 'Password required';
    if (name === 'confirmPassword') return 'Confirm password';
    if (name === 'identifier') return 'Enter account';
    if (name === 'username') return 'Username required';
    if (name === 'displayName') return 'Name required';
    if (name === 'name') return 'Name required';
    if (name === 'subject') return 'Subject required';
    if (name === 'message') return 'Message required';
    if (name === 'secret') return 'Secret required';
    return fallbackLabel;
  }
  if (invalid.validity.typeMismatch && invalid.type === 'email') {
    return 'Invalid email';
  }
  if (invalid.validity.tooShort) {
    if (name === 'password' || name === 'newPassword' || name === 'confirmPassword') return 'Password too short';
    if (name === 'username') return 'Username too short';
    if (name === 'message') return 'Message too short';
    return 'Input too short';
  }
  if (invalid.validity.patternMismatch && name === 'username') {
    return 'Check username';
  }
  return fallbackLabel;
}

function setButtonStatus(btn, liveEl, { text, state = 'idle', disabled = false, busy = false, announce = '' }) {
  btn.textContent = text;
  btn.dataset.state = state;
  btn.disabled = disabled;
  btn.setAttribute('aria-busy', String(busy));
  if (liveEl) {
    liveEl.textContent = announce || text;
  }
}

function initInlineFeedbackForms() {
  const forms = document.querySelectorAll('[data-inline-feedback-form]');
  for (const form of forms) {
    const submitBtn = form.querySelector('[data-submit-btn]');
    if (!submitBtn) continue;

    const liveEl = form.querySelector('[data-auth-live]');
    const idleLabel = submitBtn.dataset.idleLabel || submitBtn.textContent.trim();
    const loadingLabel = submitBtn.dataset.loadingLabel || 'Submitting...';
    const errorLabel = submitBtn.dataset.errorLabel || 'Failed';
    const successLabel = submitBtn.dataset.successLabel || 'Success';
    const redirectDelayMs = Number(submitBtn.dataset.redirectDelayMs || 280);
    const resetDelayMs = Number(submitBtn.dataset.resetDelayMs || 2800);
    const keepDisabledOnSuccessMs = Number(submitBtn.dataset.successCooldownMs || 3200);

    let activeTimer = null;
    let inFlight = false;

    const clearTimer = () => {
      if (activeTimer) {
        window.clearTimeout(activeTimer);
        activeTimer = null;
      }
    };

    const scheduleRestore = (delayMs) => {
      clearTimer();
      activeTimer = window.setTimeout(() => {
        setButtonStatus(submitBtn, liveEl, {
          text: idleLabel,
          state: 'idle',
          disabled: false,
          busy: false,
          announce: '',
        });
      }, delayMs);
    };

    // If the server returned an initial SSR status (non-JS reload / rate-limit render), restore cleanly.
    const initialState = submitBtn.dataset.state;
    if (initialState === 'error' || initialState === 'success') {
      scheduleRestore(initialState === 'success' ? keepDisabledOnSuccessMs : resetDelayMs);
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (inFlight) return;

      clearTimer();

      if (!form.checkValidity()) {
        const shortLabel = getClientValidationLabel(form, errorLabel);
        const invalidEl = form.querySelector(':invalid');
        const msg = invalidEl?.validationMessage || shortLabel;
        setButtonStatus(submitBtn, liveEl, {
          text: shortLabel,
          state: 'error',
          disabled: false,
          busy: false,
          announce: msg,
        });
        invalidEl?.focus({ preventScroll: true });
        scheduleRestore(resetDelayMs);
        return;
      }

      inFlight = true;
      setButtonStatus(submitBtn, liveEl, {
        text: loadingLabel,
        state: 'loading',
        disabled: true,
        busy: true,
        announce: loadingLabel,
      });

      try {
        const formData = new FormData(form);
        const body = new URLSearchParams();
        for (const [key, value] of formData.entries()) {
          body.append(key, String(value));
        }

        const response = await fetch(form.getAttribute('action') || window.location.pathname, {
          method: (form.getAttribute('method') || 'POST').toUpperCase(),
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-HF-Inline-Feedback': '1',
          },
          credentials: 'same-origin',
          body: body.toString(),
        });

        let payload = null;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }

        if (payload?.formToken) {
          const tokenInput = form.querySelector('input[name="_formToken"]');
          if (tokenInput) tokenInput.value = payload.formToken;
        }

        if (response.ok && payload?.ok) {
          const label = payload.statusText || successLabel;
          setButtonStatus(submitBtn, liveEl, {
            text: label,
            state: 'success',
            disabled: true,
            busy: false,
            announce: payload.message || label,
          });

          if (payload.resetForm) {
            form.reset();
            if (payload.formToken) {
              const tokenInput = form.querySelector('input[name="_formToken"]');
              if (tokenInput) tokenInput.value = payload.formToken;
            }
          }

          if (payload.redirectTo) {
            window.setTimeout(() => {
              window.location.assign(payload.redirectTo);
            }, redirectDelayMs);
            return;
          }

          inFlight = false;
          scheduleRestore(keepDisabledOnSuccessMs);
          return;
        }

        const label = payload?.statusText || errorLabel;
        setButtonStatus(submitBtn, liveEl, {
          text: label,
          state: 'error',
          disabled: false,
          busy: false,
          announce: payload?.message || label,
        });
        inFlight = false;
        scheduleRestore(resetDelayMs);
      } catch {
        setButtonStatus(submitBtn, liveEl, {
          text: errorLabel,
          state: 'error',
          disabled: false,
          busy: false,
          announce: 'Network error. Please try again.',
        });
        inFlight = false;
        scheduleRestore(resetDelayMs);
      }
    });
  }
}

function initSingleSubmitForms() {
  const forms = document.querySelectorAll('[data-auth-form]:not([data-inline-feedback-form])');
  for (const form of forms) {
    form.addEventListener('submit', () => {
      const submitBtn = form.querySelector('[data-submit-btn]');
      if (submitBtn) {
        submitBtn.disabled = true;
      }
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initPasswordToggles();
  initPasswordConfirmValidation();
  initInlineFeedbackForms();
  initSingleSubmitForms();
});
