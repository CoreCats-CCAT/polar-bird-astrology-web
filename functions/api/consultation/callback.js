import { finishLogin } from '../../_shared/consultation-auth.js';

const recovery = {
  ja: {
    language: '日本語',
    title: 'CorePassのログインを完了できませんでした',
    instructions: 'ログインを始めたページに戻るか、下のリンクからサイトを開いてください。ヘッダーの「AI相談」から「CorePassでログイン」を選んでください。',
    home: '日本語ホームへ'
  },
  en: {
    language: 'English',
    title: 'CorePass sign-in didn’t finish',
    instructions: 'Return to the page where you started or open the site using the link below. Choose “Ask AI” in the header, then “Sign in with CorePass.”',
    home: 'Go to the English homepage'
  },
  de: {
    language: 'Deutsch',
    title: 'Die Anmeldung mit CorePass wurde nicht abgeschlossen',
    instructions: 'Kehren Sie zur ursprünglichen Seite zurück oder öffnen Sie die Website über den Link unten. Wählen Sie oben „KI fragen“ und dann „Mit CorePass anmelden“.',
    home: 'Zur deutschen Startseite'
  }
};

function preferences(header) {
  return (header ?? '').split(',').map(entry => {
    const [value, ...parameters] = entry.trim().toLowerCase().split(';');
    const weight = parameters.map(parameter => parameter.trim()).find(parameter => parameter.startsWith('q='));
    return { value: value.trim(), quality: weight ? Number(weight.slice(2)) : 1 };
  }).filter(({ value, quality }) => value && quality > 0 && quality <= 1)
    .sort((first, second) => second.quality - first.quality);
}

function wantsHtml(request) {
  const mode = request.headers.get('Sec-Fetch-Mode');
  const destination = request.headers.get('Sec-Fetch-Dest');
  if ((mode && mode !== 'navigate') || (destination && destination !== 'document')) return false;
  const media = preferences(request.headers.get('Accept'))
    .find(({ value }) => value === 'text/html' || value === 'application/json');
  return media?.value === 'text/html';
}

function recoveryPage(request) {
  const languages = Object.keys(recovery);
  const preferred = preferences(request.headers.get('Accept-Language'))
    .map(({ value }) => value.split('-')[0]).find(lang => languages.includes(lang)) ?? 'ja';
  const ordered = [preferred, ...languages.filter(lang => lang !== preferred)];
  const navigation = languages.map(lang => `<a href="#${lang}" lang="${lang}">${recovery[lang].language}</a>`).join(' ');
  const sections = ordered.map((lang, index) => {
    const { title, instructions, home } = recovery[lang];
    const heading = index === 0 ? 'h1' : 'h2';
    return `<section id="${lang}" lang="${lang}">
      <${heading}>${title}</${heading}>
      <p>${instructions}</p>
      <p><a href="/${lang}">${home}</a></p>
    </section>`;
  }).join('\n');
  return `<!doctype html>
<html lang="${preferred}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${recovery[preferred].title} | Polar Bird Astrology</title>
<style>
  :root { color-scheme: light dark; font: 1rem/1.6 system-ui, sans-serif; }
  body { max-width: 40rem; margin: 2rem auto; padding: 0 1rem; }
  nav { display: flex; flex-wrap: wrap; gap: 1rem; }
  section + section { margin-top: 2rem; border-top: 1px solid; }
  h1, h2 { line-height: 1.3; }
</style>
<main>
  <nav aria-label="Language" lang="en">${navigation}</nav>
  ${sections}
</main>
</html>`;
}

export async function onRequestGet(context) {
  const response = await finishLogin(context);
  if (![400, 503].includes(response.status) || !wantsHtml(context.request)) return response;

  const headers = new Headers(response.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  return new Response(recoveryPage(context.request), { status: response.status, headers });
}
