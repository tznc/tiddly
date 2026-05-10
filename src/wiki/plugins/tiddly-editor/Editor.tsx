import { useEffect, useRef, useState, type DragEvent, type FC } from "react";
import {
  DragHandleButton,
  SideMenu,
  SideMenuController,
  useCreateBlockNote,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
    filterTiddlers(filter: string): string[];
  };
};


/** Values stored in `fields` (TW serializes most as strings; runtime may surface `Date` / `string[]`). */
type TiddlerFieldValue = string | string[] | Date | undefined;

/** Canonical field bag on a TW5 tiddler (`$tw.wiki.getTiddler` / `new $tw.Tiddler`). */
type TiddlerFields = Record<string, TiddlerFieldValue> & {
  bag?: string;
  title?: string;
  text?: string;
  type?: string;
  tags?: string | string[];
  created?: Date | string;
  creator?: string;
  modified?: Date | string;
  modifier?: string;
  revision?: string;
  "draft.title"?: string;
  "draft.of"?: string;
};

/** `$tw.Tiddler` instance at the widget/React boundary (inspectors also show getters like `.title` mirroring `fields`). */
type Tiddler = {
  cache?: Record<string, unknown>;
  fields: TiddlerFields;
};

interface EditorProps {
  tiddler: Tiddler;
}

const DragOnlySideMenu: FC = () => (
  <SideMenu>
    <DragHandleButton />
  </SideMenu>
);

function stopDragEventPropagation(event: DragEvent): void {
  event.stopPropagation();
}

function Editor({ tiddler }: EditorProps) {
  console.log('tiddler',tiddler);

  // return null
  // const [selectedTags, setSelectedTags] = useState<string[]>(() =>
  //   parseTwList(initialFields?.tags)
  // );
  // const [availableTags, setAvailableTags] = useState<string[]>(() =>
  //   collectAvailableTags()
  // );
  // const selectedTagsRef = useRef<string[]>(selectedTags);
  // const isReadonlyRef = useRef<boolean>(isReadonlyTiddler(initialFields));
  // const isReadonly = isReadonlyRef.current;
  // const isHydratingRef = useRef(false);

  // useEffect(() => {
  //   selectedTagsRef.current = selectedTags;
  // }, [selectedTags]);

  // const initialText = readMarkdownFromFields(initialFields);

  // const saveDraft = useRef(
  //   createDebouncedSaver(() => {
  //     const editorRef = editorRefHolder.current;
  //     if (!editorRef || isReadonlyRef.current || isHydratingRef.current) return;
  //     const markdown = editorRef.blocksToMarkdownLossy();
  //     writeMarkdownToDraft(
  //       draftTitleRef.current,
  //       markdown,
  //       stringifyTwList(selectedTagsRef.current)
  //     );
  //   }, 150)
  // );
  // const draftTitleRef = useRef(draftTitle);
  // draftTitleRef.current = draftTitle;
  // const editorRefHolder = useRef<ReturnType<typeof useCreateBlockNote> | null>(
  //   null
  // );

  const editor = useCreateBlockNote({
    // initialContent: [{ type: "paragraph", content: "" }],
    // defaultStyles: true,
    // dropCursor: {
    //   color: "var(--lf-accent)",
    //   width: 2,
    // },
    // domAttributes: {
    //   editor: {
    //     class:
    //       "min-h-[220px] px-1 py-2 text-sm leading-7 text-foreground focus:outline-none",
    //     spellcheck: "true",
    //   },
    // },
  });

  const hydrateFromMarkdown = (markdown: string) => {
    const blocks = editor.tryParseMarkdownToBlocks(markdown);
    console.log('blocks',blocks);
    const currentIds = editor.document.map((block) => block.id);
    if (currentIds.length === 0) return;
    editor.replaceBlocks(currentIds, blocks);
  };

  useEffect(() => {
    hydrateFromMarkdown(tiddler.fields.text ?? "");
  }, []);

  // useEffect(() => {
  //   setAvailableTags(uniqueTags([...collectAvailableTags(), ...selectedTags]));
  // }, [selectedTags]);

  // useEffect(() => {
  //   if (isReadonly || isHydratingRef.current) return;
  //   const md = editor.blocksToMarkdownLossy();
  //   writeMarkdownToDraft(draftTitle, md, stringifyTwList(selectedTags));
  // }, [draftTitle, isReadonly, selectedTags, editor]);

  // useEffect(() => {
  //   return () => {
  //     saveDraft.current.clear();
  //   };
  // }, [saveDraft]);

  return (
    <div className="w-full space-y-3">
      {/* {!isReadonly && <TitleEditor draftTitle={draftTitle} readonly={isReadonly} />} */}
      <BlockNoteView
        // className="w-full [&_.bn-container]:w-full [&_.bn-editor]:w-full [&_.bn-editor]:max-w-none [&_.bn-editor]:break-words"
        editor={editor}
        // editable={!isReadonly}
        theme="light"
        onDragStart={stopDragEventPropagation}
        onDragOver={stopDragEventPropagation}
        onDrop={stopDragEventPropagation}
        formattingToolbar
        linkToolbar
        slashMenu
        filePanel={false}
        tableHandles
        sideMenu={false}
        onChange={(...args) => {
          console.log('onChange args', args)
          // if (isReadonly || isHydratingRef.current) return;
          // saveDraft.current.schedule();
        }}
      >
        {/* {!isReadonly && <SideMenuController sideMenu={DragOnlySideMenu} />} */}
      </BlockNoteView>
      {/* {!isReadonly && (
        <TagsEditor
          value={selectedTags}
          options={availableTags}
          onChange={setSelectedTags}
        />
      )} */}
    </div>
  );
}

export default Editor
