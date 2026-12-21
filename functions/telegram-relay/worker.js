// Прокси для синхронизации plusminus.json из браузера/Telegram Mini App.
// Яндекс.Диск отклоняет браузерные запросы на upload/download-ссылки из-за
// заголовка Origin, поэтому оба запроса к файлу делает Worker.

const YANDEX_API = 'https://cloud-api.yandex.net/v1/disk/resources';
const SYNC_PATH = 'app:/plusminus.json';
const MAX_BODY_BYTES = 1024 * 1024;
const TELEGRAM_API = 'https://api.telegram.org';

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(origin)
    }
  });
}

function tokenFrom(request) {
  const authorization = request.headers.get('Authorization') || '';
  return authorization.replace(/^(OAuth|Bearer)\s+/i, '').trim();
}

async function proxyTelegram(request, url, origin) {
  const token = (request.headers.get('X-Telegram-Token') || '').trim();
  if (!token) return json({ error: 'Не передан токен Telegram' }, 401, origin);

  const suffix = url.pathname.slice('/telegram'.length);
  if (!suffix || !suffix.startsWith('/')) return json({ error: 'Not found' }, 404, origin);

  const target = suffix.startsWith('/file/')
    ? TELEGRAM_API + '/file/bot' + token + '/' + suffix.slice('/file/'.length)
    : TELEGRAM_API + '/bot' + token + suffix;
  const headers = new Headers(request.headers);
  headers.delete('x-telegram-token');
  headers.delete('host');
  headers.delete('origin');
  headers.delete('referer');
  headers.delete('x-forwarded-for');
  headers.delete('x-real-ip');
  headers.delete('cf-connecting-ip');
  headers.delete('cf-ipcountry');
  headers.delete('cf-ray');
  headers.delete('cf-visitor');
  headers.set('accept-encoding', 'identity');

  const init = {
    method: request.method,
    headers,
    redirect: 'follow'
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') init.body = request.body;

  let response;
  try {
    response = await fetch(target + url.search, init);
  } catch (error) {
    return json({ error: 'Не удалось связаться с Telegram', detail: error && error.message ? error.message : '' }, 502, origin);
  }

  const outHeaders = new Headers(response.headers);
  outHeaders.delete('content-encoding');
  outHeaders.set('Access-Control-Allow-Origin', origin || '*');
  outHeaders.set('Vary', 'Origin');
  return new Response(response.body, { status: response.status, headers: outHeaders });
}

async function responseDetail(response) {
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
      detail: await responseDetail(metaResponse)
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
      detail: await responseDetail(fileResponse)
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
      detail: await responseDetail(metaResponse)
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

  // Для upload-ссылки OAuth-токен не нужен, а Origin, наоборот, запрещён.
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
      detail: await responseDetail(uploadResponse)
    };
  }
  return { ok: true };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (url.pathname === '/telegram' || url.pathname.startsWith('/telegram/')) {
      return await proxyTelegram(request, url, origin);
    }

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
      return json({ ok: true, service: 'plusminus-sync' }, 200, origin);
    }

    if (request.method !== 'POST' || (url.pathname !== '/upload' && url.pathname !== '/download')) {
      return json({ error: 'Not found' }, 404, origin);
    }

    const token = tokenFrom(request);
    if (!token) {
      return json({ error: 'Не передан токен Яндекса' }, 401, origin);
    }

    if (url.pathname === '/download') {
      const result = await downloadFile(token);
      if (result.notFound) {
        return json({ error: 'Файл plusminus.json на Диске не найден' }, 404, origin);
      }
      if (result.error) {
        return json({
          error: result.error,
          yandexStatus: result.yandexStatus,
          detail: result.detail
        }, result.errorStatus || 502, origin);
      }
      return new Response(result.text, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          ...corsHeaders(origin)
        }
      });
    }

    const body = await request.text();
    if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) {
      return json({ error: 'Файл слишком большой' }, 413, origin);
    }

    const result = await uploadFile(token, body);
    if (result.error) {
      return json({
        error: result.error,
        yandexStatus: result.yandexStatus,
        detail: result.detail
      }, result.errorStatus || 502, origin);
    }
    return json({ ok: true }, 200, origin);
  }
};
