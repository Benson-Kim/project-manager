import { expect, test, type Page } from "@playwright/test";
import { messages } from "../src/lib/messages";
import { people } from "../src/lib/messages/projects";

const newEntry = messages.datasheet.newEntryField;

async function addPerson(page: Page, name: string, role: string): Promise<void> {
  await page.goto("/projects/2/risks-issues?id=new");
  const form = page.getByTestId("risk-issue-form");
  await form.getByRole("combobox", { name: messages.risksIssues.owner }).fill(name);
  await form.getByTestId("combobox-add-new").first().click();
  const dialog = page.getByRole("dialog", { name: people.addTitle });
  await dialog.getByLabel(people.roleTitle).fill(role);
  await dialog.getByTestId("person-save").click();
  await expect(dialog).toBeHidden();
}

test("a name typed into the table offers the directory and holds two namesakes", async ({
  page,
}) => {
  const name = `E2E Twin ${Date.now()}`;
  await addPerson(page, name, "Analyst");
  await addPerson(page, name, "Tester");

  await page.goto("/projects/2/risks-issues?view=list");
  const owner = page
    .getByTestId("datasheet-add-row")
    .getByRole("combobox", { name: newEntry(messages.risksIssues.owner) });
  await owner.fill(name);
  await expect(page.getByText(people.picker.twoNamed)).toBeVisible();
  await owner.press("Enter");
  await expect(owner).toHaveValue(name);
  await expect(owner).toHaveAttribute("aria-invalid", "true");

  const option = page.getByRole("option", { name: `${name} — Analyst` });
  await expect(option).toBeInViewport();
  await option.click();
  await expect(owner).toHaveValue(`${name} — Analyst`);
  await expect(page.getByText(people.picker.twoNamed)).toBeHidden();
});
