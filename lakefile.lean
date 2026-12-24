import Lake
open Lake DSL System

-- LemmaScript (Lean backend) and Velvet 2 are sibling checkouts, matching
-- upstream's reusable CI workflow:
--   git clone https://github.com/midspiral/LemmaScript.git ../LemmaScript
--   git clone --branch lemma2 https://github.com/namin/velvet.git ../velvet
require velvet from ".." / "velvet"
require LemmaScript from ".." / "LemmaScript"

package Tiddly where
  leanOptions := #[⟨`pp.unicode.fun, true⟩]

-- One lean_lib per verified TS module. Module names are flat and global, so
-- each source sets `//@ lean-module <plugin>-<file>` to avoid collisions.
@[default_target]
lean_lib SrsCore where
  srcDir := "src/wiki/plugins/tiddly-srs"
  roots := #[`«srs-core.types», `«srs-core.spec», `«srs-core.def», `«srs-core.proof»]

@[default_target]
lean_lib SharedTags where
  srcDir := "src/wiki/plugins"
  roots := #[`«shared-tags.types», `«shared-tags.spec», `«shared-tags.def», `«shared-tags.proof»]

@[default_target]
lean_lib HistoryDiff where
  srcDir := "src/wiki/plugins/tiddly-history"
  roots := #[`«history-diff.types», `«history-diff.spec», `«history-diff.def», `«history-diff.proof»]

@[default_target]
lean_lib SnapshotGc where
  srcDir := "src/wiki/plugins/tiddly-pdf"
  roots := #[`«snapshot-gc.types», `«snapshot-gc.def», `«snapshot-gc.proof»]

@[default_target]
lean_lib TrashCore where
  srcDir := "src/wiki/plugins/tiddly-trash"
  roots := #[`«trash-core.types», `«trash-core.spec», `«trash-core.def», `«trash-core.proof»]

@[default_target]
lean_lib OrgOutline where
  srcDir := "src/wiki/plugins/tiddly-org"
  roots := #[`«org-outline.types», `«org-outline.spec», `«org-outline.def», `«org-outline.proof»]

@[default_target]
lean_lib BulletsCore where
  srcDir := "src/wiki/plugins/tiddly-bullets"
  roots := #[`«bullets-core.spec», `«bullets-core.def», `«bullets-core.proof»]

@[default_target]
lean_lib UnusedTitle where
  srcDir := "src/wiki/plugins/lib"
  roots := #[`«unused-title»]

@[default_target]
lean_lib CalendarCore where
  srcDir := "src/wiki/plugins/tiddly-calendar"
  roots := #[`«calendar-core.spec», `«calendar-core.def», `«calendar-core.proof»]

@[default_target]
lean_lib ZettelCore where
  srcDir := "src/wiki/plugins/tiddly-zettelkasten"
  roots := #[`«zettel-core.types», `«zettel-core.spec», `«zettel-core.def», `«zettel-core.proof»]

@[default_target]
lean_lib TreeCore where
  srcDir := "src/wiki/plugins/tiddly-tree"
  roots := #[`«tree-core.types», `«tree-core.spec», `«tree-core.def», `«tree-core.proof»]

@[default_target]
lean_lib BoardMoveLines where
  srcDir := "src/wiki/plugins/tiddly-board"
  roots := #[`«board-move-lines.types», `«board-move-lines.spec», `«board-move-lines.def», `«board-move-lines.proof»]
