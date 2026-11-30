const workspaceSchema = `
 CREATE TABLE document_meta(doc TEXT PRIMARY KEY REFERENCES documents(id), tags TEXT NOT NULL, favorite INTEGER NOT NULL CHECK(favorite IN (0,1)));
 CREATE TABLE saved_views(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, filter TEXT NOT NULL);
 CREATE TABLE document_index(doc TEXT PRIMARY KEY REFERENCES documents(id), complete INTEGER NOT NULL CHECK(complete IN (0,1)), error TEXT NOT NULL);
 PRAGMA user_version=6;`;
module.exports = { workspaceSchema };
