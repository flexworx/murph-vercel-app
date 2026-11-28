// Shared data shapes. A document is a list of blocks; blocks are split into sentences with stable ids.
export type BlockKind = 'heading' | 'paragraph';

export interface Block {
  kind: BlockKind;
  /** 1-6 for headings, 0 for paragraphs. */
  level: number;
  text: string;
  /** 1-based page number when the source has pages (PDF). */
  page?: number;
}

export interface Sentence {
  /** Stable id: "b<block>s<sentence>", e.g. "b12s0". Same input always gives the same ids. */
  id: string;
  blockIndex: number;
  index: number; // position in the whole document
  text: string;
}

export interface Segmented {
  blocks: Block[];
  sentences: Sentence[];
  /** sentence ids per block, in order */
  byBlock: string[][];
}

export type DocType = 'pdf' | 'docx' | 'md' | 'txt';

export interface StoredDoc {
  id: string;
  title: string;
  type: DocType;
  blocks: Block[];
  createdAt: number;
  openedAt: number;
  charCount: number;
}

export interface Progress {
  docId: string;
  sentenceId: string;
  rate: number;
  voice: string;
  engine: 'kokoro' | 'browser';
  updatedAt: number;
}

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';

export interface Note { id: string; docId: string; sentenceId: string; endSentenceId: string; quote: string; text: string; createdAt: number; updatedAt: number }
export interface Highlight { id: string; docId: string; sentenceId: string; endSentenceId: string; quote: string; color: HighlightColor; createdAt: number }
export interface Reminder { id: string; docId: string | null; sentenceId: string | null; message: string; dueAt: number; fired: boolean; createdAt: number }
