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
 CREATE TABLE learning_jobs(id TEXT PRIMARY KEY, doc TEXT NOT NULL REFERENCES documents(id), kind TEXT NOT NULL,
  config TEXT NOT NULL, input TEXT NOT NULL, state TEXT NOT NULL, status TEXT NOT NULL, error TEXT NOT NULL,
  created TEXT NOT NULL, updated TEXT NOT NULL);
 CREATE TABLE learning_items(id TEXT PRIMARY KEY, doc TEXT NOT NULL REFERENCES documents(id), job TEXT NOT NULL REFERENCES learning_jobs(id),
  kind TEXT NOT NULL, ordinal INTEGER NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL, disabled INTEGER NOT NULL,
  created TEXT NOT NULL, updated TEXT NOT NULL, UNIQUE(job,ordinal));
 CREATE TABLE learning_revisions(item TEXT NOT NULL REFERENCES learning_items(id), revision INTEGER NOT NULL,
  payload TEXT NOT NULL, disabled INTEGER NOT NULL, created TEXT NOT NULL, PRIMARY KEY(item,revision));
 CREATE TABLE practice_sessions(id TEXT PRIMARY KEY, doc TEXT NOT NULL REFERENCES documents(id), questions TEXT NOT NULL,
  answers TEXT NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
 PRAGMA user_version=3;
ALTER TABLE ai_turns ADD COLUMN run TEXT NOT NULL DEFAULT '{}';
PRAGMA user_version=4;


 CREATE TABLE review_settings(id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL);
 CREATE TABLE review_cards(id TEXT PRIMARY KEY, item TEXT NOT NULL UNIQUE REFERENCES learning_items(id),
  doc TEXT NOT NULL REFERENCES documents(id), revision INTEGER NOT NULL, cycle INTEGER NOT NULL,
  snapshot TEXT NOT NULL, prompt TEXT NOT NULL, state TEXT NOT NULL, due TEXT NOT NULL,
  reinforce TEXT, paused TEXT NOT NULL, origin TEXT NOT NULL, version INTEGER NOT NULL,
  created TEXT NOT NULL, updated TEXT NOT NULL);
 CREATE INDEX review_due ON review_cards(due);
 CREATE TABLE review_sessions(id TEXT PRIMARY KEY, scope TEXT NOT NULL, cards TEXT NOT NULL,
  answers TEXT NOT NULL, status TEXT NOT NULL, current INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
 CREATE UNIQUE INDEX review_active ON review_sessions(status) WHERE status='active';
 CREATE TABLE review_events(id TEXT PRIMARY KEY, operation TEXT NOT NULL UNIQUE,
  card TEXT NOT NULL REFERENCES review_cards(id), session TEXT NOT NULL REFERENCES review_sessions(id),
  kind TEXT NOT NULL, rating INTEGER, before TEXT NOT NULL, after TEXT NOT NULL, algorithm TEXT NOT NULL,
  reversed TEXT REFERENCES review_events(id), answer TEXT NOT NULL, created TEXT NOT NULL);
 CREATE TABLE exercise_attempts(id TEXT PRIMARY KEY, origin TEXT NOT NULL, session TEXT NOT NULL,
  item TEXT NOT NULL REFERENCES learning_items(id), doc TEXT NOT NULL REFERENCES documents(id),
  revision INTEGER NOT NULL, correct INTEGER, graded INTEGER NOT NULL, at TEXT,
  ordered TEXT NOT NULL, legacy INTEGER NOT NULL, was_wrong INTEGER NOT NULL, UNIQUE(origin,session,item));
 CREATE INDEX exercise_item ON exercise_attempts(item,revision,ordered);
 CREATE TABLE study_questions(id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
  source TEXT NOT NULL, status TEXT NOT NULL, resolution TEXT NOT NULL, version INTEGER NOT NULL,
  created TEXT NOT NULL, updated TEXT NOT NULL);
 PRAGMA user_version=5;

 CREATE TABLE document_meta(doc TEXT PRIMARY KEY REFERENCES documents(id), tags TEXT NOT NULL, favorite INTEGER NOT NULL CHECK(favorite IN (0,1)));
 CREATE TABLE saved_views(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, filter TEXT NOT NULL);
 CREATE TABLE document_index(doc TEXT PRIMARY KEY REFERENCES documents(id), complete INTEGER NOT NULL CHECK(complete IN (0,1)), error TEXT NOT NULL);
 PRAGMA user_version=6;