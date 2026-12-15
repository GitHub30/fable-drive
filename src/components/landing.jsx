import { openDialog } from '../lib/actions.js';
import { useT } from '../lib/i18n.js';
import { APP_NAME, PROXY_DOWNLOAD, PROXY_FILE, REPO, SITE } from '../lib/site.js';
import {
  Download, FileCode, FileImage, FileText, FileVideo, Folder, Globe, KindIcon, Link, Logo, Play, Server, ShieldCheck, Smartphone, Terminal, Upload, Zap,
} from './icons.jsx';

const FEATURES = [
  ['own', Server], ['upload', Upload], ['preview', Play], ['edit', FileCode], ['share', Link], ['secure', ShieldCheck], ['pwa', Smartphone], ['curl', Terminal],
];
const FAQ = ['what', 'requirements', 'private', 'limits', 'curl', 'multi', 'free'];

/** A small, purely decorative picture of the app. */
function HeroArt() {
  const tiles = [['image', FileImage], ['video', FileVideo], ['pdf', FileText], ['text', FileCode]];
  return (
    <div class="hero-art" aria-hidden="true">
      <div class="art-bar"><span /><span /><span /><i /></div>
      <div class="art-body">
        <div class="art-side"><b /><i /><i /><i /></div>
        <div class="art-main">
          <div class="art-folders">
            {[0, 1, 2].map((i) => <span key={i}><Folder size={16} /><i /></span>)}
          </div>
          <div class="art-files">
            {tiles.map(([kind, Icon]) => <span key={kind} class={`art-tile art-${kind}`}><Icon size={30} strokeWidth={1.5} /><i /></span>)}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The public face of the app: what it is, how to start, and answers — also what search engines and AI assistants read. */
export function Landing() {
  const t = useT();
  const setup = () => openDialog('setup');
  const url = 'https://example.com/drive/' + PROXY_FILE;
  const api = [
    ['api.list', `curl "${url}/"`],
    ['api.upload', `curl -T photo.jpg "${url}/photos/"`],
    ['api.download', `curl -O "${url}/photos/photo.jpg"`],
    ['api.mkdir', `curl -X POST "${url}/docs?action=mkdir"`],
    ['api.rename', `curl -X POST "${url}/a.txt?action=rename&to=b.txt"`],
    ['api.delete', `curl -X DELETE "${url}/b.txt"`],
    ['api.zip', `curl -X POST "${url}/docs?action=zip"`],
    ['api.unzip', `curl -X POST "${url}/docs.zip?action=unzip"`],
    ['api.token', `curl -H "Authorization: Bearer $TOKEN" "${url}/"`],
  ];
  return (
    <main class="landing" id="main">
      <section class="hero">
        <div class="hero-text">
          <p class="eyebrow">{t('landing.eyebrow')}</p>
          <h1>{t('landing.title')}</h1>
          <p class="lead">{t('landing.lead')}</p>
          <div class="btn-row">
            <button type="button" class="btn primary lg" onClick={setup}><Zap size={20} aria-hidden="true" />{t('landing.cta')}</button>
            <a class="btn lg" href={PROXY_DOWNLOAD} download={PROXY_FILE}><Download size={20} aria-hidden="true" />{t('setup.download', { name: PROXY_FILE })}</a>
          </div>
          <p class="hero-note">{t('landing.note')}</p>
        </div>
        <HeroArt />
      </section>

      <section class="section" aria-labelledby="features-title">
        <h2 id="features-title">{t('landing.featuresTitle')}</h2>
        <ul class="features">
          {FEATURES.map(([key, Icon]) => (
            <li key={key}>
              <span class="feature-icon"><Icon size={22} aria-hidden="true" /></span>
              <h3>{t(`feature.${key}.title`)}</h3>
              <p>{t(`feature.${key}.text`)}</p>
            </li>
          ))}
        </ul>
      </section>

      <section class="section" aria-labelledby="how-title">
        <h2 id="how-title">{t('landing.howTitle')}</h2>
        <ol class="steps">
          <li>
            <h3>{t('setup.step1')}</h3>
            <p>{t('how.step1')}</p>
            <pre class="code" tabIndex={0}><code>wget {PROXY_DOWNLOAD}</code></pre>
          </li>
          <li>
            <h3>{t('setup.step2')}</h3>
            <p>{t('setup.step2Text')}</p>
          </li>
          <li>
            <h3>{t('setup.step3')}</h3>
            <p>{t('how.step3')}</p>
            <button type="button" class="btn primary" onClick={setup}>{t('landing.cta')}</button>
          </li>
        </ol>
      </section>

      <section class="section" aria-labelledby="api-title">
        <h2 id="api-title">{t('landing.apiTitle')}</h2>
        <p class="section-lead">{t('landing.apiLead')}</p>
        <dl class="api">
          {api.map(([key, command]) => (
            <div key={key}>
              <dt>{t(key)}</dt>
              <dd><code>{command}</code></dd>
            </div>
          ))}
        </dl>
      </section>

      <section class="section" aria-labelledby="faq-title">
        <h2 id="faq-title">{t('landing.faqTitle')}</h2>
        <div class="faq">
          {FAQ.map((key) => (
            <details key={key}>
              <summary>{t(`faq.${key}.q`)}</summary>
              <p>{t(`faq.${key}.a`)}</p>
            </details>
          ))}
        </div>
      </section>

      <footer class="footer">
        <span class="brand"><Logo size={22} /><span class="brand-name">{APP_NAME}</span></span>
        <span class="footer-text">{t('landing.footer')}</span>
        <nav class="footer-links" aria-label={t('landing.links')}>
          <a href={REPO} rel="noopener">GitHub</a>
          <a href={SITE + 'llms.txt'}>llms.txt</a>
          <a href={PROXY_DOWNLOAD} download={PROXY_FILE}>{PROXY_FILE}</a>
        </nav>
      </footer>
    </main>
  );
}

export const FAQ_KEYS = FAQ;
export const FEATURE_KEYS = FEATURES.map(([key]) => key);
