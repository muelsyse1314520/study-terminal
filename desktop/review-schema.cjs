const reviewSchema = `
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
 PRAGMA user_version=5;`;
module.exports = { reviewSchema };
