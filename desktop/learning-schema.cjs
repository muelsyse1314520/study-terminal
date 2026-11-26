const learningSchema = `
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
 PRAGMA user_version=3;`;
module.exports = { learningSchema };
