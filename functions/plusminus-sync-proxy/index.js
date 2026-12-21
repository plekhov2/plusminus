// Yandex Cloud Function: прокси для синхронизации plusminus.json.
// Вызывается из Telegram Mini App по HTTPS. Токен Яндекса приходит в
// заголовке X-Yandex-Token, чтобы не конфликтовать с авторизацией
// Cloud Functions/SberCloud.

const YANDEX_API = 'https://cloud-api.yandex.net/v1/disk/resources';
const SYNC_PATH = 'app:/plusminus.json';
const MAX_BODY_BYTES = 1024 * 1024;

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
    return json(200, { ok: true, service: 'plusminus-sync-proxy' }, origin);
  }

  if (method !== 'POST') {
    return json(404, { error: 'Not found' }, origin);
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

  let body = event.body || '';
  if (event.isBase64Encoded) {
    body = Buffer.from(body, 'base64').toString('utf8');
  }
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) {
    return json(413, { error: 'Файл слишком большой' }, origin);
  }

  const result = await uploadFile(token, body);
  if (result.error) {
    return json(result.errorStatus || 502, {
      error: result.error,
      yandexStatus: result.yandexStatus,
      detail: result.detail
    }, origin);
  }
  return json(200, { ok: true }, origin);
};
