import type { ReaderIdentity } from './readerIdentity';
import type { QiqiContext, QiqiConversation } from './qiqiChat';

export interface ReadingExplanation {
  id: string;
  conversationId: string;
  context: QiqiContext;
  question: string;
  content: string;
  outdated: boolean;
}

// Project existing, completed chat replies onto their original file. No second
// copy of the answer, new credential store, or background model request is needed.
export function readingExplanations(
  conversations: QiqiConversation[],
  identity: ReaderIdentity,
  sourceHash?: string,
): ReadingExplanation[] {
  const threads = new Map<string, ReadingExplanation>();
  for (const conversation of conversations) {
    let question = '';
    for (const message of conversation.messages) {
      if (message.role === 'user') question = message.content;
      const context = message.context;
      if (
        message.role !== 'assistant' ||
        message.status !== 'complete' ||
        !message.content.trim() ||
        !context ||
        context.identity.userId !== identity.userId ||
        context.identity.libraryId !== identity.libraryId ||
        context.identity.path !== identity.path
      )
        continue;
      const id = JSON.stringify([
        conversation.id,
        context.line,
        context.snippet,
        context.sourceHash,
      ]);
      threads.set(id, {
        id,
        conversationId: conversation.id,
        context,
        question,
        content: message.content,
        outdated: !!context.sourceHash && !!sourceHash && context.sourceHash !== sourceHash,
      });
    }
  }
  return [...threads.values()].sort((a, b) => a.context.line - b.context.line);
}
