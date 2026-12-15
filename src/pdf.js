// PDF rendering with pdf.js, for browsers without a built-in PDF viewer (most phones). Loaded on demand.
import * as pdfjs from 'pdfjs-dist/build/pdf.min.mjs';
import { SITE } from './lib/site.js';

const ASSETS = SITE + 'assets/pdfjs/';
pdfjs.GlobalWorkerOptions.workerSrc = ASSETS + 'pdf.worker.min.mjs';

/** Render a document into `container`, page by page as they scroll into view. Returns a cleanup function. */
export async function renderPdf(container, { url, headers }) {
  const task = pdfjs.getDocument({
    url,
    httpHeaders: headers,
    withCredentials: false,
    isEvalSupported: false,
    cMapUrl: ASSETS + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: ASSETS + 'standard_fonts/',
    wasmUrl: ASSETS + 'wasm/',
    iccUrl: ASSETS + 'iccs/',
  });
  const doc = await task.promise;
  let closed = false;
  const first = await doc.getPage(1);
  const base = first.getViewport({ scale: 1 });
  const slots = [];
  const rendered = new Set();

  const paint = async (index) => {
    if (closed || rendered.has(index)) return;
    rendered.add(index);
    const page = index === 0 ? first : await doc.getPage(index + 1);
    if (closed) return;
    const slot = slots[index];
    const natural = page.getViewport({ scale: 1 });
    const cssWidth = slot.clientWidth || container.clientWidth || natural.width;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const scale = Math.min((cssWidth * ratio) / natural.width, 4096 / Math.max(natural.width, natural.height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    slot.style.aspectRatio = `${natural.width} / ${natural.height}`;
    slot.append(canvas);
    try {
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
      slot.dataset.done = '';
    } catch {
      rendered.delete(index);
      canvas.remove();
    }
  };

  const observer = new IntersectionObserver((hits) => {
    for (const hit of hits) if (hit.isIntersecting) paint(Number(hit.target.dataset.page));
  }, { root: container, rootMargin: '800px 0px' });

  for (let i = 0; i < doc.numPages; i++) {
    const slot = document.createElement('div');
    slot.className = 'pdf-page';
    slot.dataset.page = String(i);
    slot.style.aspectRatio = `${base.width} / ${base.height}`;
    slot.style.maxWidth = Math.round(base.width * 1.5) + 'px';
    slot.setAttribute('role', 'img');
    slot.setAttribute('aria-label', `${i + 1} / ${doc.numPages}`);
    container.append(slot);
    slots.push(slot);
    observer.observe(slot);
  }
  return () => {
    closed = true;
    observer.disconnect();
    task.destroy();
    container.textContent = '';
  };
}
