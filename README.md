# Openseo — SEO Analyzer widget

SEMrush-style SEO analysis for JWorkDesktop, **free and unlimited**: enter a URL,
get a full report — score dial, category scores, prioritized issues, multi-page
site audit via sitemap (≤25 pages), outbound-link audit, inbound backlinks
(optional free-tier Moz key), and an AI-written improvement strategy through your
own configured provider.

⚠ Only analyze sites you own or have permission to test.

## How it works

The widget UI runs in a sandboxed webview and cannot fetch cross-origin HTML —
all network work happens in the JWork main process via `seo:*` IPC channels
(`seo:auditSite`, `seo:analyzePage`, `seo:backlinks`, `seo:strategy`,
`seo:backlinkConfig`). The AI strategy uses the provider configured in
Tools → Providers (API key never leaves the main process).

## Install

JWorkDesktop → sidebar **Widgets** → **Install from Folder** → this folder.
After editing `src/widget.ts`, run `bun run build` and reinstall (or just press
Reload in the widget header after reinstalling).

## Build

```bash
bun run build   # bundles src/widget.ts → dist/widget.js (IIFE)
```
