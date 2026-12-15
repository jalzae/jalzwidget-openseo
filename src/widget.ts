/// <reference path="../jwork-widget.d.ts" />

/**
 * Openseo — SEMrush-style SEO analyzer widget.
 * Input a URL → the main process fetches/parses/crawls → scores, issues, links,
 * backlinks (optional Moz key) and an AI strategy via your configured provider.
 * All network happens main-side (this webview cannot fetch cross-origin HTML).
 */

interface SeoIssue {
  severity: 'error' | 'warning' | 'notice';
  category: string;
  title: string;
  detail: string;
  howToFix: string;
}

interface SeoPageReport {
  url: string;
  finalUrl: string;
  https: boolean;
  responseMs: number;
  htmlBytes: number;
  title: string;
  titleLength: number;
  metaDescription: string;
  metaDescriptionLength: number;
  canonical?: string;
  robotsMeta?: string;
  viewport: boolean;
  lang?: string;
  ogTags: number;
  twitterTags: number;
  structuredData: boolean;
  favicon: boolean;
  h1: string[];
  headings: { level: number; text: string }[];
  wordCount: number;
  images: number;
  imagesMissingAlt: number;
  internalLinks: number;
  externalLinks: number;
  nofollowLinks: number;
  issues: SeoIssue[];
  scores: { overall: number; meta: number; content: number; headings: number; links: number; images: number; tech: number };
}

interface SeoSiteReport {
  inputUrl: string;
  pages: SeoPageReport[];
  maxPages: number;
  sitemapFound: boolean;
  siteScore: number;
  issueCounts: { error: number; warning: number; notice: number };
  topIssues: { title: string; count: number; severity: SeoIssue['severity']; category: string }[];
  outboundDomains: { domain: string; links: number }[];
  weakPages: { url: string; internalInLinks: number }[];
  crawledAt: number;
}

interface BacklinkResult {
  available: boolean;
  note?: string;
  domainAuthority?: number;
  backlinks: { sourceUrl: string; anchor?: string; domainAuthority?: number }[];
}

type Report = { kind: 'site'; site: SeoSiteReport } | { kind: 'page'; page: SeoPageReport };

const app = document.getElementById('app')!;

let report: Report | null = null;
let activeTab: 'overview' | 'issues' | 'pages' | 'links' | 'strategy' = 'overview';
let strategyMd = '';
let strategyBusy = false;
let backlinks: BacklinkResult | null = null;
let analyzing = false;

function inv(channel: string, req?: unknown): Promise<any> {
  return window.jwork.invoke(channel, req).then((r: any) => {
    if (!r || r.ok !== true) throw new Error((r && r.error) || 'bridge error');
    return r.data;
  });
}

function esc(s: string): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

function scoreTone(score: number): string {
  if (score >= 80) return '#34d399';
  if (score >= 60) return '#fbbf24';
  return '#f87171';
}

function sevBadge(sev: string): string {
  const cls: Record<string, string> = { error: 'badge red', warning: 'badge amber', notice: 'badge blue' };
  const label: Record<string, string> = { error: 'Error', warning: 'Warning', notice: 'Notice' };
  return `<span class="${cls[sev] ?? 'badge blue'}">${label[sev] ?? sev}</span>`;
}

function dial(score: number): string {
  const tone = scoreTone(score);
  const deg = Math.round((Math.max(0, Math.min(100, score)) / 100) * 360);
  return `<div class="dial" style="background:conic-gradient(${tone} ${deg}deg, rgba(255,255,255,0.07) ${deg}deg);"><div class="dial-in"><span style="color:${tone};font-size:30px;font-weight:700;">${score}</span><span class="dial-sub">/ 100</span></div></div>`;
}

function catBar(label: string, v: number): string {
  const tone = scoreTone(v);
  return `<div class="catrow"><span class="catlabel">${esc(label)}</span><div class="catbar"><div class="catfill" style="width:${Math.max(2, v)}%;background:${tone};"></div></div><span class="catval" style="color:${tone};">${v}</span></div>`;
}

function mdToHtml(md: string): string {
  const lines = esc(md).split('\n');
  const out: string[] = [];
  let inList = false;
  const inline = (t: string): string =>
    t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`(.+?)`/g, '<code>$1</code>');
  for (const raw of lines) {
    const line = raw.trim();
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if ((bullet || /^##\s|^#\s/.test(line)) && inList) {
      out.push('</ul>');
      inList = false;
    }
    if (/^###\s/.test(line)) out.push('<h3>' + inline(line.slice(4)) + '</h3>');
    else if (/^##\s/.test(line)) out.push('<h2>' + inline(line.slice(3)) + '</h2>');
    else if (/^#\s/.test(line)) out.push('<h2>' + inline(line.slice(2)) + '</h2>');
    else if (bullet) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push('<li>' + inline(bullet[1]) + '</li>');
    } else if (line) out.push('<p>' + inline(line) + '</p>');
  }
  if (inList) out.push('</ul>');
  return out.join('\n');
}

// ---------- Rendering ----------

function pageOf(r: Report): SeoPageReport {
  return r.kind === 'site' ? r.site.pages[0] : r.page;
}

function render(): void {
  const head = `
    <div class="head">
      <div class="brand"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#a5b4fc" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg><span>Openseo</span><span class="tag">SEO Analyzer</span></div>
      <div class="urlrow">
        <input id="seoUrl" placeholder="https://your-site.com" spellcheck="false" />
        <button id="seoGo" ${analyzing ? 'disabled' : ''}>${analyzing ? 'Analyzing…' : 'Analyze'}</button>
      </div>
    </div>`;

  if (analyzing) {
    app.innerHTML = head + '<div class="center"><div class="spin"></div><div class="muted">Crawling and analyzing (up to 25 pages via sitemap)…</div></div>';
    wireHead();
    return;
  }

  if (!report) {
    app.innerHTML =
      head +
      '<div class="center"><div class="bigicon">🔍</div><div class="muted">Enter your website URL and hit Analyze.<br/>Free &amp; unlimited — site audit, issues, links, backlinks and an AI strategy.</div><div class="warn">⚠ Only analyze sites you own or have permission to test.</div></div>';
    wireHead();
    return;
  }

  const tabs = (['overview', 'issues', 'pages', 'links', 'strategy'] as const)
    .map((t) => `<button class="tab ${activeTab === t ? 'on' : ''}" data-tab="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`)
    .join('');
  const urlLabel = report.kind === 'site' ? report.site.inputUrl : report.page.finalUrl;
  const meta = report.kind === 'site'
    ? `Site audit · ${report.site.pages.length} page(s) · ${report.site.sitemapFound ? 'sitemap found' : 'no sitemap — page-only'}`
    : 'Page audit';
  const overall = report.kind === 'site' ? report.site.siteScore : report.page.scores.overall;

  app.innerHTML =
    head +
    `<div class="scorebar"><div class="scorewrap">${dial(overall)}<div><div class="muted small strong">${esc(urlLabel)}</div><div class="muted small">${esc(meta)}</div></div></div><div class="tabs">${tabs}</div></div>` +
    '<div id="seoBody"></div>';

  wireHead();
  app.querySelectorAll('.tab').forEach((b) => {
    b.addEventListener('click', () => {
      activeTab = (b as HTMLElement).dataset.tab as typeof activeTab;
      render();
    });
  });

  const body = document.getElementById('seoBody')!;
  if (activeTab === 'overview') body.innerHTML = renderOverview();
  if (activeTab === 'issues') body.innerHTML = renderIssues();
  if (activeTab === 'pages') body.innerHTML = renderPages();
  if (activeTab === 'links') body.innerHTML = renderLinks();
  if (activeTab === 'strategy') body.innerHTML = renderStrategy();
  wireBody();
}

function wireHead(): void {
  const input = document.getElementById('seoUrl') as HTMLInputElement | null;
  const go = document.getElementById('seoGo') as HTMLButtonElement | null;
  if (input && report) input.value = report.kind === 'site' ? report.site.inputUrl : report.page.url;
  if (input) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') void analyze(); });
  if (go) go.addEventListener('click', () => void analyze());
}

function currentReportPayload(): unknown {
  return report?.kind === 'site' ? report.site : report?.page;
}

async function analyze(): Promise<void> {
  const input = document.getElementById('seoUrl') as HTMLInputElement | null;
  let url = (input?.value ?? '').trim();
  if (!url) return;
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  analyzing = true;
  render();
  try {
    const site = (await inv('seo:auditSite', { url })) as SeoSiteReport;
    report = { kind: 'site', site };
    activeTab = 'overview';
    strategyMd = '';
    backlinks = null;
    void window.jworkWidget.storage.set('lastUrl', url);
  } catch (e: any) {
    const msg = String(e?.message ?? 'unknown');
    window.jworkWidget.notify(
      /No handler registered/i.test(msg)
        ? 'This JWork build is too old for Openseo — restart JWork Desktop (or update it) to load the SEO engine.'
        : 'Analyze failed: ' + msg,
    );
  } finally {
    analyzing = false;
    render();
  }
}

// ---------- Tabs ----------

function renderOverview(): string {
  const p = pageOf(report!);
  const s = p.scores;
  const stats: [string, string][] = [
    ['Words', String(p.wordCount)],
    ['Links (in/out)', `${p.internalLinks} / ${p.externalLinks}`],
    ['Images no alt', `${p.imagesMissingAlt} of ${p.images}`],
    ['Response', `${p.responseMs} ms`],
    ['HTTPS', p.https ? 'Yes' : 'No'],
    ['Schema', p.structuredData ? 'Yes' : 'No'],
  ];
  const errs = report!.kind === 'site' ? report!.site.issueCounts.error : p.issues.filter((i) => i.severity === 'error').length;
  const warns = report!.kind === 'site' ? report!.site.issueCounts.warning : p.issues.filter((i) => i.severity === 'warning').length;
  return `
    <div class="card">
      <div class="cardtitle">Category scores</div>
      ${catBar('Meta', s.meta)}${catBar('Content', s.content)}${catBar('Headings', s.headings)}${catBar('Links', s.links)}${catBar('Images', s.images)}${catBar('Tech', s.tech)}
    </div>
    <div class="card"><div class="cardtitle">Health check</div>
      <div class="statgrid">${stats.map(([k, v]) => `<div class="stat"><span class="statv">${esc(v)}</span><span class="statk">${esc(k)}</span></div>`).join('')}</div>
      <div class="chiprow">
        <span class="badge ${errs ? 'red' : 'green'}">${errs} error${errs === 1 ? '' : 's'}</span>
        <span class="badge ${warns ? 'amber' : 'green'}">${warns} warning${warns === 1 ? '' : 's'}</span>
        ${p.canonical ? '<span class="badge green">canonical ✓</span>' : '<span class="badge amber">no canonical</span>'}
        ${p.ogTags ? '<span class="badge green">OG tags ✓</span>' : '<span class="badge amber">no OG tags</span>'}
        ${p.structuredData ? '<span class="badge green">schema ✓</span>' : '<span class="badge amber">no schema</span>'}
      </div>
    </div>
    <div class="card"><div class="cardtitle">Page basics</div>
      <div class="kv"><span class="k">Title (${p.titleLength})</span><span class="v">${esc(p.title || '— missing —')}</span></div>
      <div class="kv"><span class="k">Description (${p.metaDescriptionLength})</span><span class="v">${esc(p.metaDescription || '— missing —')}</span></div>
      <div class="kv"><span class="k">H1</span><span class="v">${p.h1.length ? esc(p.h1.join(' · ')) : '— missing —'}</span></div>
    </div>`;
}

function renderIssues(): string {
  const pageIssues = pageOf(report!).issues;
  let issues: SeoIssue[];
  if (report!.kind === 'site' && report!.site.topIssues.length) {
    issues = report!.site.topIssues.map((t) => ({
      severity: t.severity,
      category: t.category,
      title: t.title,
      detail: `Found on ${t.count} page(s) in the crawl.`,
      howToFix: 'Fix on every affected page — see the Pages tab.',
    }));
  } else {
    issues = pageIssues;
  }
  const groups: Record<string, SeoIssue[]> = { error: [], warning: [], notice: [] };
  for (const i of issues) (groups[i.severity] ||= []).push(i);
  const sections = (['error', 'warning', 'notice'] as const)
    .filter((k) => groups[k].length)
    .map((k) => {
      const label = { error: 'Errors', warning: 'Warnings', notice: 'Notices' }[k];
      return `<div class="card"><div class="cardtitle">${label} (${groups[k].length})</div>${groups[k]
        .map(
          (i) =>
            `<div class="issue"><div class="issuetop">${sevBadge(i.severity)}<span class="issuet">${esc(i.title)}</span><span class="issuecat">${esc(i.category)}</span></div><div class="issued">${esc(i.detail)}</div><div class="issuefix">Fix: ${esc(i.howToFix)}</div></div>`,
        )
        .join('')}</div>`;
    });
  return sections.length ? sections.join('') : '<div class="center"><div class="muted">No issues found — this site is clean.</div></div>';
}

function renderPages(): string {
  if (report!.kind !== 'site') return '<div class="center"><div class="muted">This crawl covered a single page.</div></div>';
  const site = report!.site;
  return `
    <div class="card"><div class="cardtitle">Top issues across the site</div>
    ${site.topIssues.map((t) => `<div class="issue"><div class="issuetop">${sevBadge(t.severity)}<span class="issuet">${esc(t.title)}</span><span class="issuecat">${t.count} page(s)</span></div></div>`).join('') || '<div class="empty">Clean.</div>'}
    </div>
    <div class="card"><div class="cardtitle">Pages (${site.pages.length})</div>
    ${site.pages
      .map((p) => {
        const errs = p.issues.filter((i) => i.severity === 'error').length;
        const tone = scoreTone(p.scores.overall);
        return `<div class="prow"><span class="pdot" style="background:${tone};"></span><span class="purl" title="${esc(p.finalUrl)}">${esc(p.finalUrl)}</span><span class="badge" style="color:${tone};">${p.scores.overall}</span><span class="badge mono">${errs}E ${p.issues.length - errs}W</span></div>`;
      })
      .join('')}
    </div>
    <div class="card"><div class="cardtitle">Internal links — weakest pages</div>
    ${site.weakPages.map((p) => `<div class="kv"><span class="v" style="max-width:78%;">${esc(p.url)}</span><span class="badge mono">${p.internalInLinks} in-links</span></div>`).join('') || '<div class="empty">—</div>'}
    </div>`;
}

function renderLinks(): string {
  const p = pageOf(report!);
  const outbound = report!.kind === 'site' ? report!.site.outboundDomains : [];
  const backlinksPanel = backlinks
    ? backlinks.available
      ? `<div class="kv"><span class="k">Domain authority</span><span class="v">${bl.domainAuthority ?? '—'}</span></div>` +
        (backlinks.backlinks.map((b) => `<div class="issue"><div class="issuet">${esc(b.sourceUrl)}</div><div class="issued">${esc(b.anchor || '(no anchor)')}</div></div>`).join('') || '<div class="empty">No inbound links returned.</div>')
        : `<div class="empty">${esc(backlinks.note ?? '')}</div>
           <div style="margin-top:10px;">
             <input id="mozId" placeholder="Moz access ID" style="width:100%;margin-bottom:6px;" />
             <input id="mozSec" placeholder="Moz secret key" type="password" style="width:100%;margin-bottom:6px;" />
             <button id="mozSave" class="btn">Save key &amp; retry</button>
           </div>`
      : '<button id="blCheck" class="btn">Check backlinks</button>';
  return `
    <div class="card"><div class="cardtitle">Outbound domains (from crawled pages)</div>
    ${outbound.length ? outbound.map((d) => `<div class="kv"><span class="v">${esc(d.domain)}</span><span class="badge mono">${d.links} link${d.links > 1 ? 's' : ''}</span></div>`).join('') : '<div class="empty">No outbound domains recorded.</div>'}
    </div>
    <div class="card"><div class="cardtitle">This page</div>
      <div class="kv"><span class="k">Internal links</span><span class="v">${p.internalLinks}</span></div>
      <div class="kv"><span class="k">External links</span><span class="v">${p.externalLinks}</span></div>
      <div class="kv"><span class="k">Nofollow</span><span class="v">${p.nofollowLinks}</span></div>
    </div>
    <div class="card"><div class="cardtitle">Backlinks (inbound)</div>${backlinksPanel}</div>`;
}

function renderStrategy(): string {
  return `
    <div class="card"><div class="cardtitle">Improvement strategy</div>
      <div class="muted small" style="margin-bottom:10px;">Written by your own configured AI provider (Tools → Providers), based on the audit findings.</div>
      ${strategyMd ? `<div class="mdown">${mdToHtml(strategyMd)}</div>` : `<button id="stratGo" class="btn" ${strategyBusy ? 'disabled' : ''}>${strategyBusy ? 'Writing…' : 'Generate strategy'}</button>`}
    </div>`;
}

function wireBody(): void {
  const blCheck = document.getElementById('blCheck');
  if (blCheck) {
    blCheck.addEventListener('click', async () => {
      blCheck.disabled = true;
      blCheck.textContent = 'Checking…';
      try {
        backlinks = (await inv('seo:backlinks', { url: pageOf(report!).finalUrl })) as BacklinkResult;
      } catch (e: any) {
        backlinks = { available: false, note: e?.message ?? 'lookup failed', backlinks: [] };
      }
      render();
    });
  }
  const mozSave = document.getElementById('mozSave');
  if (mozSave) {
    mozSave.addEventListener('click', async () => {
      const id = (document.getElementById('mozId') as HTMLInputElement).value.trim();
      const sec = (document.getElementById('mozSec') as HTMLInputElement).value.trim();
      if (!id || !sec) return;
      try {
        await inv('seo:backlinkConfig', { accessId: id, secret: sec });
        backlinks = (await inv('seo:backlinks', { url: pageOf(report!).finalUrl })) as BacklinkResult;
        render();
      } catch (e: any) {
        window.jworkWidget.notify('Save failed: ' + (e?.message ?? ''));
      }
    });
  }
  const stratGo = document.getElementById('stratGo');
  if (stratGo) {
    stratGo.addEventListener('click', async () => {
      if (!report) return;
      strategyBusy = true;
      render();
      try {
        const d = (await inv('seo:strategy', { report: report.kind === 'site' ? report.site : report.page })) as { markdown: string };
        strategyMd = d.markdown;
        window.jworkWidget.notify('Strategy ready');
      } catch (e: any) {
        window.jworkWidget.notify('Strategy failed: ' + (e?.message ?? ''));
      } finally {
        strategyBusy = false;
        render();
      }
    });
  }
}

// ---------- Boot ----------

async function boot(): Promise<void> {
  render();
  try {
    const last = (await window.jworkWidget.storage.get('lastUrl')) as string | null;
    if (last) {
      const input = document.getElementById('seoUrl') as HTMLInputElement | null;
      if (input && !input.value) input.value = last;
    }
  } catch {
    /* storage optional */
  }
}

void boot();
