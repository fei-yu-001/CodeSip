import { parseMarkdown } from './parse';
import { createMarkdownWorkerHandler } from './workerHandler';
import type { ParseRequest, ParseResponse } from './types';

const handleMessage = createMarkdownWorkerHandler(
  (message: ParseResponse) => self.postMessage(message),
  parseMarkdown,
);
self.onmessage = (event: MessageEvent<ParseRequest>) => {
  handleMessage(event.data);
};
