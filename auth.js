const TOKEN_KEY = 'pm.token';
const OAUTH_ERROR_KEY = 'pm.oauth.error';
const OAUTH_RETURN_KEY = 'pm.oauth.return';

export function getToken() {
  try {
    return (localStorage.getItem(TOKEN_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setToken(token) {
  try {
    localStorage.setItem(TOKEN_KEY, String(token || '').trim());
  } catch {
    // ignore
  }
}

export function clearToken() {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

export function setOAuthError(message) {
  try {
    localStorage.setItem(OAUTH_ERROR_KEY, String(message || ''));
  } catch {
    // ignore
  }
}

export function takeOAuthError() {
  try {
    const value = localStorage.getItem(OAUTH_ERROR_KEY) || '';
    localStorage.removeItem(OAUTH_ERROR_KEY);
    return value;
  } catch {
    return '';
  }
}

export function markOAuthReturn() {
  try {
    localStorage.setItem(OAUTH_RETURN_KEY, '1');
  } catch {
    // ignore
  }
}

export function takeOAuthReturn() {
  try {
    const value = localStorage.getItem(OAUTH_RETURN_KEY) === '1';
    localStorage.removeItem(OAUTH_RETURN_KEY);
    return value;
  } catch {
    return false;
  }
}
