// Keep every KaTeX family/style, but avoid shipping the legacy duplicate formats
// to our WOFF2-capable WebView and supported browsers. Run before Vite resolves URLs.
export function compactKatexFonts(css: string): string {
  let faces = 0;
  const result = css.replace(/@font-face\s*\{[^}]*\}/g, (face) => {
    faces++;
    const src = /\bsrc\s*:\s*([^;}]+)/.exec(face);
    const modern = src?.[1].split(',').filter((entry) => /format\(["']woff2["']\)/.test(entry));
    if (!src || modern?.length !== 1 || !/url\([^)]*\.woff2["']?\)/.test(modern[0]))
      throw new Error('KaTeX font source changed; review its supported formats before publishing.');
    return face.replace(src[0], `src:${modern[0].trim()}`);
  });
  if (!faces) throw new Error('KaTeX font faces were not found.');
  return result;
}
