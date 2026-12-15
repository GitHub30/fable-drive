import { joinPath } from './paths.js';

export const TOOLS = ['curl', 'wget', 'fetch', 'powershell'];
export const TOOL_NAMES = { curl: 'curl', wget: 'wget', fetch: 'fetch API', powershell: 'PowerShell' };

/**
 * The same operations the app performs, as commands for a terminal or a script: [[text key, command], …].
 * `c` is the client of a proxy and `dir` the folder the examples work in. The token itself is never written
 * out: the first line stores it in a variable, to be filled in by the reader.
 */
export function commandsFor(tool, c, dir) {
  const api = (name, params, isDir) => c.url(joinPath(dir, name), params, isDir);
  const urls = {
    list: c.url(dir, undefined, true),
    upload: api('photo.jpg'),
    download: c.directUrl(joinPath(dir, 'photo.jpg')),
    mkdir: api('docs', { action: 'mkdir' }),
    rename: api('a.txt', { action: 'rename', to: 'b.txt' }),
    delete: api('b.txt'),
    zip: api('docs', { action: 'zip' }),
    unzip: api('docs.zip', { action: 'unzip' }),
  };
  // In the top folder a form goes to the proxy's address as it is.
  const form = urls.list === c.proxy.url + '/' ? c.proxy.url : urls.list;
  const token = !!c.proxy.token;
  const rows = {
    curl: () => {
      const auth = token ? ' -H "Authorization: Bearer $TOKEN"' : '';
      return [
        token && ['token', "TOKEN='<token>'"],
        ['list', `curl${auth} "${urls.list}"`],
        // curl adds the file's name itself to an address that ends in a slash
        ['upload', `curl${auth} -T photo.jpg "${c.proxy.pathInfo ? urls.list : urls.upload}"`],
        // Forms are bound by PHP's upload_max_filesize and post_max_size; -T is not.
        ['form', `curl${auth} -F "file=@photo.jpg" "${form}"`],
        ['formMany', `curl${auth} -F "file[]=@a.jpg" -F "file[]=@b.jpg" "${form}"`],
        ['download', `curl -O "${urls.download}"`],
        ['mkdir', `curl${auth} -X POST "${urls.mkdir}"`],
        ['rename', `curl${auth} -X POST "${urls.rename}"`],
        ['delete', `curl${auth} -X DELETE "${urls.delete}"`],
        ['zip', `curl${auth} -X POST "${urls.zip}"`],
        ['unzip', `curl${auth} -X POST "${urls.unzip}"`],
      ];
    },
    wget: () => {
      const auth = token ? ' --header="Authorization: Bearer $TOKEN"' : '';
      const call = (method, url, extra = '') => `wget -qO-${auth} --method=${method}${extra} "${url}"`;
      return [
        token && ['token', "TOKEN='<token>'"],
        ['list', `wget -qO-${auth} "${urls.list}"`],
        ['upload', call('PUT', urls.upload, ' --body-file=photo.jpg')],
        ['download', `wget "${urls.download}"`],
        ['mkdir', call('POST', urls.mkdir)],
        ['rename', call('POST', urls.rename)],
        ['delete', call('DELETE', urls.delete)],
        ['zip', call('POST', urls.zip)],
        ['unzip', call('POST', urls.unzip)],
      ];
    },
    fetch: () => {
      const auth = token ? ', headers' : '';
      const call = (method, url) => `await (await fetch("${url}", { method: "${method}"${auth} })).json()`;
      return [
        token && ['token', 'const headers = { Authorization: "Bearer <token>" }'],
        ['list', `await (await fetch("${urls.list}"${token ? ', { headers }' : ''})).json()`],
        ['upload', `await (await fetch("${urls.upload}", { method: "PUT", body: file${auth} })).json()`],
        ['formMany', `const form = new FormData(); for (const file of files) form.append("file[]", file); await (await fetch("${form}", { method: "POST", body: form${auth} })).json()`],
        ['download', `await (await fetch("${urls.download}")).blob()`],
        ['mkdir', call('POST', urls.mkdir)],
        ['rename', call('POST', urls.rename)],
        ['delete', call('DELETE', urls.delete)],
        ['zip', call('POST', urls.zip)],
        ['unzip', call('POST', urls.unzip)],
      ];
    },
    powershell: () => {
      const auth = token ? ' -Headers @{ Authorization = "Bearer $TOKEN" }' : '';
      const call = (method, url, extra = '') => `Invoke-RestMethod -Method ${method}${auth}${extra} -Uri "${url}"`;
      return [
        token && ['token', "$TOKEN = '<token>'"],
        ['list', `Invoke-RestMethod${auth} -Uri "${urls.list}"`],
        ['upload', call('Put', urls.upload, ' -InFile photo.jpg')],
        ['download', `Invoke-WebRequest -Uri "${urls.download}" -OutFile photo.jpg`],
        ['mkdir', call('Post', urls.mkdir)],
        ['rename', call('Post', urls.rename)],
        ['delete', call('Delete', urls.delete)],
        ['zip', call('Post', urls.zip)],
        ['unzip', call('Post', urls.unzip)],
      ];
    },
  };
  return rows[tool]().filter(Boolean).map(([key, command]) => ['api.' + key, command]);
}
