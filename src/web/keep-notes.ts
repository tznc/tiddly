// Tells the user when this browser cannot open or save the wiki, and hands
// over a copy of its notes.
import { toast } from "sonner";
import { showProblem } from "./StartProblem";
import { zip } from "./zip";

const NOT_SAVED = "wiki-not-saved";

/** Reads the wiki folder: JSON, path to file (see zip.ts). */
type Files = () => Promise<string | undefined>;

/** Downloads the wiki folder as a zip, or as it is saved when that is not a folder. */
const downloadCopy = async (files: Files) => {
  const saved = await files().catch(() => {
    throw new Error("This browser could not read the notes. Restart the browser, then try again.");
  });
  if (saved === undefined) throw new Error("This browser has no notes saved for this wiki.");
  let copy = { type: "txt", content: new Blob([saved]) };
  try {
    copy = { type: "zip", content: zip(JSON.parse(saved)) };
  } catch (error) {
    console.error("[tiddly] the saved wiki is damaged; downloading it as it is", error);
  }
  const url = URL.createObjectURL(copy.content);
  const download = `tiddly-wiki-${new Date().toISOString().slice(0, 10)}.${copy.type}`;
  Object.assign(document.createElement("a"), { href: url, download }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

export const showNotOpened = (files: Files) =>
  showProblem({
    title: "Tiddly could not open this wiki",
    text: "Tiddly has not changed or deleted any of its notes. Try again, or download a copy of the notes.",
    action: { label: "Try again", run: () => window.location.reload() },
    other: { label: "Download a copy", run: () => downloadCopy(files) },
  });

let retry: ReturnType<typeof setTimeout> | undefined;
const askToStay = (event: Event) => event.preventDefault();

/** Says that the changes are not saved and tries again, until `hideNotSaved`. */
export const showNotSaved = (reason: string, files: Files, saveAgain: () => unknown) => {
  clearTimeout(retry);
  retry = setTimeout(saveAgain, 5000);
  window.addEventListener("beforeunload", askToStay);
  toast.error("Your last changes are not saved", {
    id: NOT_SAVED,
    description: `${reason} Keep this tab open: Tiddly tries again every few seconds.`,
    duration: Number.POSITIVE_INFINITY,
    classNames: { actionButton: "max-sm:h-11!" },
    action: {
      label: "Download a copy",
      onClick: (event) => {
        event.preventDefault();
        downloadCopy(files).catch((error: Error) => toast.error(error.message));
      },
    },
  });
};

export const hideNotSaved = () => {
  clearTimeout(retry);
  window.removeEventListener("beforeunload", askToStay);
  toast.dismiss(NOT_SAVED);
};
