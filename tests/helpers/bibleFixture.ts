// Builds small real MyBible-format SQLite fixtures in temp dirs with node:sqlite.
import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export interface BibleFixtureOptions {
  path: string;
  optionalTables?: boolean; // default true: create books_all, stories, introductions
  trigger?: boolean;
  view?: boolean;
  extraTable?: boolean;
  missingTable?: 'info' | 'books' | 'verses';
  wrongColumns?: 'books' | 'verses'; // books missing long_name / verses missing text
  orphanBook?: boolean;
  badVerseNumber?: boolean;
  emptyVerses?: boolean;
  description?: string; // default 'Test Version'
  language?: string; // default 'en'
  versification?: string | null; // null/undefined = omit info row
  russianNumbering?: string | null;
}

const DEFAULT_BOOKS = [
  { num: 10, short: 'Gen', long: 'Genesis', color: '#ccccff' },
  { num: 20, short: 'Ex', long: 'Exodus', color: '#ccccff' },
  { num: 380, short: 'Obadiah', long: 'Obadiah', color: '#ffcccc' },
  { num: 470, short: 'Matt', long: 'Matthew', color: '#ccffcc' },
];

const DEFAULT_VERSES: { book: number; chapter: number; verse: number; text: string }[] = [
  { book: 10, chapter: 1, verse: 1, text: '<pb/>In the beginning <J>God</J> created <f>[1]</f>the heavens &amp; the earth.' },
  { book: 10, chapter: 1, verse: 2, text: 'Now the earth was formless and empty.' },
  { book: 10, chapter: 1, verse: 3, text: 'And God said, “Let there be light.”' },
  { book: 10, chapter: 2, verse: 1, text: 'Thus the heavens and the earth were completed.' },
  { book: 10, chapter: 2, verse: 2, text: 'By the seventh day God had finished his work.' },
  { book: 20, chapter: 1, verse: 1, text: 'These are the names of the sons of Israel.' },
  { book: 20, chapter: 1, verse: 2, text: 'Reuben, Simeon, Levi and Judah.' },
  { book: 380, chapter: 1, verse: 1, text: 'The vision of Obadiah.' },
  { book: 380, chapter: 1, verse: 2, text: '“See, I will make you small among the nations.”' },
  { book: 470, chapter: 5, verse: 4, text: 'Blessed are those who mourn, for they will be comforted.' },
];

export function createBibleFixture(opts: BibleFixtureOptions): void {
  const db = new DatabaseSync(opts.path);
  try {
    const optional = opts.optionalTables !== false;
    const hasInfo = opts.missingTable !== 'info';
    const hasBooks = opts.missingTable !== 'books';
    const hasVerses = opts.missingTable !== 'verses';

    if (hasInfo) {
      db.exec('CREATE TABLE info (name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (name))');
    }
    if (hasBooks) {
      if (opts.wrongColumns === 'books') {
        db.exec(
          'CREATE TABLE books (book_number NUMERIC NOT NULL, short_name TEXT NOT NULL, book_color TEXT NOT NULL, sorting_order NUMERIC NOT NULL DEFAULT 0, PRIMARY KEY (book_number))',
        );
      } else {
        db.exec(
          'CREATE TABLE books (book_number NUMERIC NOT NULL, short_name TEXT NOT NULL, long_name TEXT NOT NULL, book_color TEXT NOT NULL, sorting_order NUMERIC NOT NULL DEFAULT 0, PRIMARY KEY (book_number))',
        );
      }
    }
    if (hasVerses) {
      if (opts.wrongColumns === 'verses') {
        db.exec(
          'CREATE TABLE verses (book_number NUMERIC NOT NULL, chapter NUMERIC NOT NULL, verse NUMERIC NOT NULL, PRIMARY KEY (book_number, chapter, verse))',
        );
      } else {
        db.exec(
          "CREATE TABLE verses (book_number NUMERIC NOT NULL, chapter NUMERIC NOT NULL, verse NUMERIC NOT NULL, text TEXT NOT NULL DEFAULT '', PRIMARY KEY (book_number, chapter, verse))",
        );
      }
    }
    if (optional) {
      db.exec(
        'CREATE TABLE books_all (book_number NUMERIC NOT NULL, short_name TEXT NOT NULL, long_name TEXT NOT NULL, title TEXT, book_color TEXT NOT NULL, is_present BOOLEAN NOT NULL, sorting_order NUMERIC NOT NULL DEFAULT 0, PRIMARY KEY (book_number))',
      );
      db.exec(
        "CREATE TABLE stories (book_number NUMERIC NOT NULL, chapter NUMERIC NOT NULL, verse NUMERIC NOT NULL, order_if_several NUMERIC NOT NULL DEFAULT 0, title TEXT NOT NULL DEFAULT '', PRIMARY KEY (book_number, chapter, verse, order_if_several))",
      );
      db.exec(
        "CREATE TABLE introductions (book_number NUMERIC NOT NULL DEFAULT 0, introduction TEXT NOT NULL DEFAULT '', PRIMARY KEY (book_number))",
      );
    }
    if (opts.extraTable) {
      db.exec('CREATE TABLE extra_table (id INTEGER PRIMARY KEY)');
    }
    if (opts.trigger && hasVerses) {
      db.exec(
        'CREATE TRIGGER fixture_trigger AFTER INSERT ON verses BEGIN SELECT 1; END',
      );
    }
    if (opts.view && hasVerses) {
      db.exec('CREATE VIEW fixture_view AS SELECT book_number, chapter, verse FROM verses');
    }

    if (hasInfo) {
      const insertInfo = db.prepare('INSERT INTO info (name, value) VALUES (?, ?)');
      insertInfo.run('description', opts.description ?? 'Test Version');
      insertInfo.run('language', opts.language ?? 'en');
      if (opts.versification !== undefined && opts.versification !== null) {
        insertInfo.run('versification', opts.versification);
      }
      if (opts.russianNumbering !== undefined && opts.russianNumbering !== null) {
        insertInfo.run('russian_numbering', opts.russianNumbering);
      }
    }

    if (hasBooks) {
      if (opts.wrongColumns === 'books') {
        const insertBook = db.prepare(
          'INSERT INTO books (book_number, short_name, book_color, sorting_order) VALUES (?, ?, ?, ?)',
        );
        for (const b of DEFAULT_BOOKS) {
          insertBook.run(b.num, b.short, b.color, b.num);
        }
      } else {
        const insertBook = db.prepare(
          'INSERT INTO books (book_number, short_name, long_name, book_color, sorting_order) VALUES (?, ?, ?, ?, ?)',
        );
        for (const b of DEFAULT_BOOKS) {
          insertBook.run(b.num, b.short, b.long, b.color, b.num);
        }
      }
    }

    if (hasVerses && !opts.emptyVerses) {
      if (opts.wrongColumns === 'verses') {
        const insertVerse = db.prepare(
          'INSERT INTO verses (book_number, chapter, verse) VALUES (?, ?, ?)',
        );
        for (const v of DEFAULT_VERSES) {
          insertVerse.run(v.book, v.chapter, v.verse);
        }
      } else {
        const insertVerse = db.prepare(
          'INSERT INTO verses (book_number, chapter, verse, text) VALUES (?, ?, ?, ?)',
        );
        for (const v of DEFAULT_VERSES) {
          insertVerse.run(v.book, v.chapter, v.verse, v.text);
        }
        if (opts.orphanBook) {
          insertVerse.run(999, 1, 1, 'Verse from an unknown book.');
        }
        if (opts.badVerseNumber) {
          insertVerse.run(10, 0, 1, 'Verse with chapter zero.');
        }
      }
    }
  } finally {
    db.close();
  }
}

export function createTruncatedBibleFixture(path: string, validPath: string): void {
  const data = readFileSync(validPath);
  writeFileSync(path, data.subarray(0, Math.min(1000, data.length)));
}
