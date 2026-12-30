import { defineConfig } from 'vite';

// The production build is a single self-contained dist/index.html: the one
// JavaScript chunk is inlined as an inline module script, so the file can be
// opened straight from disk (double-click) as well as served. A module script
// loaded by URL is blocked on file:// by every browser; an inline one is not.

function inlineBundle() {
  return {
    name: 'harbor-inline-bundle',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const html = Object.values(bundle).find((f) => f.type === 'asset' && f.fileName.endsWith('.html'));
      const chunk = Object.values(bundle).find((f) => f.type === 'chunk' && f.isEntry);
      if (!html || !chunk) return;
      const code = chunk.code.replace(/<\/script/gi, '<\\/script');
      const before = String(html.source);
      const after = before.replace(
        /<script type="module"[^>]*\ssrc="[^"]+"[^>]*><\/script>/,
        () => `<script type="module">\n${code}\n</script>`,
      );
      if (after === before) {
        this.error('harbor-inline-bundle: no module script tag with a src was found in index.html');
      }
      html.source = after;
      delete bundle[chunk.fileName];
    },
  };
}

export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 900,
    assetsInlineLimit: 0,
    modulePreload: false,
  },
  plugins: [inlineBundle()],
});
