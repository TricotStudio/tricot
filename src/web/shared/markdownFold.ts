// How much of a long text the page renders as Markdown until someone asks for the rest. A person may paste a document
// of any length into a note or a message, and turning a megabyte of Markdown into elements takes seconds on every
// render, so a text past this shows its start and a button for the rest (markdown.tsx).
import { sliceTo } from '../../core/format';

export const MD_FOLD = 20_000;

// Where the part shown ends: the whole text when it fits, else the last blank line (or, failing that, line) in the
// second half of what fits, else the limit itself, never between the two halves of an emoji. The shown part is a
// prefix of the text, so a task list's line numbers in it are the text's own.
export function foldedAt(text: string, limit = MD_FOLD): number {
  if (text.length <= limit) return text.length;
  const paragraph = text.lastIndexOf('\n\n', limit);
  if (paragraph >= limit / 2) return paragraph;
  const line = text.lastIndexOf('\n', limit);
  if (line >= limit / 2) return line;
  return sliceTo(text, limit).length;
}
