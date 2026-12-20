import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import InteractiveWidget from './InteractiveWidget';

const WIDGET_LANG_RE = /\blanguage-(?:codesip-widget|interactive-html|widget-html)\b/i;

// Do not execute raw model HTML or fetch model-generated remote images.
// Interactive widget blocks render only inside a strict allow-scripts sandbox iframe.
export default function QiqiAnswer({
  content,
  streaming = false,
}: {
  content: string;
  streaming?: boolean;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[[rehypeKatex, { trust: false, strict: 'ignore', maxExpand: 500, maxSize: 20 }]]}
      skipHtml
      components={{
        pre: ({ children }) => {
          const child = Array.isArray(children) ? children[0] : children;
          const props =
            child && typeof child === 'object' && 'props' in child
              ? (child.props as { className?: string; children?: unknown })
              : undefined;
          if (props?.className && WIDGET_LANG_RE.test(props.className)) {
            const raw = String(props.children ?? '').replace(/\n$/, '');
            return <InteractiveWidget code={raw} autoRun={!streaming} streaming={streaming} />;
          }
          return <pre>{children}</pre>;
        },
        img: ({ alt }) => <span>{alt ? `[图片：${alt}]` : '[图片]'}</span>,
        a: ({ href, children }) => (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        ),
      }}
    >
      {content}
    </ReactMarkdown>
  );
}
