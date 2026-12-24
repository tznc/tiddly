/** The formats that hold a tiddler's fields. TiddlyWiki can read them all; the app imports TID and JSON. */
export const DATA_TARGETS = ["tid", "json", "csv"];

type Fields = Record<string, string>;

/** A .tid file has one line per field and drops the spaces around each value. */
const fitsTidLine = ([name, value]: [string, string]) =>
  !name.includes(":") && !/[\r\n]/.test(value) && value === value.trim();

const tidFile = ({ text = "", ...fields }: Fields): string => {
  const entries = Object.entries(fields);
  const misfit = entries.find((entry) => !fitsTidLine(entry));
  if (misfit) throw new Error(`A .tid file cannot hold the field “${misfit[0]}” as it is. Export this note as JSON.`);
  return `${entries.map(([name, value]) => `${name}: ${value}\n`).join("")}\n${text}`;
};

const csvRow = (cells: string[]) => `${cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")}\n`;

export const tiddlerData = (fields: Fields, target: string): string => {
  if (target === "tid") return tidFile(fields);
  if (target === "json") return JSON.stringify([fields], null, 2);
  return csvRow(Object.keys(fields)) + csvRow(Object.values(fields));
};
