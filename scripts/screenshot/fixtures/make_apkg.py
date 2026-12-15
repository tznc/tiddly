"""Writes a small legacy-format Anki package (collection.anki2) for import tests.

Usage: python3 make_apkg.py OUT.apkg
"""

import json
import os
import sqlite3
import sys
import tempfile
import zipfile

NOTES = [
    (1700000000001, 2, ["perro", "dog"], "noun"),
    (1700000000002, 2, ["{{c1::gato}} means {{c2::cat}}", ""], ""),
    (1700000000003, 2, ["Days of the week", "lunes<br>martes"], ""),
]


def main(out):
    with tempfile.TemporaryDirectory() as tmp:
        db_path = os.path.join(tmp, "collection.anki2")
        db = sqlite3.connect(db_path)
        db.executescript(
            "CREATE TABLE col (id integer primary key, decks text not null);"
            "CREATE TABLE notes (id integer primary key, mid integer, tags text, flds text);"
            "CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer);"
        )
        decks = {"1": {"name": "Default"}, "2": {"name": "Spanish::Basics"}}
        db.execute("INSERT INTO col VALUES (1, ?)", (json.dumps(decks),))
        for index, (nid, did, fields, tags) in enumerate(NOTES, start=1):
            db.execute("INSERT INTO notes VALUES (?, 1, ?, ?)", (nid, f" {tags} ", "\x1f".join(fields)))
            db.execute("INSERT INTO cards VALUES (?, ?, ?, 0)", (index, nid, did))
        db.commit()
        db.close()
        with zipfile.ZipFile(out, "w") as archive:
            archive.write(db_path, "collection.anki2")


if __name__ == "__main__":
    main(sys.argv[1])
