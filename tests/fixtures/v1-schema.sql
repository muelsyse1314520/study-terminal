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
