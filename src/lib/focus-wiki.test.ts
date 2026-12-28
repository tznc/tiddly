import { afterEach, expect, it } from "vitest";
import { focusWiki, focusWikiAfterDialogs } from "./focus-wiki";

let stop = () => {};

afterEach(() => {
  stop();
  document.body.replaceChildren();
});

const page = (html: string) => {
  document.body.innerHTML = `${html}<iframe></iframe>`;
  return document.querySelector("iframe")!;
};

it("takes the focus when nothing in the shell has it", () => {
  const frame = page("");
  focusWiki(frame);
  expect(document.activeElement).toBe(frame);
});

it("leaves the focus in a shell field", () => {
  const frame = page("<input>");
  const field = document.querySelector("input")!;
  field.focus();
  focusWiki(frame);
  expect(document.activeElement).toBe(field);
});

it.each(["dialog", "alertdialog"])("leaves the focus alone while a shell %s is open", (role) => {
  const frame = page(`<div role="${role}"></div>`);
  focusWiki(frame);
  expect(document.activeElement).toBe(document.body);
});

const later = () => new Promise((resolve) => setTimeout(resolve, 10));

const closing = async (html: string) => {
  const frame = page(`<div id="closing">${html}</div>`);
  stop = focusWikiAfterDialogs(() => frame);
  document.querySelector("#closing")!.remove();
  await later();
  return frame;
};

it("takes the focus back when a shell dialog closes and leaves it nowhere", async () => {
  const frame = await closing('<div role="dialog"></div>');
  expect(document.activeElement).toBe(frame);
});

it("does not move the focus when something else leaves the page", async () => {
  await closing("<p>A notice</p>");
  expect(document.activeElement).toBe(document.body);
});

it("leaves the focus where the closing dialog put it", async () => {
  const frame = page('<button></button><div role="dialog"></div>');
  const button = document.querySelector("button")!;
  stop = focusWikiAfterDialogs(() => frame);
  setTimeout(() => button.focus());
  document.querySelector('[role="dialog"]')!.remove();
  await later();
  expect(document.activeElement).toBe(button);
});
