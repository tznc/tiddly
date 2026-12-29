import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./components/alert-dialog";
import { basenameForDisplay } from "./wiki-import";

interface ImportDialogProps {
  /** Paths or names of the files to import, or null when closed. */
  paths: string[] | null;
  onClose: () => void;
  onImport: () => void;
}

/** Asks before anything from outside the app is saved in the wiki. */
const ImportDialog = ({ paths, onClose, onImport }: ImportDialogProps) => (
  <AlertDialog open={paths !== null} onOpenChange={(open) => !open && onClose()}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Import {paths?.length === 1 ? "1 file" : `${paths?.length ?? 0} files`}?</AlertDialogTitle>
        <AlertDialogDescription>
          This content comes from outside the app and hasn't been checked. It can replace notes with the same title and
          change how your wiki works. Plugins stay off until you review them. Only import files you trust.
          {paths?.some((path) => /\.apkg$/i.test(path)) && (
            <span className="mt-2 block font-medium text-foreground">
              Review progress from Anki is not imported. Cards already in this wiki keep their schedule.
            </span>
          )}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {paths && (
        <ul className="m-0 max-h-40 list-none space-y-1 overflow-y-auto rounded-md border border-border bg-muted/50 p-3 text-sm">
          {paths.map((path) => (
            <li className="truncate" key={path} title={path}>
              {basenameForDisplay(path)}
            </li>
          ))}
        </ul>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction onClick={onImport}>Import</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

export default ImportDialog;
