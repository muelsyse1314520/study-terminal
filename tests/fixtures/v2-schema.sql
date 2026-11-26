-- Schema from the released v0.1.1 library. Keep unchanged as a migration fixture.
 CREATE TABLE assets(hash TEXT PRIMARY KEY, bytes BLOB NOT NULL);
 CREATE TABLE documents(id TEXT PRIMARY KEY, name TEXT NOT NULL, course TEXT NOT NULL,
   sourceHash TEXT NOT NULL REFERENCES assets(hash), pdfHash TEXT NOT NULL REFERENCES assets(hash),
   pages INTEGER NOT NULL CHECK(pages>0), converter TEXT NOT NULL, created TEXT NOT NULL,
   page INTEGER NOT NULL DEFAULT 1, zoom REAL NOT NULL DEFAULT 1, rotation INTEGER NOT NULL DEFAULT 0,
   lastRead INTEGER NOT NULL DEFAULT 0, UNIQUE(course,name,sourceHash,pdfHash));
 CREATE TABLE notes(id TEXT PRIMARY KEY, doc TEXT NOT NULL REFERENCES documents(id), anchor TEXT NOT NULL,
   body TEXT NOT NULL, created TEXT NOT NULL);
 PRAGMA application_id=1398035780;
 PRAGMA user_version=1;

 CREATE TABLE ai_threads(id TEXT PRIMARY KEY, doc TEXT NOT NULL REFERENCES documents(id), anchor TEXT NOT NULL, image TEXT NOT NULL, created TEXT NOT NULL);
 CREATE TABLE ai_turns(id TEXT PRIMARY KEY, thread TEXT NOT NULL REFERENCES ai_threads(id), question TEXT NOT NULL,
  sources TEXT NOT NULL, answer TEXT NOT NULL DEFAULT '', citations TEXT NOT NULL DEFAULT '[]',
  invalidCitations INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, error TEXT NOT NULL DEFAULT '', created TEXT NOT NULL,
  noteId TEXT REFERENCES notes(id) ON DELETE SET NULL);
 CREATE VIRTUAL TABLE page_index USING fts5(doc UNINDEXED, page UNINDEXED, text, anchor UNINDEXED, tokenize='trigram');
 PRAGMA user_version=2;