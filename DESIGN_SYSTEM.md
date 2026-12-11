# Design System — Multilingual OCR Enterprise Workspace

**Phase 2 deliverable** — unified enterprise design system (light + dark).

---

## 1. Visual direction

| Attribute | Value |
|---|---|
| Navigation sidebar | Deep navy (`#0b1e3a`) |
| Content surfaces | White / soft grey (`#f6f8fb`, `#eef2f8`) |
| Primary accent | Professional blue (`#2563eb`) |
| Typography | Inter / system sans-serif; monospace for code |
| Icons | Lucide-style inline SVG (via CSS `::before` or `<span>` placeholders) |
| Borders | Subtle (`#dbe2ef`) with stronger variant (`#b9c6dc`) |
| Shadows | 3 tiers: `sm`, `md`, `lg` |
| Information density | High — compact tables, tight spacing, no oversized cards |

Accessibility: WCAG AA contrast, `prefers-reduced-motion`, keyboard navigation,
ARIA labels on interactive components.

---

## 2. CSS custom properties (from `public/ui/css/design-system.css`)

| Token | Light | Dark |
|---|---|---|
| `--bg` | `#f6f8fb` | `#0a1424` |
| `--surface` | `#ffffff` | `#101e33` |
| `--sidebar-bg` | `#0b1e3a` | `#060f1e` |
| `--text` | `#0f1f38` | `#e6edf7` |
| `--accent` | `#2563eb` | `#3b82f6` |
| `--border` | `#dbe2ef` | `#22375a` |
| `--ok` | `#15803d` | `#34d399` |
| `--warn` | `#b45309` | `#fbbf24` |
| `--fail` | `#b91c1c` | `#f87171` |

Radii: `--radius-sm` (6px), `--radius-md` (10px), `--radius-lg` (14px).
Spacing: `--space-1..6` (4..24px).

---

## 3. Component library (CSS + `public/ui/js/components.js`)

### 3.1 Buttons
- Variants: `.btn` (default), `.btn.primary`, `.btn.danger`, `.btn.ghost`
- Sizes: `.btn.sm`, `.btn.lg`, `.btn.icon`
- States: `:hover`, `:focus-visible`, `:disabled`

### 3.2 Inputs
- `.input` (text, search, password), `.select`, `.textarea`
- Labels: `.label` (block, 12px, `--text-2`)
- Checkbox: `.checkbox` (inline flex with native `accent-color`)

### 3.3 Cards / Tables
- `.card` → `.card-header` + `.card-body`
- `.table` (th uppercase + letter-spacing; hover highlight)

### 3.4 Status / Badges
- `.badge` variants: `.ok`, `.warn`, `.fail`, `.info`, `.neutral`
- `.status-dot` (8px circle) same variants

### 3.4 Overlays
- `.overlay` + `.modal` (centered, max 560px, scrollable body)
- `.drawer` (right side, 420px, full height)
- `.tooltip` (absolute, pointer-events: none)

### 3.5 Toast
- `.toasts` fixed bottom-right, `.toast` with left border color by type
- Auto-dismiss (default 4s)

### 3.6 Feedback
- `.skeleton` (shimmer animation)
- `.alert` (error/warn/info) + `.alert.unavailable` (dashed border for missing backend)
- `.progress` / `.progress-bar` (determinate + indeterminate)

### 3.7 Navigation
- `.tabs` (bottom border active state)
- `.pagination` (page-btn active/disabled)
- `.dropdown` (relative + absolute menu)

### 3.8 Grid / Flex helpers
- `.grid` + `.cols-2..4` (responsive to 1fr)
- `.flex`, `.gap-2/3`, `.between`, `.center`

### 3.9 JS helpers (`DS` global)
```js
DS.toast({ type: "info|success|error|warn", message, duration? });
DS.modal({ title, body, footer, onClose });
DS.drawer({ title, body, onClose });
DS.tabs({ tabs: [{id,label}], active, onChange });
DS.pagination({ total, page, pageSize, onChange });
```

---

## 4. Theme switching

- Toggle via `document.documentElement.setAttribute("data-theme", "light|dark")`
- Persists in `localStorage` (implemented in app.js if desired)

---

## 5. Responsive breakpoints

- `< 900px`: sidebar becomes off-canvas drawer (`.nav-open` class)
- `< 560px`: content padding reduced, search hidden, grids collapse to 1 column

---

## 6. No external dependencies

- Pure CSS + vanilla JS (ES modules via `<script type="module">` not required; loaded as global scripts)
- No build step, no npm deps added for UI
