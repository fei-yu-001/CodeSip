import { memo, Fragment, type ReactNode } from 'react';
import { jsx, jsxs } from 'react/jsx-runtime';
import { toJsxRuntime, type Components } from 'hast-util-to-jsx-runtime';
import type { RootContent } from 'hast';
import type { MarkdownChunk } from './types';

// Each top-level block is rendered on its own so an inline annotation strip can
// follow the exact block that owns it. Parsing still happens once per document.
export const MarkdownChunkView = memo(function MarkdownChunkView({
  chunk,
  components,
  after,
}: {
  chunk: MarkdownChunk;
  components: Partial<Components>;
  after?: (node: RootContent, index: number) => ReactNode;
}) {
  return (
    <>
      {chunk.tree.children.map((child, index) => (
        <Fragment key={index}>
          {toJsxRuntime(
            { type: 'root', children: [child] },
            {
              Fragment,
              jsx,
              jsxs,
              components,
              ignoreInvalidStyle: true,
              passKeys: true,
              passNode: true,
            },
          )}
          {after?.(child, index)}
        </Fragment>
      ))}
    </>
  );
});
