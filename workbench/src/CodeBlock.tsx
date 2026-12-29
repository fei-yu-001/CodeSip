import { useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { Check, Copy, WrapText } from 'lucide-react';
import { useLiveAnnouncer } from '../../shared/ui/LiveAnnouncer';

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    const props = (node as { props?: { children?: ReactNode } }).props;
    return textOf(props?.children ?? '');
  }
  return '';
}

export default function CodeBlock({ children, ...rest }: ComponentPropsWithoutRef<'pre'>) {
  const { announce } = useLiveAnnouncer();
  const [copied, setCopied] = useState(false);
  const [wrap, setWrap] = useState(false);
  const child = Array.isArray(children) ? children[0] : children;
  const className =
    child && typeof child === 'object' && 'props' in child
      ? ((child as { props?: { className?: string } }).props?.className ?? '')
      : '';
  const language = /language-([\w-]+)/.exec(className)?.[1] ?? 'text';
  const source = textOf(child).replace(/\n$/, '');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(source);
      setCopied(true);
      announce('代码已复制', 'polite');
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className={`code-block ${wrap ? 'wrap' : ''}`}>
      <header className="code-head">
        <span className="code-lang">{language}</span>
        <div className="code-actions">
          <button
            type="button"
            onClick={() => setWrap((value) => !value)}
            aria-label={wrap ? '切换为横向滚动' : '切换为自动折行'}
            aria-pressed={wrap}
          >
            <WrapText size={13} />
            <span>{wrap ? '已折行' : '折行 / 滚动'}</span>
          </button>
          <span className="code-sep" aria-hidden="true" />
          <button type="button" onClick={copy} aria-label="复制代码" className={copied ? 'copied' : ''}>
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        </div>
      </header>
      <pre {...rest}>{children}</pre>
    </div>
  );
}
