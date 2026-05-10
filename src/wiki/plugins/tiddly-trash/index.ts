/**
 * Implements a trash can tiddler for TiddlyWiki.
 * 
 * In the UI, tiddlers can be moved to trash in the more button dropdown. 
 * When the tiddler is moved to trash, it is deleted from the wiki and added to a trash tiddler.
 * It cannot be searched for, and viewed in the sidebar/river.
 * It can only be viwed when the trash tiddler is opened.
 * When the trash tiddler is opened, it shows a list of all the tiddlers in trash.
 * When a tiddler is restored from trash, it is added back to the wiki and removed from the trash tiddler.
 * When a tiddler is permanently deleted from trash, it is deleted from the wiki and the trash tiddler.
 * The trash tiddler contains a list of all the tiddlers in trash.
 * The trash tiddler contains a button to permanently delete all tiddlers in the trash
 * Multiple tiddlers can be selected and then deleted in one click (multi-select ui)
 */