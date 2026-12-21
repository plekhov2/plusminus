export const CLIENT_ID = '1fc57a6763b14524bf41f766037f5947';
export const OAUTH_URL = 'https://oauth.yandex.ru/authorize';
export const OAUTH_REDIRECT = new URL('oauth.html', new URL('./', document.baseURI)).href;
export const SYNC_PATH = 'app:/plusminus.json';

export function buildAuthUrl() {
  const params = new URLSearchParams({
    response_type: 'token',
    client_id: CLIENT_ID,
    redirect_uri: OAUTH_REDIRECT
  });
  return OAUTH_URL + '?' + params.toString();
}
