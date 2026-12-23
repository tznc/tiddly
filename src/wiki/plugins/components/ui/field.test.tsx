import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "./field";
import { Input } from "./input";
import { Label } from "./label";
import { NativeSelect, NativeSelectOption } from "./native-select";
import { Textarea } from "./textarea";

describe("form primitives", () => {
  afterEach(cleanup);

  it("labels each control by its FieldLabel", () => {
    render(
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="name">Name</FieldLabel>
          <Input id="name" />
        </Field>
        <Field>
          <FieldLabel htmlFor="notes">Notes</FieldLabel>
          <Textarea id="notes" />
        </Field>
        <Field>
          <FieldLabel htmlFor="kind">Kind</FieldLabel>
          <NativeSelect id="kind">
            <NativeSelectOption value="a">A</NativeSelectOption>
          </NativeSelect>
        </Field>
      </FieldGroup>,
    );
    expect(screen.getByLabelText("Name").tagName).toBe("INPUT");
    expect(screen.getByLabelText("Notes").tagName).toBe("TEXTAREA");
    expect(screen.getByLabelText("Kind").tagName).toBe("SELECT");
  });

  it("describes a control with its FieldDescription", () => {
    render(
      <Field>
        <FieldLabel htmlFor="path">Path</FieldLabel>
        <Input id="path" aria-describedby="path-help" />
        <FieldDescription id="path-help">Made from the name.</FieldDescription>
      </Field>,
    );
    const id = screen.getByLabelText("Path").getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(id)?.textContent).toBe("Made from the name.");
  });

  it("announces an error and marks the field invalid", () => {
    render(
      <Field data-invalid>
        <FieldLabel htmlFor="slug">Slug</FieldLabel>
        <Input id="slug" aria-invalid />
        <FieldError>Slug is taken.</FieldError>
      </Field>,
    );
    expect(screen.getByRole("alert").textContent).toBe("Slug is taken.");
    expect(screen.getByRole("group").hasAttribute("data-invalid")).toBe(true);
  });

  it("lists every error message and renders nothing without one", () => {
    const { rerender } = render(
      <FieldError errors={[{ message: "Too short." }, { message: "Too short." }, { message: "No spaces." }]} />,
    );
    const items = screen.getAllByRole("listitem").map((item) => item.textContent);
    expect(items).toEqual(["Too short.", "No spaces."]);
    rerender(<FieldError errors={[undefined]} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sets the orientation of a field", () => {
    render(
      <Field orientation="horizontal">
        <Label htmlFor="on">On</Label>
        <input id="on" type="checkbox" />
      </Field>,
    );
    expect(screen.getByRole("group").getAttribute("data-orientation")).toBe("horizontal");
  });

  it("names a fieldset by its legend", () => {
    render(
      <FieldSet>
        <FieldLegend>Location</FieldLegend>
      </FieldSet>,
    );
    expect(screen.getByRole("group", { name: "Location" }).tagName).toBe("FIELDSET");
  });
});
