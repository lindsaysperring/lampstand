// Estimated reading time from visible text. Pure: shared by the day detail
// cards, the Today card and the Bible/SOP reader headers.

/** Average adult silent reading speed used for every estimate (words/min). */
export const READING_WORDS_PER_MINUTE = 200;

// A word is a run of letters/digits; an internal apostrophe keeps "God's" one
// word, while punctuation, dashes and newlines separate words.
const WORD_PATTERN = /[A-Za-z0-9]+(?:['\u2019][A-Za-z0-9]+)*/g;

export function countWords(text: string): number {
  const matches = text.match(WORD_PATTERN);
  return matches ? matches.length : 0;
}

export function countWordsInTexts(texts: readonly string[]): number {
  let total = 0;
  for (const text of texts) total += countWords(text);
  return total;
}

/** Whole minutes for a word count; null when there is no text, min 1 minute. */
export function estimateReadingMinutes(words: number): number | null {
  if (!Number.isFinite(words) || words <= 0) return null;
  return Math.max(1, Math.round(words / READING_WORDS_PER_MINUTE));
}

/** "≈ 5 min read" (or "≈ 1 hr 5 min read"); null when there is no text. */
export function formatReadingTime(words: number): string | null {
  const minutes = estimateReadingMinutes(words);
  return minutes === null ? null : formatReadingMinutes(minutes);
}

export function formatReadingMinutes(minutes: number): string {
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? `≈ ${hours} hr read` : `≈ ${hours} hr ${rest} min read`;
  }
  return `≈ ${minutes} min read`;
}
