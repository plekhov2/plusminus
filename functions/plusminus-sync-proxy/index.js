// Yandex Cloud Function: прокси для синхронизации plusminus.json.
// Вызывается из Telegram Mini App по HTTPS. Токен Яндекса приходит в
// заголовке X-Yandex-Token, чтобы не конфликтовать с авторизацией
// Cloud Functions/SberCloud.

const crypto = require('crypto');

const YANDEX_API = 'https://cloud-api.yandex.net/v1/disk/resources';
const SYNC_PATH = 'app:/plusminus.json';
const MAX_BODY_BYTES = 1024 * 1024;
const TELEGRAM_API = 'https://plusminus-sync.plekhov2.workers.dev/telegram';
const MAX_TELEGRAM_FILE_BYTES = 2 * 1024 * 1024;
const INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60;

function getHeader(event, name) {
  const headers = event.headers || {};
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      const value = headers[key];
      return Array.isArray(value) ? value[0] : value;
    }
  }
  return '';
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'X-Yandex-Token, Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function json(statusCode, data, origin) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(origin)
    },
    body: JSON.stringify(data)
  };
}

function telegramBotToken() {
  const value = process.env.TELEGRAM_BOT_TOKEN;
  return typeof value === 'string' ? value.trim() : '';
}

async function telegramGetMe(botToken) {
  if (!botToken) return { ok: false, error: 'no_token' };
  try {
    const response = await fetch(TELEGRAM_API + '/getMe', {
      headers: { 'X-Telegram-Token': botToken }
    });
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok || !data || !data.ok) {
      return {
        ok: false,
        status: response.status,
        error: data && data.description ? data.description : 'invalid response'
      };
    }
    return { ok: true, username: data.result && data.result.username };
  } catch (error) {
    const cause = error && error.cause;
    return {
      ok: false,
      error: cause && (cause.code || cause.message) ? (cause.code || cause.message) : (error && error.message ? error.message : 'network')
    };
  }
}

function parseEventBody(event) {
  let body = event.body || '';
  if (event.isBase64Encoded) body = Buffer.from(body, 'base64').toString('utf8');
  return body;
}

function validateInitData(initData, botToken) {
  if (!initData || typeof initData !== 'string') return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  const pairs = [];
  for (const [key, value] of params) pairs.push([key, value]);
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const dataCheckString = pairs.map(([key, value]) => key + '=' + value).join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computed = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(String(hash).toLowerCase(), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  const authDate = Number(params.get('auth_date') || 0);
  const now = Math.floor(Date.now() / 1000);
  if (!authDate || authDate > now + 300 || now - authDate > INIT_DATA_MAX_AGE_SECONDS) return null;

  let user;
  try {
    user = JSON.parse(params.get('user') || 'null');
  } catch {
    return null;
  }
  if (!user || !user.id) return null;
  return { user, authDate };
}

function safeTelegramFilename(name) {
  let value = String(name || '').replace(/\\/g, '/').split('/').pop();
  value = value.replace(/[^\w.\-А-Яа-яЁё ]+/g, '_').trim();
  if (!value) value = 'PlusMinus.xlsx';
  if (!/\.xlsx$/i.test(value)) value += '.xlsx';
  return value.slice(0, 120);
}

async function sendTelegramDocument(botToken, userId, filename, buffer) {
  const form = new FormData();
  form.append('chat_id', String(userId));
  form.append('caption', 'Экспорт «Плюс-Минус»');
  form.append(
    'document',
    new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    filename
  );

  let response;
  try {
    response = await fetch(TELEGRAM_API + '/sendDocument', {
      method: 'POST',
      headers: { 'X-Telegram-Token': botToken },
      body: form
    });
  } catch {
    return { error: 'Не удалось связаться с Telegram' };
  }

  let data;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok || !data || !data.ok) {
    return {
      error: 'Telegram не принял файл',
      detail: data && data.description ? data.description : ''
    };
  }
  return { ok: true, messageId: data.result && data.result.message_id };
}

async function latestTelegramExcel(botToken, userId) {
  let response;
  try {
    response = await fetch(
      TELEGRAM_API + '/getUpdates?limit=100&timeout=1',
      { headers: { 'X-Telegram-Token': botToken } }
    );
  } catch {
    return { error: 'Не удалось связаться с Telegram' };
  }

  let data;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok || !data || !data.ok) {
    return {
      error: 'Telegram не отдал список сообщений',
      status: response.status,
      detail: data && data.description ? data.description : ''
    };
  }

  const candidates = [];
  for (const update of data.result || []) {
    const message = update.message;
    if (!message || !message.document) continue;
    if (!message.from || String(message.from.id) !== String(userId)) continue;
    if (message.chat && String(message.chat.id) !== String(userId)) continue;
    const name = message.document.file_name || '';
    if (!/\.(xlsx|xls)$/i.test(name)) continue;
    if (Number(message.document.file_size || 0) > MAX_TELEGRAM_FILE_BYTES) continue;
    candidates.push(update);
  }
  candidates.sort((a, b) => Number(b.update_id) - Number(a.update_id));
  if (candidates.length === 0) return { notFound: true };

  const message = candidates[0].message;
  let fileResponse;
  try {
    fileResponse = await fetch(
      TELEGRAM_API + '/getFile?file_id=' +
      encodeURIComponent(message.document.file_id),
      { headers: { 'X-Telegram-Token': botToken } }
    );
  } catch {
    return { error: 'Не удалось связаться с Telegram' };
  }
  let fileData;
  try {
    fileData = await fileResponse.json();
  } catch {
    fileData = null;
  }
  if (!fileResponse.ok || !fileData || !fileData.ok || !fileData.result || !fileData.result.file_path) {
    return {
      error: 'Telegram не выдал файл',
      status: fileResponse.status,
      detail: fileData && fileData.description ? fileData.description : ''
    };
  }

  const filePath = String(fileData.result.file_path)
    .split('/').map(encodeURIComponent).join('/');
  let download;
  try {
    download = await fetch(TELEGRAM_API + '/file/' + filePath, {
      headers: { 'X-Telegram-Token': botToken }
    });
  } catch {
    return { error: 'Не удалось скачать файл из Telegram' };
  }
  if (!download.ok) {
    return { error: 'Не удалось скачать файл из Telegram', status: download.status };
  }
  const buffer = Buffer.from(await download.arrayBuffer());
  if (!buffer.length || buffer.length > MAX_TELEGRAM_FILE_BYTES) {
    return { error: 'Файл пустой или слишком большой' };
  }
  return {
    filename: message.document.file_name || 'import.xlsx',
    contentBase64: buffer.toString('base64'),
    size: buffer.length,
    messageDate: message.date
  };
}

async function handleTelegramAction(action, bodyText, origin) {
  const botToken = telegramBotToken();
  if (!botToken) {
    return json(503, { error: 'Telegram-бот не настроен в облачной функции' }, origin);
  }

  let payload;
  try {
    payload = JSON.parse(bodyText || '{}');
  } catch {
    return json(400, { error: 'Некорректный JSON' }, origin);
  }

  const auth = validateInitData(payload && payload.initData, botToken);
  if (!auth) {
    return json(401, { error: 'Не удалось проверить данные Telegram. Переоткройте Mini App.' }, origin);
  }
  const userId = auth.user.id;

  if (action === 'telegram-import') {
    const result = await latestTelegramExcel(botToken, userId);
    if (result.notFound) {
      return json(404, {
        error: 'В чате с ботом нет Excel-файла. Отправьте .xlsx боту и повторите.'
      }, origin);
    }
    if (result.error) {
      return json(result.status === 409 ? 409 : 502, {
        error: result.error,
        detail: result.detail
      }, origin);
    }
    return json(200, {
      ok: true,
      filename: result.filename,
      contentBase64: result.contentBase64,
      size: result.size,
      messageDate: result.messageDate
    }, origin);
  }

  const filename = safeTelegramFilename(payload.filename);
  const encoded = typeof payload.contentBase64 === 'string' ? payload.contentBase64 : '';
  if (!encoded) return json(400, { error: 'Не передан Excel-файл' }, origin);

  const buffer = Buffer.from(encoded, 'base64');
  if (!buffer.length) return json(400, { error: 'Excel-файл пустой' }, origin);
  if (buffer.length > MAX_TELEGRAM_FILE_BYTES) {
    return json(413, { error: 'Excel-файл слишком большой' }, origin);
  }

  const result = await sendTelegramDocument(botToken, userId, filename, buffer);
  if (result.error) {
    return json(502, { error: result.error, detail: result.detail }, origin);
  }
  return json(200, { ok: true, messageId: result.messageId, filename, size: buffer.length }, origin);
}

async function detail(response) {
  try {
    const text = await response.text();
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

async function downloadFile(token) {
  const metaResponse = await fetch(
    YANDEX_API + '/download?path=' + encodeURIComponent(SYNC_PATH),
    {
      headers: {
        Authorization: 'OAuth ' + token,
        Accept: 'application/json'
      }
    }
  );

  if (metaResponse.status === 404) return { notFound: true };
  if (!metaResponse.ok) {
    return {
      errorStatus: metaResponse.status === 401 || metaResponse.status === 403 ? metaResponse.status : 502,
      error: 'Яндекс.Диск не выдал ссылку на скачивание',
      yandexStatus: metaResponse.status,
      detail: await detail(metaResponse)
    };
  }

  let meta;
  try {
    meta = await metaResponse.json();
  } catch {
    return { errorStatus: 502, error: 'Яндекс.Диск вернул некорректный ответ' };
  }
  if (!meta || !meta.href) {
    return { errorStatus: 502, error: 'Яндекс.Диск не вернул ссылку на скачивание' };
  }

  const fileResponse = await fetch(meta.href, {
    headers: {
      Authorization: 'OAuth ' + token,
      Accept: 'application/json'
    }
  });
  if (fileResponse.status === 404) return { notFound: true };
  if (!fileResponse.ok) {
    return {
      errorStatus: fileResponse.status === 401 || fileResponse.status === 403 ? fileResponse.status : 502,
      error: 'Не удалось скачать plusminus.json с Яндекс.Диска',
      yandexStatus: fileResponse.status,
      detail: await detail(fileResponse)
    };
  }
  return { text: await fileResponse.text() };
}

async function uploadFile(token, body) {
  const metaResponse = await fetch(
    YANDEX_API + '/upload?path=' + encodeURIComponent(SYNC_PATH) + '&overwrite=true',
    {
      headers: {
        Authorization: 'OAuth ' + token,
        Accept: 'application/json'
      }
    }
  );

  if (!metaResponse.ok) {
    return {
      errorStatus: metaResponse.status === 401 || metaResponse.status === 403 ? metaResponse.status : 502,
      error: 'Яндекс.Диск не выдал ссылку для загрузки',
      yandexStatus: metaResponse.status,
      detail: await detail(metaResponse)
    };
  }

  let meta;
  try {
    meta = await metaResponse.json();
  } catch {
    return { errorStatus: 502, error: 'Яндекс.Диск вернул некорректный ответ' };
  }
  if (!meta || !meta.href) {
    return { errorStatus: 502, error: 'Яндекс.Диск не вернул ссылку для загрузки' };
  }

  // Upload-ссылка Яндекса не принимает OAuth-токен и Origin.
  const uploadResponse = await fetch(meta.href, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body
  });
  if (!uploadResponse.ok) {
    return {
      errorStatus: uploadResponse.status === 401 || uploadResponse.status === 403 ? uploadResponse.status : 502,
      error: 'Не удалось загрузить plusminus.json на Яндекс.Диск',
      yandexStatus: uploadResponse.status,
      detail: await detail(uploadResponse)
    };
  }
  return { ok: true };
}

exports.handler = async function (event) {
  const method = (event.httpMethod || 'GET').toUpperCase();
  const path = event.path || '';
  const action = (event.queryStringParameters && event.queryStringParameters.action) || '';
  const origin = getHeader(event, 'origin');

  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders(origin), body: '' };
  }

  if (method === 'GET' && (action === 'health' || action === '' || path.endsWith('/health'))) {
    const info = { ok: true, service: 'plusminus-sync-proxy' };
    const botToken = telegramBotToken();
    if (botToken) {
      const me = await telegramGetMe(botToken);
      if (me && me.ok) {
        info.telegram = 'ok:' + (me.username || 'configured');
      } else {
        info.telegram = 'error' + (me && me.status ? ':' + me.status : '') + (me && me.error ? ':' + me.error : '');
      }
    }
    return json(200, info, origin);
  }

  if (method !== 'POST') {
    return json(404, { error: 'Not found' }, origin);
  }

  const bodyText = parseEventBody(event);
  if (action === 'telegram-export' || action === 'telegram-import') {
    if (Buffer.byteLength(bodyText, 'utf8') > MAX_TELEGRAM_FILE_BYTES * 2) {
      return json(413, { error: 'Файл слишком большой' }, origin);
    }
    return await handleTelegramAction(action, bodyText, origin);
  }

  const token = getHeader(event, 'x-yandex-token') ||
    getHeader(event, 'authorization').replace(/^(OAuth|Bearer)\s+/i, '').trim();
  if (!token) {
    return json(401, { error: 'Не передан токен Яндекса' }, origin);
  }

  if (action === 'download' || path.endsWith('/download')) {
    const result = await downloadFile(token);
    if (result.notFound) {
      return json(404, { error: 'Файл plusminus.json на Диске не найден' }, origin);
    }
    if (result.error) {
      return json(result.errorStatus || 502, {
        error: result.error,
        yandexStatus: result.yandexStatus,
        detail: result.detail
      }, origin);
    }
    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...corsHeaders(origin)
      },
      body: result.text
    };
  }

  if (action !== 'upload' && !path.endsWith('/upload')) {
    return json(404, { error: 'Not found' }, origin);
  }

  if (Buffer.byteLength(bodyText, 'utf8') > MAX_BODY_BYTES) {
    return json(413, { error: 'Файл слишком большой' }, origin);
  }

  const result = await uploadFile(token, bodyText);
  if (result.error) {
    return json(result.errorStatus || 502, {
      error: result.error,
      yandexStatus: result.yandexStatus,
      detail: result.detail
    }, origin);
  }
  return json(200, { ok: true }, origin);
};
