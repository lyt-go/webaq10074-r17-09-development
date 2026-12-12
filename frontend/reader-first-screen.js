import { publicAlias } from './route-commitment.js';

export const FIRST_SCREEN_BUDGET_BYTES = 10000;

function readerOrigin() {
  return location.origin;
}

function assetReferences(html, base) {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const found = new Map();
  for (const element of document.querySelectorAll('script[type="module"][src], link[rel="modulepreload"][href]')) {
    const value = element.getAttribute('src') ?? element.getAttribute('href');
    let url;
    try {
      url = new URL(value, base);
    } catch {
      continue;
    }
    if (url.origin === readerOrigin() && /\.js$/i.test(url.pathname)) found.set(url.href, url);
  }
  return [...found.values()];
}

async function bodyBytes(response) {
  const length = Number(response.headers.get('content-length'));
  if (Number.isSafeInteger(length) && length > 0) return length;
  return (await response.arrayBuffer()).byteLength;
}

// 空缓存打开站点实际读者地址，统计首屏收到的全部同源脚本正文。
// 用空缓存真实取样：浏览器按自己的 Accept-Encoding 取件，部署端按该入口的传输压缩
// 规则回应，因此同一份发布在压缩与不压缩的入口下会得到不同合计。
// 服务端会对每次响应标注 Content-Length（即使启用传输压缩），因此这里得到的是
// 浏览器实际收到的脚本字节数，而不是源码字节数。
export async function measureReaderFirstScreen(path, version) {
  if (!publicAlias(path)) throw new Error('本站没有登记可用的正式读者地址。');
  const address = new URL(path, readerOrigin());
  address.searchParams.set('version', version);
  const page = await fetch(address, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!page.ok) throw new Error('读者地址没有打开正式读者页。');
  const loaded = new URL(page.url);
  if (loaded.origin !== readerOrigin() || !/\.html?$/i.test(loaded.pathname)) {
    throw new Error('读者地址没有指向本站的正式读者页。');
  }
  const scripts = assetReferences(await page.text(), loaded);
  if (!scripts.length) throw new Error('读者地址没有可统计的首屏脚本。');
  const resources = await Promise.all(scripts.map(async script => {
    const response = await fetch(script, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('读者地址的首屏脚本没有完整送达。');
    return { path: script.pathname, bytes: await bodyBytes(response) };
  }));
  resources.sort((first, second) => first.path.localeCompare(second.path));
  return {
    scripts: resources.length,
    bytes: resources.reduce((total, script) => total + script.bytes, 0),
    resources,
    path,
    version,
    verifiedAt: new Date().toISOString(),
  };
}
