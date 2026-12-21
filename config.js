export const CLIENT_ID = '1fc57a6763b14524bf41f766037f5947';
export const OAUTH_URL = 'https://oauth.yandex.ru/authorize';
export const OAUTH_REDIRECT = new URL('oauth.html', new URL('./', document.baseURI)).href;
export const SYNC_PATH = 'app:/plusminus.json';
// Загрузка в Яндекс.Диск из браузера блокируется API (Origin), поэтому
// upload/download идут через небольшую облачную функцию Яндекс Облака,
// которая делает серверный запрос к API Диска.
export const UPLOAD_PROXY = 'https://functions.yandexcloud.net/d4eeim6tpbpuruskulr5?action=upload';
export const DOWNLOAD_PROXY = 'https://functions.yandexcloud.net/d4eeim6tpbpuruskulr5?action=download';
export const BOT_PROXY = 'https://functions.yandexcloud.net/d4eeim6tpbpuruskulr5';

export function buildAuthUrl() {
  const params = new URLSearchParams({
    response_type: 'token',
    client_id: CLIENT_ID,
    redirect_uri: OAUTH_REDIRECT
  });
  return OAUTH_URL + '?' + params.toString();
}
