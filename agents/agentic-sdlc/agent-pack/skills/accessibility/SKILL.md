---
name: accessibility
description: Fernhill's accessibility standard. WCAG 2.2 AA, checked in a real browser, fixed in the PR. Load before auditing or fixing UI changes.
---

# Accessibility standard

## How to check

1. Start the app from the branch and open it in a real browser (Playwright, Chromium).
2. Visit every state the change touches: dialogs open, panels expanded, forms submitted.
3. Run axe-core with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`. axe finds about a third of WCAG issues, so also do step 4.
4. Keyboard check for every dialog: focus moves inside when it opens, Tab and Shift+Tab stay inside, Escape closes it, focus returns to the control that opened it. The dialog has `role="dialog"`, `aria-modal="true"` and a name.

## Common fixes

| Problem | WCAG 2.2 | Fix |
| --- | --- | --- |
| Image without alternative text | 1.1.1 | `alt` that says what the image shows; `alt=""` if decorative |
| Icon-only button | 4.1.2 | `aria-label` that names the action ("Close quick view") |
| Form control without a label | 1.3.1, 4.1.2 | A visible `<label for>` |
| Dialog without focus handling | 2.1.2, 2.4.3 | Move, trap and restore focus; Escape closes |

## Touch targets

Controls are at least the `size/touch-target` design token (44 px), above the WCAG 2.2 minimum of 24 px (SC 2.5.8).
