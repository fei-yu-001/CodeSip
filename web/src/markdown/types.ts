import type { Root } from 'hast';
import type { OutlineItem } from '../readerState';

export interface MarkdownChunk {
  tree: Root;
  startLine: number;
  endLine: number;
}
export interface MarkdownDocument {
  chunks: MarkdownChunk[];
  outline: OutlineItem[];
}
export type ParseRequest =
  | { type: 'parse'; requestId: number; text: string }
  | { type: 'next'; requestId: number }
  | { type: 'cancel'; requestId: number };
export type ParseResponse =
  | { type: 'document'; requestId: number; outline: OutlineItem[]; total: number }
  | { type: 'chunk'; requestId: number; chunk: MarkdownChunk }
  | { type: 'error'; requestId: number };
