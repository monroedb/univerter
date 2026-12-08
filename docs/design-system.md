# Design system

Univerter's UI kit lives in `packages/ui` (`@univerter/ui`). The direction is D8 in `docs/DECISIONS.md` ("soft tactile").
Tokens are in `packages/ui/src/styles/tokens.css`, and every contrast pair is in `docs/design-contrast.md`. The living
style guide is at `/design`: it shows every component in every state, plus the `?theme=dark|light` and `?cat=<category>`
switches.

**Setup.** Import `@univerter/ui/styles.css` once in the root layout. It brings in the tokens, the base styles, utilities
and the self-hosted fonts. Import components from `@univerter/ui`. `Category`, `CATEGORIES` and `formatBytes` come from
`@univerter/core`; the UI package does not re-export them. Import lucide icons one at a time, like
`import Lock from '@lucide/svelte/icons/lock'`.

## Rules

**Soft by default.** The look is cream paper and warm ink, with 1px hairlines (ink at 10% or 20%), soft blurred shadows
(`--shadow-xs` to `--shadow-xl`), and radii of 8, 12, 18 and 26 px (pills for badges and progress). Hover lifts an
element by 1px and gives it a larger shadow. Display titles use Bricolage Grotesque 800. File names, sizes and keycaps
use IBM Plex Mono.

**Exactly three hard-offset touches.** Nothing else gets a hard shadow.
1. **Primary button.** An ink fill on a `3px 3px 0` slab in the page's category colour (`--color-cat`). On hover it lifts
   1px onto a 4px slab. On `:active` it sinks `translate(3px,3px)` and the slab collapses to 0 over 80 ms.
2. **Keycaps** (`Kbd`). Mono type, a 1px control border and a `1.5px 1.5px 0` shadow.
3. **Focus ring.** A 3px teal outline with a 2px offset, on `:focus-visible` only. In dark mode it is a dark-ink ring
   on pastel fills. Text fields and selects get a `3px 3px 0` teal hard-offset shadow instead.

**Category colour (`data-cat`).** Set `data-cat="documents|images|audio|video|data"` on any element. Easiest is
`<AppShell cat=…>`, or the `cat` prop on Card, Chip, IconTile and similar. That element and its children then
re-point three tokens:
- `--color-cat`: the pastel, used for slabs, chips and icon tiles. Ink text passes AA on every pastel.
- `--color-cat-tint`: a tint for large areas such as the hero, the drop zone and tinted cards.
- `--color-cat-tint-strong`: a stronger tint for drag-over and selected rows.

Without `data-cat`, the pastel teal accent is used. The tints are **explicit per category and per theme**: never
`color-mix()` a pastel into the dark paper, because it turns muddy. The press-slab tokens are re-declared on every
`[data-cat]`, so nested categories work.

**Themes.** The page follows `prefers-color-scheme`. `<html data-theme="light|dark">` overrides it, and the choice is
stored in `localStorage['univerter:theme']` (`setThemePreference`). `static/theme-init.js` applies it before first
paint, so there is no inline script.

**Accessibility guard rails.**
- Hairlines are only for decorative edges. Form controls use `--color-control` (≥ 3:1).
- All text tokens pass 4.5:1. `--color-ink-faint` is decorative only.
- State is never shown by colour alone: there is always a check, an icon, a weight change or text as well.
- `prefers-reduced-motion` removes all movement, including the stripes and the lifts.
- Touch targets are ≥ 40px, or 44px on coarse pointers.

`demoState` props on several components force hover, focus or active for `/design` only. Don't use them in the app.

## Layout

### AppShell
Props: `sidebar?`, `topbar?`, `children`, `footer?` (snippets) and `cat?`. It renders the skip link, a sticky sidebar
column at 768px and wider, a top bar, `<main id="main">` and, when given, a `<footer>` (contentinfo) after main. `cat`
sets `data-cat` for the whole page. Use one per page. Below 768px the column gets bottom padding for the tab bar.

### Sidebar
Props: `items: NavItem[]` (`{ id, label, href, icon, cat?, count?, short?, children? }`), `current?`, `currentChild?`,
`label?`, `heading?`, and `header?` / `footer?` snippets.
- The current item gets its category fill, bold text and `aria-current="page"`.
- `children` (`NavChild[]`: `{ id, label, href }`, e.g. a category's tools) are listed under the item while it is
  current, with a category-coloured rule. The child matching `currentChild` gets a strong tint, bold text and
  `aria-current="page"`; the parent then says `aria-current="true"`. Children are desktop-only (not in the tab bar).
- Below 768px it becomes a fixed bottom tab bar that shows `short` labels and scrolls sideways when crowded. The header
  and footer show on desktop only.
- A11y: it is a `<nav>` with an aria-label.

### TopBar
Props: `logo?` and `actions?` snippets, `onsearch?`, `searchLabel?`, `showTheme?`.
- It holds a search trigger with ⌘K / Ctrl K keycaps (just an icon on phones), the OnDeviceBadge and the ThemeToggle.
  It is sticky.
- Wire `onsearch` to open the CommandPalette.

### SkipLink
Props: `href = '#main'`, `label`. It is visually hidden until focused. AppShell already includes it.

## Actions and display

### Button
Props:
- `variant`: `primary` (the default), `secondary`, `ghost` or `danger`.
- `size`: `sm`, `md` or `lg`.
- `loading`, `disabled`, `icon`, `iconRight`, `block`.
- `href`, which renders an `<a>`. Any other native attributes pass through.

States: hover, active, focus, disabled and loading.

Rules:
- Use one primary button per view for the main action.
- `danger` is for destructive confirmations.

A11y:
- `loading` sets `aria-busy`, shows a spinner and ignores clicks, but keeps focus.
- A disabled link becomes `role="link"` with `aria-disabled`.

### IconButton
Props:
- `icon` and `label`, both required. `label` becomes the `aria-label`, and also the tooltip unless `tooltip={false}`.
- `variant`: `ghost`, `secondary` or `danger`.
- `size`: `sm` (32px, or 40px on touch) or `md` (40px).
- `pressed`, which sets `aria-pressed`.

Use it only where the icon is unambiguous.

### Card
Props:
- `href` makes the whole card a link that lifts on hover.
- `tint`: `true` for the tint, or `'strong'`.
- `cat`, `padding` (`none`, `sm`, `md` or `lg`), `as` (the element when the card isn't a link), and `label`.

The surface has a hairline, a soft shadow and an 18px radius. Don't nest interactive cards.

### ToolCard
Props:
- Required: `href`, `title`, `description`, `cat`, `icon`, `from[]`, `to[]`.
- Optional: `badge`.

The whole card is one link, with an icon tile and "from → to" format chips. A11y: the link's name is the title, and the
chips are read as its description.

### Chip
Props:
- `tone`: `neutral`, `cat`, `ink`, `lock`, `success`, `danger` or `warning`.
- `cat`, `size` (`sm` or `md`), `mono` (for format labels), `icon`, `title`.

Chips are static labels and never interactive. Status tones need an `icon`, so colour isn't the only signal.

### FilterChip
Props:
- `selected` (bindable), `count`, `icon`, `cat`, `disabled`.
- `onchange`.
- `exclusive`, for one-of-many groups where clicking the selected chip keeps it on.

It is a toggle button with `aria-pressed`. When selected it gets an ink fill and a check. Put a group of them in
`role="group"` with a label.

### Icon
Props: `icon`, `size` (18 by default), `strokeWidth`, `label`. It is decorative (`aria-hidden`) unless you pass
`label`, which makes it `role="img"` with that name.

### IconTile
Props: `icon`, `cat`, `size` (`sm`, `md`, `lg` or `xl`), `tilt`. It is a rounded pastel tile in the category colour,
and decorative.

### Kbd
Props: `children` and `label?`, a spoken name such as "Command" for ⌘. This is hard-offset touch 2.

### Spinner
Props: `size` (16 by default). It is decorative: pair it with `aria-busy` or visible text.

### ProgressBar
Props:
- `value`: a number from 0 to 1, or null for indeterminate.
- `label` (required), `showLabel`, `working`.
- `size` (`sm` or `md`) and `tone` (`ink`, `cat`, `success` or `danger`).

It is a rounded pill. Soft diagonal stripes move while `working`, and stop under reduced motion. A11y: it uses
`role="progressbar"` with `aria-valuenow` as a percentage and an accessible name.

### OnDeviceBadge
Props: `label?`, `align` (`start` or `end`), `open` (bindable).
- It is the lavender "On-device" pill with a lock. It is a disclosure button that opens a short "nothing leaves your
  device" popover.
- It has `aria-expanded` and `aria-controls`. Esc closes it and returns focus to the badge, and an outside click also
  closes it.
- Keep it visible on every page.

### ThemeToggle
Props: `value` (bindable: `system`, `light` or `dark`), `compact` (icons only), `onchange`.
- It is a native radio group, so the arrow keys work.
- It writes `<html data-theme>` and localStorage. Choosing "System" clears both.

## Forms

All fields use `--color-control` borders and the hard-offset focus shadow, and keep their native semantics.

### TextField
Props: `label` (required), `hideLabel`, `value` (bindable), `hint`, `error`, `id`. Other input attributes pass through.

The error state shows a danger border, an icon and text. A11y: it wires `aria-describedby` to the hint and the error,
and sets `aria-invalid`.

### Select
Props: `label` (required), `hideLabel`, `options: Option[]`, `value` (bindable), `placeholder`, `size`, `hint`,
`onvaluechange`.

It is a styled native `<select>`, so the mobile pickers keep working. Inside queue rows, use `hideLabel`, which keeps the
label for screen readers.

### Toggle
Props: `checked` (bindable), `label`, `description`, `disabled`, `onchange`.
- It is a button with `role="switch"` and `aria-checked`.
- When on, the knob moves right and shows a check, so the state doesn't rely on colour.
- Use it for settings that apply immediately.

### Slider
Props: `label`, `value` (bindable), `min`, `max`, `step`, `unit`, `unitLabel`, `hint`, `format`.
- It is a native range input with a live `<output>`.
- `aria-valuetext` includes the spoken unit, such as "80 percent".

### OptionsForm
Props: `schema: OptionSchema` (from `@univerter/core`), `values?`, `onchange(values)`, `label` (the group's accessible
name, e.g. "PDF to Markdown options").
- It renders each field with the kit's controls: `select` → Select, `multiselect` → a fieldset of Checkboxes, `number`
  → Slider (`control: 'slider'`) or a number TextField (`unit` goes in the label; `optional` shows "Original" when
  empty), `boolean` → Toggle, `text` → TextField.
- `visibleWhen` hides fields, and `advanced` fields sit behind a "More options (n)" disclosure with `aria-expanded`.
- Values are resolved with `resolveOptions`, so junk never reaches a control. Number and text inputs keep the raw text
  while typing and show the schema's problem as the field error; numbers snap to `step`.
- Number fields are text inputs with `inputmode="decimal"`, not `type="number"`, because number inputs show and
  parse the browser locale ("0,5"). A typed comma becomes a dot, and values always show with a dot.
- It emits the whole values object on every change. Wrap it in `{#key converterId}` when the schema changes.

### Checkbox
Props: `checked` (bindable), `indeterminate`, `label`, `hideLabel`, `description`, `oncheckedchange`.

It is a native checkbox: checked shows an ink fill and a tick, and indeterminate shows a bar. Use indeterminate for
select-all.

## Files and queue

### DropZone
Props:
- `onfiles(PickedFile[])` (required).
- `title`, `helper`, `accept`, `icon`, `folder`, `disabled`, `compact`, and a `children` snippet.
- `listenPaste`, to take pasted files.
- `dragging`, which forces the drag-over look for the design page.

Behaviour:
- It is a tinted panel with no dashed border. On drag-over it switches to `--color-cat-tint-strong` and lifts.
- It has "Choose files", "Choose folder" and a paste hint.
- Folders are walked, and `relativePath` is filled in.
- It stops the drop from propagating, so DropOverlay doesn't add the files a second time.

Set `listenPaste` on only one drop zone per page.

### DropOverlay
Props: `onfiles` (required), `enabled`, `preview`, `contained`. Mount it once per page.
- While files are dragged over the window, it shows a full-page "Drop to add N files" overlay. A polite live region
  announces it.
- Esc, leaving the window or dropping hides it.
- A drop anywhere emits the files. Its default is always prevented, so the browser never opens a dropped file in place
  of the app.

### QueueTable
Props:
- `rows: QueueRowData[]` (required).
- `label`, `selectable`, `onselectall`, `onapplytype(type, target)`.
- `actions` and `empty` snippets.
- Every QueueRow callback: `ontarget`, `onselect`, `onretry`, `onremove`, `ondownload`, `oncancel`, `onfallback`.

It is presentational. It renders a totals header, a toolbar ("Set all <type> files to <format>") and an ARIA table.
Below a 44rem container width, the rows turn into cards. Rows use `content-visibility: auto`, so hundreds of rows stay
smooth.

### QueueRow
Props: `row: QueueRowData`, `selectable`, and the callbacks above.

`QueueRowData.status` is one of `queued`, `probing`, `converting`, `done`, `failed`, `cancelled`, `needs-fallback` or
`unsupported`. Each status shows an icon and text, plus a progress bar while converting and the reason when it fails.
`probing` ("Checking…", with a spinner) is the per-file support check before a row can run.

Optional fields:
- `label`: the engine's progress label under the bar ("Page 14 of 40").
- `note`: support info under "Queued", e.g. "Needs the fallback engine (~12 MB download)".
- `warning`: shown with a warning icon on any status except done and unsupported, e.g. the memory warning.
- `errorDetail`: technical detail, shown as the failure reason's tooltip. Never file contents.

The file name is mono and truncated in the middle, with the full name in `title`. The target select is disabled while
converting or done. A11y: it is a `role="row"` of `role="cell"`s, and every icon button has a file-specific label.

## Overlays

### Modal
Props: `open` (bindable), `title` (required), `description`, `size` (`sm`, `md` or `lg`), `dismissible` (true by
default), `initialFocus` (a selector), `onclose`, and `children` / `footer` snippets.
- It is a native `<dialog>` opened with `showModal()`, so the page is inert behind it.
- Focus moves to the first field in the body (or `initialFocus`), and Tab wraps inside the dialog.
- Esc, the Close button or a backdrop click closes it, and focus returns to the opener.
- With `dismissible={false}`, Esc and the backdrop do nothing. Use that only for blocking confirmations.

### CommandPalette
Props:
- `open` (bindable), `items: PaletteItem[]`, `groups`.
- `filter` (`fuzzyFilter` by default), `onselect`.
- `placeholder`, `label`, `hotkey` (⌘K / Ctrl+K, on by default), `limit`, `footerNote`.

It is a modal `<dialog>` holding an ARIA 1.2 combobox and a grouped listbox.
- Focus stays in the input. The arrow keys move `aria-activedescendant`, Ctrl+Home and Ctrl+End jump, and Enter picks.
- Esc closes it and Tab wraps.
- Focus returns to the opener on close, including after picking an item.

### Toaster
Render one near the app root and call `toaster.success | info | error(message, { title?, duration? })` from anywhere.
- It has two live regions that are always present: polite for info and success, assertive for errors.
- At most 3 toasts are visible, and the rest queue.
- Desktop: bottom right. Below 768px: a compact full-width stack just under the top bar, so toasts never cover queue
  row actions or the bottom tab bar.
- Toasts auto-dismiss after 5 s (8 s for errors; `duration: 0` keeps one open). The timer pauses on hover and on focus.

### Toast
Toaster renders this for each item. Its prop is `toast: ToastItem`. It is a `role="group"` named by its variant, and it
has a "Dismiss notification" button. Don't use it on its own.

## Helpers (`@univerter/ui`)

- `splitForMiddleTruncate(name)`.
- `fuzzyFilter` and `fuzzyScore`.
- `filesFromDataTransfer`, `filesFromInput`, `filesFromClipboard` and `dragHasFiles`.
- `getThemePreference`, `setThemePreference` and `THEME_STORAGE_KEY`.
- `isApplePlatform`.
- The types `IconComponent`, `Option` and `PickedFile`.

## Brand mark (`apps/web/src/lib/shell/Logo.svelte`)

A heavy ink "U" (a rounded stroke, no font needed) on a rounded square in the page's `--color-cat`, sitting on a small
ink slab offset to the bottom right. `static/icons/mark.svg` is the same drawing in fixed colours (pastel teal);
`apps/web/scripts/make-icons.mjs` renders the PWA icons (192, 512, maskable 512, Apple touch), `favicon.ico`
(16/32/48) and the OpenGraph image from it with headless Chrome. Shown on /design under "Keys, badges and tiles".
