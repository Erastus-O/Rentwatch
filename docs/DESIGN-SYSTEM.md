# RentWatch design system

RentWatch is built on **NokGridCore** (`@nokgridcore/ui` 0.4.0), themed for RentWatch by one file,
`web/theme.css`. Every surface uses the same components and the same tokens: the website
(rentwatch.org.uk), the landlord and tenant app, the onboarding page, the staff admin, the developer
workspace and the investor area. If you are building a screen, use a NokGridCore component and a
token. If neither exists, add a token to `web/theme.css` first, then use it.

## The feel

An airy, light interface for small landlords and their tenants, who are often anxious about money.

- **White space and hairlines, not boxes and shadows.** Pages are white (`nok-color-background-canvas`).
  Cards are white with a hairline (`nok-color-border-default`). Summary tiles are soft grey wells
  (`nok-color-background-sunken`). The only shadows are `rw-shadow-raised` (a card lifted on hover)
  and `rw-shadow-soft` (a selected filter segment).
- **Generous rounding.** Buttons and inputs `nok-spacing-radius-md` (12px), cards `nok-spacing-radius-lg`
  (16px), feature boxes `nok-spacing-radius-2xl` (24px).
- **Two brand colours** (Founder, 28 December 2026). **Primary `#540649`** (`rw-primary`, deep plum) is for the
  single main action on a screen, links, brand text and focus rings. **Secondary `#FC6DAB`** (`rw-secondary`, pink)
  is for secondary actions, tags, highlights and decorative icons. Everything else stays black, grey and white.
- **Status as pastel tints with clear ink.** Error, success, warning and info each have a tint
  (`nok-color-background-*`), a border and a darker text colour. Status is always said in words too,
  never by colour alone.
- **One typeface.** Inter everywhere, weights 400, 500 and 600. Headings are 500, never bold 700.

## Voice

Plain English, short sentences, the reader's words. Say what happened and what to do next.

- "Rent of £950 was due on 1 December. £500 has arrived." Not "Payment variance detected".
- Buttons are verbs that say what happens: **Add tenant**, **Send reminder**, **Claim next case**.
- Money is always pounds with a £ sign and commas: £3,400. Dates are written out: 1 December 2026.
  On the tenant's pages use `fDL` (`src/shared/domain.js`); `fD` still gives the short month (1 Dec 2026) on the
  landlord's dense tables and in emails until they are moved over (30 Dec 2026).
- Fictional demo data is labelled as fictional. Test-mode and illustration screens say so on the screen.

## Colour

| Use | Token |
|---|---|
| Page background | `nok-color-background-canvas` (white) |
| Card, panel, table, modal | `nok-color-background-surface` + `nok-color-border-default` |
| Summary tile, hovered row | `nok-color-background-sunken` |
| Main action | `nok-color-action-primary-default` (= `rw-primary` `#540649`), white text (12:1) |
| Secondary action | `nok-color-action-secondary-default` (= `rw-secondary` `#FC6DAB`), text `rw-primary` (5.3:1) |
| Links, brand text, focus ring | `nok-color-text-link`, `nok-color-text-brand`, `nok-color-border-focus` (all `rw-primary`) |
| Pink text on white | `rw-secondary-ink` (`#b3155e`); `#FC6DAB` itself is too light for text or white-on-pink |
| Soft wells | `rw-secondary-tint` (pink), `rw-primary-tint` (plum) |
| Back, Cancel, Edit | tertiary: `nok-color-action-tertiary-*` (white with a hairline) |
| Current menu item | `nok-color-background-brand-subtle` + `nok-color-text-brand` |
| Body text | `nok-color-text-primary`; supporting `nok-color-text-secondary` (`#6b6b6b`: at least 4.5:1 on white, the grey wells and the status tints); hints `nok-color-text-tertiary` |
| Owed, failed | `nok-color-text-error` on white, or `nok-color-background-error` tint |
| Paid, done | `nok-color-text-success` / `nok-color-background-success` |
| Needs attention, test mode | `nok-color-text-warning` / `nok-color-background-warning` |
| Notices | `nok-color-text-info` / `nok-color-background-info` |
| Charts | `nok-color-chart-1` (primary) and `nok-color-chart-2` (secondary) first, then `nok-color-chart-2…8`; up and down `nok-color-chart-positive` / `-negative` |
| Behind overlays | `rw-scrim`; overlays cover the whole screen, navigation included |
| Loading skeletons | `rw-skeleton` on white, `rw-skeleton-well` inside grey wells |

Rules:

- **No hex values in a stylesheet.** Every colour is a `var(--nok-…)` or `var(--rw-…)`. The only
  exceptions are photo treatments on the website hero (gradients over the photograph).
- **One primary (plum) action per view.** If a screen needs two actions, the second is secondary or tertiary.
- **Never white text on `#FC6DAB`** (2.6:1): use plum text on pink, or a plum fill.
- **Black is not a button colour.** Dark fills (`nok-color-background-inverse`) are not used for
  buttons, menu highlights or logos.

## Type

Inter (Google Fonts, weights 400/500/600), set by `--rw-font` in `web/theme.css` and forced on every
element. Monospace only for draft text and codes.

| Style | Size / line height / weight | Where |
|---|---|---|
| hero | 56px / 1.05 / 500, -0.035em | Website hero headline |
| h1 | 32px / 1.15 / 500, -0.025em (24px on phones) | One page title per screen |
| auth-title | 26px / 1.2 / 500 | Sign-in and sign-up cards |
| h2 | 18px / 1.3 / 500 | Section titles |
| h3 | 15px / 1.4 / 600 | Card and group titles |
| body | 14px / 1.5 / 400 | App, admin, forms |
| body-site | 16px / 1.6 / 400 | Website paragraphs |
| label | 13px / 1.4 / 400, text-secondary | Field labels, column headers, KPI labels |
| kpi | 26px / 1.15 / 500 | The number in a KPI tile |

## Layout

- App and staff screens: a left sidebar (white, hairline on its right), content padded
  `nok-spacing-layout-lg` (24px), sections `nok-spacing-layout-section` (32px) apart.
- KPI tiles sit four across, `nok-spacing-component-md` (12px) apart, two across on phones.
- Sign-in cards: centred, 380–440px wide, on the white page, radius `nok-spacing-radius-lg`.
- Below 820px wide, tables turn into stacked rows with the column name above each value.

## Components

Use the NokGridCore component for every control. Import each from its own path:

```jsx
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
```

| Need | Component | Notes |
|---|---|---|
| Any action | `Button` | `variant` primary (one per view), secondary, tertiary, destructive; `size` sm in tables and toolbars |
| Text, email, money, dates | `Input` | always with `label`; `helperText` for the rule, not a placeholder |
| Pick one of a list | `Select` + `Option` | `onValueChange`; give each `Option` a `label` |
| Yes/no, several of a list | `Checkbox` | `label` is the sentence the person agrees to |
| One of a few | `Radio` | for 2–5 options shown at once |
| On/off setting | `Toggle` | takes effect at once |
| Sections of a screen, filters | `TabGroup` + `Tab` | `appearance="elevated" width="intrinsic"` for a segmented filter |
| Lists of records | `Table` + `TableRow` + `TableCell` | through `DataTable` (app, `web/ui.jsx`) or `StaffTable` (admin, developer, investor, `web/admin/table.jsx`) |
| Headline numbers | `Kpi` | four across at most |
| Notices | `Alert` | `variant` by meaning; `inline` inside forms |
| States and categories | `Badge` | `appearance="tinted" size="small"` |
| Confirmations, forms over a page | `Modal` | covers the whole screen, navigation included |
| Something happened | `Toast` | short, past tense: "Reminder sent" |
| Multi-step forms | `ProgressStepped` | onboarding steps |
| Icons | `Icon` | Lucide names, `size` xs–md, `aria-hidden` when beside a label |

Allowed native elements: file inputs (no NokGridCore file picker), text links styled as links, and
the terms checkbox on onboarding (its label holds two links).

## Loading states

Every screen that waits for data shows a skeleton of itself, never a "Loading…" line (Founder, 30 December 2026).
The pieces are in `web/loading.jsx`, the app's presets in `web/ui.jsx` (`SkTop`, `SkFigs`, `SkTable`, `SkPanel`,
`SkList`, `SkFields`, `SkTabs`, `SkSearch`, `SkKeyVals`, `SkCards`), the staff, developer and investor presets in
`web/admin/shared.jsx` (`Wait`, `AdSkTiles`, `AdSkTable`, `AdSkSection`, `AdSkFields`, `ShellSkeleton`), and the
app's page skeletons in `web/skeletons.jsx`.

- **The real layout, with bones.** A skeleton is the screen's own components (title, figure tiles, panel, table with
  its real column names, tabs) with grey bones where the data goes, so nothing moves when the data arrives. Text that
  is known before the data (page titles, column names, tab labels) is shown as text.
- **Calm.** A slow opacity pulse, no shimmer and no movement; it stops under `prefers-reduced-motion`.
- **Accessible.** The region is `aria-busy` and says "Loading your dashboard…" once to screen readers; bones are hidden from them.
- **Slow and failed loads.** After ten seconds a note at the foot of the screen says "Still loading… check your
  connection." A failed load shows the screen's error with **Try again**.
- **Buttons that wait on the server** keep their width: `Pending` swaps "Save changes" for "Saving…" in the same space,
  and the button is disabled until the answer comes back.
- **Start-up.** The app, the admin, the developer workspace and the investor area show the signed-in shell (navigation
  and the page being opened) for whoever signed in last on that device, otherwise the sign-in card.

## The logo

The logo is the two-line "Rent watch" wordmark (plum `#960061` over pink `#ff25b2`): `web/brand/rentwatch-logo.png`,
used through `Logo` in `web/brand/logo.jsx` (bundled as a data URL, so it works on every host). It carries the name, so
no "RentWatch" text sits beside it. Areas add their own label after it: "Admin", "for Developers", "for Investors".
Heights: 36px in the website header, 30px in app, staff and sign-in headers. The browser-tab icon is
`web/brand/favicon.png`; emails load the same logo from `https://rentwatch.org.uk/images/email/`.

## Accessibility

- Text meets 4.5:1 on its background; `nok-color-text-tertiary` is for hints only.
- Every control has a visible label. Icon-only buttons have an `aria-label`.
- Focus is always visible (`nok-color-border-focus`).
- Status never relies on colour alone: say "£550 owed", not just red.

## Not synced into this guide

- NokGridCore has no file-upload component, so file inputs stay native.
- The website's marketing illustrations (the ledger mock, the pricing table) are hand-built tables,
  styled with tokens.
- Font files are not included: Inter loads from Google Fonts.
- Live previews use NokGridCore 0.4.0 with React 19 bundled into `components/bundle.js`.

## Where things live

- Theme (every RentWatch token value): `web/theme.css`, loaded after `@nokgridcore/ui/styles.css` on every surface.
- App tables: `DataTable` in `web/ui.jsx`. Staff, developer and investor tables: `StaffTable` in `web/admin/table.jsx`.
- The browsable guide with live component previews: the "RentWatch design system" page in Claude (Design System artifact).
