import { SYNC_PATH, UPLOAD_PROXY, DOWNLOAD_PROXY } from './config.js';

const API = 'https://cloud-api.yandex.net/v1/disk/resources';
const TIMEOUT_MS = 45000;

export class SyncError extends Error {
  constructor(status, message) {
    super(message || 'Ошибка синхронизации');
    this.name = 'SyncError';
    this.status = Number(status) || 0;
  }
}

function authHeaders(token, extra) {
  return {
    Authorization: 'OAuth ' + token,
    Accept: 'application/json',
    ...(extra || {})
  };
}

async function fetchTimed(url, options, step) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (e) {
    if (e && e.name === 'AbortError') {
      throw new SyncError(0, 'Яндекс.Диск не ответил вовремя (' + step + ')');
    }
    throw new SyncError(0, 'Сетевая ошибка (' + step + '): ' + (e && e.message ? e.message : 'fetch failed'));
  } finally {
    clearTimeout(timer);
  }
}

async function readError(resp) {
  try {
    const text = await resp.text();
    if (!text) return '';
    try {
      const parsed = JSON.parse(text);
      return parsed.message || parsed.description || parsed.error || text;
    } catch {
      return text;
    }
  } catch {
    return '';
  }
}

async function apiJson(url, token, step) {
  const resp = await fetchTimed(url, { headers: authHeaders(token) }, step);
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const detail = await readError(resp);
    throw new SyncError(resp.status, 'Яндекс.Диск: ' + (detail || ('ошибка ' + resp.status)));
  }
  return resp.json();
}

export async function downloadRemote(token) {
  if (DOWNLOAD_PROXY) {
    const resp = await fetchTimed(DOWNLOAD_PROXY, {
      method: 'POST',
      headers: { 'X-Yandex-Token': token }
    }, 'download proxy');
    if (resp.status === 404) return null;
    if (!resp.ok) {
      const detail = await readError(resp);
      throw new SyncError(resp.status, 'Не удалось скачать файл с Диска' + (detail ? ': ' + detail : ''));
    }
    return resp.text();
  }

  const meta = await apiJson(API + '/download?path=' + encodeURIComponent(SYNC_PATH), token, 'download API');
  if (!meta) return null;
  if (!meta.href) throw new SyncError(0, 'Яндекс.Диск не вернул ссылку на скачивание');

  const resp = await fetchTimed(meta.href, { headers: authHeaders(token) }, 'download file');
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const detail = await readError(resp);
    throw new SyncError(resp.status, 'Не удалось скачать файл с Диска' + (detail ? ': ' + detail : ''));
  }
  return resp.text();
}

export async function uploadRemote(token, content) {
  if (UPLOAD_PROXY) {
    const resp = await fetchTimed(UPLOAD_PROXY, {
      method: 'POST',
      headers: { 'X-Yandex-Token': token, 'Content-Type': 'application/json' },
      body: content
    }, 'upload proxy');
    if (!resp.ok) {
      const detail = await readError(resp);
      throw new SyncError(resp.status, 'Не удалось загрузить файл на Диск' + (detail ? ': ' + detail : ''));
    }
    return;
  }

  const meta = await apiJson(
    API + '/upload?path=' + encodeURIComponent(SYNC_PATH) + '&overwrite=true',
    token, 'upload API'
  );
  if (!meta || !meta.href) {
    throw new SyncError(404, 'Папка приложения на Яндекс.Диске недоступна');
  }

  const resp = await fetchTimed(meta.href, {
    method: 'PUT',
    headers: authHeaders(token, { 'Content-Type': 'application/json' }),
    body: content
  }, 'upload file');
  if (!resp.ok) {
    const detail = await readError(resp);
    throw new SyncError(resp.status, 'Не удалось загрузить файл на Диск' + (detail ? ': ' + detail : ''));
  }
}

/**
 * Скачивает файл, сливает с локальными данными, генерирует повторяющиеся
 * операции за текущий месяц и загружает объединённый файл обратно.
 */
export async function syncStore(store, token, month) {
  if (!token) throw new SyncError(401, 'Сначала войдите в Яндекс');

  const remote = await downloadRemote(token);
  let merged = false;
  if (remote && remote.trim()) {
    let parsed;
    try {
      parsed = JSON.parse(remote);
    } catch {
      throw new SyncError(0, 'Файл plusminus.json на Диске повреждён');
    }
    if (!parsed || typeof parsed !== 'object') {
      throw new SyncError(0, 'Файл plusminus.json на Диске имеет неверный формат');
    }
    store.merge(parsed);
    merged = true;
  }

  store.generateRecurring(month);
  await uploadRemote(token, JSON.stringify(store.data));
  return { merged };
}
