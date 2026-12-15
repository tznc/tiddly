"""Builds a fresh Anki base folder for the real-Anki smoke test.

Usage: seed.py <base dir> <AnkiConnect add-on dir> <port>

Creates the `tiddly-e2e` profile (no first-run dialogs), a collection with
the fixture decks below, and the AnkiConnect add-on configured for <port>.
"""

import json
import shutil
import sys
from pathlib import Path

from anki.collection import Collection
from aqt.profiles import ProfileManager

PROFILE = "tiddly-e2e"
ADDON_ID = "2055492159"
PARENT_DECK = "tiddly-e2e"
BASIC_DECK = "tiddly-e2e::Basic"
CLOZE_DECK = "tiddly-e2e::Cloze"
IMAGE_NAME = "tiddly-e2e.png"
# A 1x1 transparent PNG.
IMAGE_BYTES = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082"
)
BASIC_NOTES = [
    ("Capital of France", "Paris"),
    ("Capital of Japan", "Tokyo"),
    ("Image card", f'<img src="{IMAGE_NAME}">'),
    ("Script card", "Answer<script>window.__ankiScriptRan = true;</script>"),
]
CLOZE_NOTES = ["The {{c1::mitochondria}} is the powerhouse of the cell."]


def seed_profile(base: Path) -> None:
    pm = ProfileManager(base)
    pm.setupMeta()
    pm.create(PROFILE)
    pm.set_last_loaded_profile_name(PROFILE)
    # setLang also commits the profile manager's metadata, so it runs last.
    pm.setLang("en_US")


def seed_collection(base: Path) -> None:
    profile_dir = base / PROFILE
    profile_dir.mkdir(parents=True, exist_ok=True)
    col = Collection(str(profile_dir / "collection.anki2"))
    try:
        basic = col.models.by_name("Basic")
        basic_deck = col.decks.id(BASIC_DECK)
        for front, back in BASIC_NOTES:
            note = col.new_note(basic)
            note["Front"] = front
            note["Back"] = back
            col.add_note(note, basic_deck)

        cloze = col.models.by_name("Cloze")
        cloze_deck = col.decks.id(CLOZE_DECK)
        for text in CLOZE_NOTES:
            note = col.new_note(cloze)
            note["Text"] = text
            col.add_note(note, cloze_deck)

        col.media.write_data(IMAGE_NAME, IMAGE_BYTES)
        col.decks.select(col.decks.id(PARENT_DECK))
    finally:
        col.close()


def install_addon(base: Path, addon_src: Path, port: int) -> None:
    target = base / "addons21" / ADDON_ID
    shutil.copytree(addon_src, target)
    config = json.loads((addon_src / "config.json").read_text())
    config["webBindPort"] = port
    (target / "meta.json").write_text(json.dumps({"config": config}))


def main() -> None:
    base, addon_src, port = Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3])
    if base.exists():
        shutil.rmtree(base)
    base.mkdir(parents=True)
    seed_profile(base)
    seed_collection(base)
    install_addon(base, addon_src, port)


if __name__ == "__main__":
    main()
