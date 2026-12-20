import { useEffect, useId, useRef, useState } from 'react';
import type { Components } from 'hast-util-to-jsx-runtime';
import './table.css';

const Table: Components['table'] = ({ children, node }) => {
  const scroll = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const hintId = useId();
  useEffect(() => {
    const element = scroll.current;
    const table = element?.querySelector('table');
    if (!element || !table) return;
    const measure = () => {
      const hasOverflow = element.scrollWidth > element.clientWidth + 1;
      setOverflow(hasOverflow);
      setCanScrollRight(element.scrollWidth - element.clientWidth - element.scrollLeft > 2);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(table);
    element.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, []);
  return (
    <div className="reader-table">
      <div
        className="reader-table-frame"
        data-overflow-right={canScrollRight ? 'true' : undefined}
      >
        <div
          className="md-table-wrapper reader-table-scroll-container"
          ref={scroll}
          data-source-line={node?.position?.start.line}
          tabIndex={overflow ? 0 : undefined}
          role={overflow ? 'region' : undefined}
          aria-label={overflow ? '可横向滚动的表格' : undefined}
          aria-describedby={overflow ? hintId : undefined}
        >
          <table className="reader-markdown-table">{children}</table>
        </div>
      </div>
      {overflow && (
        <p id={hintId} className="reader-table-hint">
          横向滑动查看完整表格 →
        </p>
      )}
    </div>
  );
};
const Header: Components['th'] = ({ children, align, style, colSpan, rowSpan, scope }) => (
  <th
    className="reader-table-th"
    colSpan={colSpan}
    rowSpan={rowSpan}
    scope={scope}
    style={{ textAlign: style?.textAlign ?? align ?? undefined }}
  >
    <div className="reader-cell-content">{children}</div>
  </th>
);
const Cell: Components['td'] = ({ children, align, style, colSpan, rowSpan }) => (
  <td
    className="reader-table-td"
    colSpan={colSpan}
    rowSpan={rowSpan}
    style={{ textAlign: style?.textAlign ?? align ?? undefined }}
  >
    <div className="reader-cell-content">{children}</div>
  </td>
);

// Both the cloud library and packaged, offline file reader use this mapping.
// Only sanitized structural properties are forwarded to the DOM.
export const readerTableComponents = {
  table: Table,
  th: Header,
  td: Cell,
} satisfies Partial<Components>;
