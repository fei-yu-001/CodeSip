const WIDGET_FENCE_START_RE = /^([`~]{3,})[ \t]*(?:codesip-widget|interactive-html|widget-html)\b[^\r\n]*$/im;
const ANY_FENCE_START_RE = /^([`~]{3,})[^\r\n]*$/;
const EXTERNAL_URL_RE = /https?:\/\/[^"'\s)]*?(?:cdn|unpkg|jsdelivr|cloudflare|googleapis)/i;
const EXTERNAL_SCRIPT_RE = /<script\b[^>]*\bsrc\s*=/i;
const EXTERNAL_LINK_RE = /<link\b[^>]*\bhref\s*=/i;
const FETCH_CALL_RE = /\bfetch\s*\(/i;
const INTERACTION_RE =
  /CodeSipWidget\.bindDrag|addEventListener\s*\(|\bon(?:input|change|click|pointerdown|touchstart|mousedown)\s*=/i;
const FIXED_WIDE_PX_RE = /\b(?:min-)?width\s*:\s*(?:4[5-9]\d|[5-9]\d{2}|\d{4,})px/i;

function repairMathSpan(span: string): string {
  return span
    .replace(/\x08([a-zA-Z])/g, '\\b$1')
    .replace(/\x0c([a-zA-Z])/g, '\\f$1')
    .replace(/\x09(heta|an|imes|ext|o\b|au|riangle|op)/g, '\\t$1')
    .replace(/\x0d(ight|ho|angle|m\b)/g, '\\r$1');
}

export function repairNoteMarkdown(content: string): string {
  if (!content) return content;
  const lines = content.split(/\r?\n/);
  const result: string[] = [];
  let fenceMarker = '';
  let fenceChar = '';
  let inBlockMath = false;

  for (const line of lines) {
    if (fenceMarker) {
      result.push(line);
      const closeRe = new RegExp(`^${fenceChar}{${fenceMarker.length},}[ \\t]*$`);
      if (closeRe.test(line.trim())) {
        fenceMarker = '';
        fenceChar = '';
      }
      continue;
    }

    const fenceMatch = /^([`~]{3,})/.exec(line.trimStart());
    if (fenceMatch) {
      fenceMarker = fenceMatch[1];
      fenceChar = fenceMarker[0];
      result.push(line);
      continue;
    }

    if (inBlockMath) {
      const endIndex = line.indexOf('$$');
      if (endIndex >= 0) {
        result.push(repairMathSpan(line.slice(0, endIndex)) + line.slice(endIndex));
        inBlockMath = false;
      } else {
        result.push(repairMathSpan(line));
      }
      continue;
    }

    let repaired = '';
    let idx = 0;
    while (idx < line.length) {
      const tick = line[idx];
      if (tick === '`') {
        let tickEnd = idx;
        while (tickEnd < line.length && line[tickEnd] === '`') tickEnd++;
        const len = tickEnd - idx;
        const closeAt = line.indexOf('`'.repeat(len), tickEnd);
        if (closeAt >= 0) {
          repaired += line.slice(idx, closeAt + len);
          idx = closeAt + len;
          continue;
        }
        repaired += line.slice(idx);
        break;
      }

      if (tick === '$' && line[idx + 1] === '$') {
        const closeAt = line.indexOf('$$', idx + 2);
        if (closeAt >= 0) {
          repaired += `$$${repairMathSpan(line.slice(idx + 2, closeAt))}$$`;
          idx = closeAt + 2;
          continue;
        }
        repaired += `$$${repairMathSpan(line.slice(idx + 2))}`;
        inBlockMath = true;
        break;
      }

      if (tick === '$' && line[idx - 1] !== '\\') {
        let closeAt = -1;
        for (let scan = idx + 1; scan < line.length; scan++) {
          if (line[scan] === '$' && line[scan - 1] !== '\\') {
            closeAt = scan;
            break;
          }
        }
        if (closeAt > idx + 1) {
          repaired += `$${repairMathSpan(line.slice(idx + 1, closeAt))}$`;
          idx = closeAt + 1;
          continue;
        }
      }

      repaired += line[idx];
      idx++;
    }
    result.push(repaired);
  }

  return result.join(content.includes('\r\n') ? '\r\n' : '\n');
}

function countMatches(text: string, re: RegExp): number {
  return (text.match(re) || []).length;
}

export function validateNoteWidgets(content: string): string[] {
  const issues: string[] = [];
  if (!content) return issues;

  const lines = content.split(/\r?\n/);
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let isWidget = false;
  let widgetLines: string[] = [];
  let widgetIndex = 0;

  const checkBlock = (body: string, label: string) => {
    const scriptOpens = countMatches(body, /<script\b/gi);
    const scriptCloses = countMatches(body, /<\/script>/gi);
    if (scriptOpens !== scriptCloses) {
      issues.push(`${label}：<script> 与 </script> 标签数量不匹配`);
    }
    if (scriptOpens === 0) {
      issues.push(`${label}：缺少 <script>...</script> 交互逻辑，当前是静态 HTML`);
    }

    const svgOpens = countMatches(body, /<svg\b/gi);
    const svgCloses = countMatches(body, /<\/svg>/gi);
    if (svgOpens !== svgCloses) {
      issues.push(`${label}：<svg> 与 </svg> 标签数量不匹配`);
    }

    if (
      EXTERNAL_SCRIPT_RE.test(body) ||
      EXTERNAL_LINK_RE.test(body) ||
      FETCH_CALL_RE.test(body) ||
      EXTERNAL_URL_RE.test(body)
    ) {
      issues.push(`${label}：包含外部资源或网络请求，必须完全自包含离线运行`);
    }

    if (!INTERACTION_RE.test(body)) {
      issues.push(`${label}：未检测到拖动或控件事件绑定，请使用 CodeSipWidget.bindDrag 或控件监听`);
    }

    if (svgOpens > 0 && /\boffset[XY]\b/.test(body)) {
      issues.push(
        `${label}：SVG 交互使用了 offsetX/offsetY（在手机触摸和子元素上会失灵），请改用 CodeSipWidget.bindDrag(svg, function(x, y) { ... })`,
      );
    }

    const styleChunks = [
      ...(body.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []),
      ...(body.match(/\bstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi) || []),
    ].join('\n');
    if (FIXED_WIDE_PX_RE.test(styleChunks)) {
      issues.push(
        `${label}：检测到固定大像素宽度（会导致手机竖屏溢出），请改用 width: 100%、max-width 或内置 .w-grid 响应式布局`,
      );
    }
  };

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (!inFence) {
      const widgetMatch = WIDGET_FENCE_START_RE.exec(trimmed);
      if (widgetMatch) {
        inFence = true;
        fenceChar = widgetMatch[1][0];
        fenceLen = widgetMatch[1].length;
        isWidget = true;
        widgetLines = [];
        widgetIndex++;
        continue;
      }
      const otherFence = ANY_FENCE_START_RE.exec(trimmed);
      if (otherFence && otherFence[1]) {
        inFence = true;
        fenceChar = otherFence[1][0];
        fenceLen = otherFence[1].length;
        isWidget = false;
      }
      continue;
    }

    const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}[ \\t]*$`);
    if (closeRe.test(trimmed)) {
      if (isWidget) {
        checkBlock(widgetLines.join('\n'), `图解 ${widgetIndex}`);
      }
      inFence = false;
      isWidget = false;
      widgetLines = [];
      continue;
    }

    if (isWidget) widgetLines.push(line);
  }

  if (inFence && isWidget) {
    issues.push(`图解 ${widgetIndex}：代码块未正确闭合，缺少结束围栏`);
  }

  return issues;
}
