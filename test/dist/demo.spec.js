import { expect, test } from "@playwright/test";

const DEMO_HTML = "/demo/index.html";

test("a search action stays available across filtering and keeps option navigation on the field", async ({
  page,
}) => {
  await page.goto(DEMO_HTML);
  const field = page.getByRole("combobox", { name: "Find a guide" });
  const picker = page.locator(".cb-popover:popover-open");
  const action = picker.getByRole("button", { name: "Include descriptions" });
  const suggestion = picker.getByRole("option", { name: "Getting started" });

  await field.fill("install");
  await expect(suggestion).toHaveCount(0);
  await expect(picker.getByRole("listbox").getByRole("button")).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(action).toBeFocused();
  await page.keyboard.press("Space");
  await expect(action).toHaveAttribute("aria-pressed", "true");
  await expect(suggestion).toBeVisible();
  await expect(action).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(field).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("Getting started");
  await expect(picker).toHaveCount(0);

  await field.fill("keyboard");
  await page.keyboard.press("Tab");
  await expect(action).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await expect(picker).toHaveCount(0);
});

test("badges sit below the input and clear all updates the native multiple select", async ({ page }) => {
  await page.goto(DEMO_HTML);
  const source = page.locator("#teams");
  const field = page.getByRole("combobox", { name: "Project teams" });
  const control = page.locator("#teams-widget .cb-control");
  const chips = page.locator("#teams-widget .cb-chips");
  const picker = page.locator(".cb-popover:popover-open");
  const clear = picker.getByRole("button", { name: "Clear all teams" });
  await expect(source).toHaveValues(["research", "engineering"]);
  const fieldBox = await field.boundingBox();
  const chipsBox = await chips.boundingBox();
  expect(chipsBox.y).toBeGreaterThanOrEqual(fieldBox.y + fieldBox.height);

  await field.focus();
  await expect(control).toHaveCSS("outline-style", "none");
  await expect(field).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("ArrowLeft");
  const engineering = chips.locator(".cb-chip", { hasText: "Engineering" });
  await expect(engineering).toBeFocused();
  await expect(engineering).toHaveCSS("outline-style", "solid");
  await expect(field).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Delete");
  await expect(source).toHaveValues(["research"]);

  await field.fill("unknown");
  await expect(picker.getByRole("option")).toHaveCount(0);
  await expect(clear).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(clear).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(source).toHaveValues([]);
  await expect(chips).toBeEmpty();
  await expect(field).toBeFocused();
  await expect(picker).toHaveCount(0);
  expect(await source.evaluate((select) => new FormData(select.form).getAll(select.name))).toEqual([]);

  await field.press("ArrowDown");
  await expect(picker).toHaveCount(1);
  await expect(clear).toHaveCount(0);

  await page.getByRole("button", { name: "Reset demo form" }).click();
  await expect(source).toHaveValues(["research", "engineering"]);
  await field.focus();
  await expect(clear).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Submit demo form" })).toBeFocused();
  await expect(picker).toHaveCount(0);
  await expect(source).toHaveValues(["research", "engineering"]);

  await field.focus();
  await clear.click();
  await expect(source).toHaveValues([]);
});

test("demo page works over http(s) from the dist bundle in enhanced mode", async ({ page }) => {
  await page.goto(DEMO_HTML);

  const state = await page.evaluate(() => ({
    defined: typeof customElements.get("combo-box"),
    widgets: document.querySelectorAll("combo-box").length,
    enhancedModes: [...document.querySelectorAll("combo-box")].filter(
      (item) => item.combobox?.mode === "enhanced",
    ).length,
  }));

  expect(state.defined).toBe("function");
  expect(state.widgets).toBeGreaterThan(5);
  expect(state.enhancedModes).toBe(state.widgets);
  await expect(page.locator("#support-status")).toHaveText(/Enhanced mode active/);
});

test("demo page respects ?native=1 fallback from the dist bundle", async ({ page }) => {
  await page.goto(`${DEMO_HTML}?native=1`);

  const modes = await page.evaluate(() =>
    [...document.querySelectorAll("combo-box")].map((item) => item.combobox?.mode),
  );

  expect(modes.length).toBeGreaterThan(5);
  expect(modes.every((mode) => mode === "fallback")).toBe(true);
  await expect(page.locator("#support-status")).toHaveText(/Basic fallback forced/);
  await expect(page.locator("#guide-search")).toHaveAttribute("list", "guides");
  await expect(page.locator("#teams")).toBeVisible();
  await expect(page.locator("#teams")).toHaveValues(["research", "engineering"]);
  await expect(page.locator("#teams-help")).toBeHidden();
});

test("demo page works directly from file:// via the dist bundle", async ({ page }) => {
  const fileUrl = new URL("../../demo/index.html", import.meta.url).href;
  await page.goto(fileUrl);

  const state = await page.evaluate(() => ({
    defined: typeof customElements.get("combo-box"),
    upgraded: document.getElementById("doctor-widget").combobox != null,
    formUsable: document.getElementById("demo-form") !== null,
  }));

  expect(state.defined).toBe("function");
  expect(state.upgraded).toBe(true);
  expect(state.formUsable).toBe(true);
});

for (const { id, previous, label, values } of [
  {
    id: "specialties",
    previous: "doctor",
    label: "Psychiatry",
    values: ["cardiology", "neurology", "psychiatry"],
  },
  { id: "priorities", previous: "tags", label: "First contact", values: ["a"] },
]) {
  test(`the ${id} demo picker follows its focused control during page scroll`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(DEMO_HTML);

    const select = page.locator(`#${id}`);
    const control = page.locator(`#${id} + .cb-control`);
    const input = control.locator(".cb-input");
    await page.locator(`#${previous} + .cb-control .cb-input`).focus();
    await control.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await input.focus();
    const picker = page.locator(".cb-popover:popover-open");
    await expect(picker).toHaveCount(1);
    const row = picker.getByRole("option", { name: label, exact: true });
    await expect(row).toBeVisible();

    const geometry = await control.evaluate((element) => {
      const popover = document.querySelector(".cb-popover:popover-open");
      const gap = () => popover.getBoundingClientRect().top - element.getBoundingClientRect().bottom;
      const before = gap();
      const start = window.scrollY;
      window.scrollBy(0, 80);
      return { before, immediate: gap(), scrolled: window.scrollY - start };
    });
    expect(geometry.scrolled).toBeGreaterThan(50);
    expect(geometry.before).toBeCloseTo(4, 0);
    expect(geometry.immediate).toBeCloseTo(4, 0);

    await row.click();
    await expect(select).toHaveValues(values);
  });
}

test("demo index keeps disabled optgroup selections locked until the group is enabled", async ({ page }) => {
  await page.goto(DEMO_HTML);
  await page.evaluate(() => document.getElementById("plans-widget").whenReady());

  // Starter (removable), Legacy 2019 and Starter 2019 legacy (locked: no ×).
  const chips = page.locator("#plans-widget .cb-chip");
  await expect(chips).toHaveCount(3);
  await expect(chips.nth(0).locator(".cb-chip-remove")).toHaveCount(1);
  await expect(chips.nth(1).locator(".cb-chip-remove")).toHaveCount(0);
  await expect(chips.nth(2).locator(".cb-chip-remove")).toHaveCount(0);

  // A locked chip keeps symmetric inline padding (no button fills the end).
  const lockedPadding = await chips.nth(1).evaluate((chip) => {
    const style = getComputedStyle(chip);
    return [style.paddingInlineStart, style.paddingInlineEnd];
  });
  expect(lockedPadding[0]).toBe(lockedPadding[1]);

  // Disabled-group rows are announced and refuse activation.
  await page.locator("#plans + .cb-control .cb-input").focus();
  const retired = page.locator(".cb-popover:visible .cb-option", { hasText: "Bronze" });
  await expect(retired).toHaveAttribute("aria-disabled", "true");
  await retired.dispatchEvent("click");
  await expect(chips).toHaveCount(3);

  // clear() spares the locked selections; the duplicate "starter" survives
  // through its retired option node only.
  await page.locator("#clear-plans").click();
  await expect(chips).toHaveCount(2);
  await page.locator("#remove-starter").click();
  await expect(page.locator("#plans-status")).toHaveText('remove("starter") → false');
  const remaining = await page.evaluate(() =>
    document.getElementById("plans-widget").combobox.getSelectedValues(),
  );
  expect(remaining).toEqual(["legacy", "starter"]);

  // Enabling the group + refresh() unlocks rows and chips alike.
  await page.locator("#toggle-plans-group").click();
  await expect(chips.locator(".cb-chip-remove")).toHaveCount(2);
});

test("query-builder demo turns a suggestion into application state", async ({ page }) => {
  await page.goto("/demo/query-builder.html");

  const input = page.locator("#query");
  await input.fill("Martin");
  await page.locator(".cb-popover:visible .cb-option", { hasText: "Name" }).click();

  await expect(page.locator(".query-token-field .query-token-key-label")).toHaveText("Name");
  await expect(page.locator(".query-token-field .query-token-value")).toHaveText("Martin");
  await expect(input).toHaveValue("");
  const state = await page.locator("#filters-value").inputValue();
  expect(JSON.parse(state)).toEqual({
    scope: "people",
    filters: [{ field: "name", label: "Name", query: "Martin" }],
    groupBy: null,
    favorite: false,
  });

  const tokenWidth = await page
    .locator(".query-token-field")
    .evaluate((token) => token.getBoundingClientRect().width);
  await page.locator(".query-token-field").hover();
  const hoveredWidth = await page
    .locator(".query-token-field")
    .evaluate((token) => token.getBoundingClientRect().width);
  expect(Math.abs(hoveredWidth - tokenWidth)).toBeLessThan(0.5);
  await page.locator(".query-token-edit").click();
  await page.locator("#filter-dialog-value").fill("Dubois");
  await page.locator("#filter-dialog-save").click();
  await expect(page.locator(".query-token-field .query-token-value")).toHaveText("Dubois");

  await page.locator("#picker-toggle").click();
  await page.locator('#query-menu button[data-group="salesperson"]').click();
  await expect(page.locator(".query-token-group .query-token-value")).toHaveText("Salesperson");
  const colors = await page.evaluate(() => ({
    filter: getComputedStyle(document.querySelector(".query-token-field .query-token-key")).backgroundColor,
    group: getComputedStyle(document.querySelector(".query-token-group .query-token-key")).backgroundColor,
  }));
  expect(colors.filter).not.toBe(colors.group);
});

test("service-options demo renders gated options with metadata and native value", async ({ page }) => {
  await page.goto("/demo/service-options.html");

  // Rich rows: duration pills and inline reasons, text-built by render.option.
  const input = page.locator("#service-option + .cb-control .cb-input");
  await input.click();
  const pills = page.locator(".cb-popover:visible .service-option-duration");
  await expect(pills).toHaveCount(4);
  await expect(pills.nth(0)).toHaveText("15 min");
  await expect(page.locator(".cb-popover:visible .service-option-reason")).toHaveCount(2);

  // Gated rows: native disabled semantics surfaced, title propagated by the
  // core, data-tooltip markup produced by the application renderer. The Actual
  // tooltip runtime itself is not under test here.
  const gated = page.locator(".cb-popover:visible .cb-option[aria-disabled='true']");
  await expect(gated).toHaveCount(2);
  await expect(gated.first()).toHaveAttribute("title", /Reserved for members/);
  const tooltipRow = page.locator(
    ".cb-popover:visible .cb-option[aria-disabled='true'] .service-option[data-tooltip]",
  );
  await expect(tooltipRow).toHaveCount(2);

  // Keyboard skips disabled rows: first ArrowDown lands on Standard session.
  await input.press("ArrowDown");
  const activeId = await input.getAttribute("aria-activedescendant");
  const activeText = await page.locator(`#${activeId}`).innerText();
  expect(activeText).toContain("Standard session");

  // Selecting commits the native value exactly once.
  await input.press("Enter");
  await expect(page.locator("#service-option")).toHaveValue("standard-45");
  await expect(page.locator("#service-option-status")).toHaveText(/standard-45/);
});

test("Actual CSS bridge keeps SVG chip removal visible and functional", async ({ page }) => {
  await page.goto("/demo/actual-css.html");

  const remove = page.locator("#skills + .cb-control .cb-chip-remove").first();
  await expect(remove).toBeVisible();
  const geometry = await remove.evaluate((button) => ({
    button: button.getBoundingClientRect().width,
    icon: button.querySelector("svg").getBoundingClientRect().width,
  }));
  expect(geometry.button).toBeGreaterThan(0);
  expect(geometry.icon).toBeGreaterThan(0);

  await remove.click();
  await expect(page.locator("#skills + .cb-control .cb-chip")).toHaveCount(2);
});

test("Actual CSS bridge follows the theme border width on fields and the picker", async ({ page }) => {
  await page.goto("/demo/actual-css.html");

  // Brutalist thickens --border-width to 2px. The bridge must carry it to the
  // control and the top-layer picker, or only the native .input next to the
  // combobox would look like the theme.
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "brutalist";
  });

  const widths = await page.evaluate(() => {
    const width = (selector) => getComputedStyle(document.querySelector(selector)).borderTopWidth;
    return {
      plain: width(".grid-2 .input"),
      control: width("#skills + .cb-control"),
      text: width(".cb-text-control"),
      popover: width(".cb-popover"),
    };
  });

  expect(widths.control).toBe(widths.plain);
  expect(widths.text).toBe(widths.plain);
  expect(widths.popover).toBe(widths.plain);
  expect(widths.control).toBe("2px");
});

test("directory demo renders rich rows and cancels navigate activations without native side effects", async ({
  page,
}) => {
  await page.goto("/demo/directory-picker.html");
  const input = page.locator("#member + .cb-control .cb-input");

  await input.fill("denis");
  const rows = page.locator(".cb-popover:visible .directory-result");
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator(".directory-avatar")).toHaveText("DL");
  await expect(rows.first()).toContainText("Designer · Platform");
  await expect(rows.first().locator(".directory-hint")).toHaveText("Profile →");

  // Keyboard activation of a navigate row: same beforeselect seam as click.
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(page.locator("#directory-status")).toHaveText(/Would navigate to \/people\/denis-leonard/);
  await expect(page.locator("#member")).toHaveValue("");
  expect(await page.locator("#member option").count()).toBe(1);

  // Click parity: reload, then click the navigate row.
  await page.goto("/demo/directory-picker.html");
  const clicked = page.locator("#member + .cb-control .cb-input");
  await clicked.fill("denis");
  await page.locator(".cb-popover:visible .cb-option", { hasText: "Denis Léonard" }).first().click();
  await expect(page.locator("#directory-status")).toHaveText(/Would navigate to \/people\/denis-leonard/);
  await expect(page.locator("#member")).toHaveValue("");
  expect(await page.locator("#member option").count()).toBe(1);
});

test("directory demo selects a normal row and keeps hostile labels as text", async ({ page }) => {
  await page.goto("/demo/directory-picker.html");
  const input = page.locator("#member + .cb-control .cb-input");

  await input.fill("fredy");
  await page.locator(".cb-popover:visible .cb-option", { hasText: "Fredy Denis" }).click();
  await expect(page.locator("#member")).toHaveValue("84");
  await expect(page.locator("#directory-value")).toHaveText(/84.*Fredy Denis/);

  await input.fill("<img");
  const hostile = page.locator(".cb-popover:visible .cb-option", { hasText: "<img" });
  await expect(hostile).toHaveCount(1);
  expect(await hostile.locator("img").count()).toBe(0);
});

test("place demo gates short queries, keeps results transient, then materializes one option", async ({
  page,
}) => {
  await page.goto("/demo/place-picker.html");
  const input = page.locator("#place + .cb-control .cb-input");

  await input.fill("s");
  await expect(page.locator(".cb-popover:visible .place-result")).toHaveCount(0);
  // Below the threshold no search runs: the empty row names the wait
  // instead of reporting a miss.
  await expect(page.locator(".cb-popover:visible .cb-empty")).toHaveText(
    "Type at least 2 characters to search…",
  );
  expect(await page.locator("#place option").count()).toBe(1);

  await input.fill("saint");
  const rows = page.locator(".cb-popover:visible .place-result");
  await expect(rows.first()).toBeVisible();
  await expect(rows.first().locator(".place-result-label")).toHaveText("Saint-Gilles");
  await expect(rows.first().locator(".place-result-secondary")).toHaveText("Belgium");
  // Transient: the catalogue is untouched until a selection happens.
  expect(await page.locator("#place option").count()).toBe(1);

  await rows.first().click();
  await expect(page.locator("#place")).toHaveValue("place-1");
  await expect(page.locator("#place-value")).toHaveText(/place-1.*Saint-Gilles/);
  await expect(page.locator("#place-status")).toHaveText(/secondary: Belgium/);
  expect(await page.locator("#place option").count()).toBe(2);
});

test("place demo renders hostile labels as text", async ({ page }) => {
  await page.goto("/demo/place-picker.html");
  const input = page.locator("#place + .cb-control .cb-input");

  await input.fill("xss");
  const hostile = page.locator(".cb-popover:visible .cb-option", { hasText: "Saint-XSS" });
  await expect(hostile).toHaveCount(1);
  await expect(hostile.locator(".place-result-label")).toHaveText("<b>Saint-XSS</b>");
  expect(await hostile.locator("b").count()).toBe(0);
});

test("empty rows distinguish waiting-for-input from genuine misses", async ({ page }) => {
  await page.goto("/demo/place-picker.html");
  const place = page.locator("#place + .cb-control .cb-input");
  await place.fill("zzz-no-such-place");
  await expect(page.locator(".cb-popover:visible .cb-empty")).toHaveText('No places for "zzz-no-such-place"');

  await page.goto("/demo/directory-picker.html");
  const member = page.locator("#member + .cb-control .cb-input");
  await member.click();
  await expect(page.locator(".cb-popover:visible .cb-empty")).toHaveText("Type to search the directory…");
  await member.fill("zzz-no-such-member");
  await expect(page.locator(".cb-popover:visible .cb-empty")).toHaveText(
    'No members for "zzz-no-such-member"',
  );
});

test("position demo measures the sticky mismatch sequentially, one picker at a time", async ({ page }) => {
  await page.goto("/demo/position-modes.html");
  await page.setViewportSize({ width: 900, height: 720 });

  const EXPECTED_GAP = 4;
  const state = await page.evaluate(async () => {
    const frames = (count) =>
      new Promise((resolve) => {
        const tick = (remaining) => {
          if (remaining <= 1) resolve();
          else requestAnimationFrame(() => tick(remaining - 1));
        };
        requestAnimationFrame(() => tick(count));
      });
    const gapOf = (combo) => {
      const anchor = combo.anchor || combo.control;
      const anchorRect = anchor.getBoundingClientRect();
      const popoverRect = combo.popover.getBoundingClientRect();
      return popoverRect.top - anchorRect.bottom;
    };
    const out = {};
    for (const id of ["bad-widget", "good-widget"]) {
      const box = document.getElementById(id);
      const combo = await box.whenReady();
      window.scrollTo(0, document.getElementById("toolbar").offsetTop);
      await frames(2);
      const opened = combo.show();
      await frames(1);
      window.scrollBy(0, 300);
      const immediate = gapOf(combo); // same task: no correction has run yet
      await frames(2);
      const settled = gapOf(combo);
      combo.hide();
      out[id] = {
        opened,
        position: combo.popover.style.position,
        immediate,
        settled,
      };
    }
    return { ...out, stuck: document.getElementById("toolbar").getBoundingClientRect().top <= 1 };
  });

  expect(state.stuck).toBe(true);
  expect(state["bad-widget"].opened).toBe(true);
  expect(state["good-widget"].opened).toBe(true);
  expect(state["bad-widget"].position).toBe("absolute");
  expect(state["good-widget"].position).toBe("fixed");

  // The forced-document picker trails the stuck toolbar until the next
  // correction; the viewport one never detaches. Both converge afterwards.
  expect(Math.abs(state["bad-widget"].immediate - EXPECTED_GAP)).toBeGreaterThan(100);
  expect(Math.abs(state["good-widget"].immediate - EXPECTED_GAP)).toBeLessThan(2);
  expect(Math.abs(state["bad-widget"].settled - EXPECTED_GAP)).toBeLessThan(2);
  expect(Math.abs(state["good-widget"].settled - EXPECTED_GAP)).toBeLessThan(2);

  // The demo button runs the same protocol and renders both verdicts,
  // leaving no picker open behind.
  await page.locator("#run").click();
  await expect(page.locator("#bad-result")).toHaveText(/temporarily detached/);
  await expect(page.locator("#good-result")).toHaveText(/correct coordinate model/);
  await expect(page.locator(".cb-popover:visible")).toHaveCount(0);
});
