/**
 * Build the widget with Bun's built-in bundler — no extra deps:
 *   bun run build
 * Produces dist/widget.js (IIFE) that widget.html loads.
 */
const result = await Bun.build({
  entrypoints: ['./src/widget.ts'],
  outdir: './dist',
  target: 'browser',
  format: 'iife',
  naming: 'widget.js',
  minify: true,
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
console.log('built dist/widget.js');
