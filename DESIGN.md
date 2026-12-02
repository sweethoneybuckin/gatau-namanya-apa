# MacWannaBe Design Direction

**Design Read:** Reading this as: Windows desktop overlay application (Dynamic Island, macOS-style Dock, Settings, and Cursor Locator) for everyday productivity users, in a pitch-black hardware pill and tactile glass dock visual language explicitly requested by the owner, dial ENERGY 2 / RHYTHM 2 / MOTION 3.

## Identity & Dials
- **Dial:** `ENERGY 2 / RHYTHM 2 / MOTION 3`
  - `ENERGY 2`: Confident, crisp hardware-grade presence when summoned, completely calm and hidden when not needed.
  - `RHYTHM 2`: Consistent spatial grid inside the Dynamic Island top bar and Dock, with distinct content-driven layouts across the 7 panels (split media+lyrics, asymmetric tiles+vertical sliders, dropzone shelf, dual-section task list, sidebar+editor notes, tri-tab time suite, real-time telemetry charts).
  - `MOTION 3`: Signature Apple spring choreography (hide -> drop-down pill -> HUD -> expanded dashboard, parabolic hover magnification on Dock, smooth Smart Auto-Hide slide, and enlarged cursor locator), respecting `prefers-reduced-motion: reduce`.
- **Identity Motif:** Pitch Black (`#000000`) Dynamic Island capsule with tabular numerals and semantic color accents (Apple Green `#30D158` for Pomodoro, Apple Orange `#FF9F0A` for Timer, System Blue `#0A84FF` for active selection/focus).

## Palette (R-01, R-25, R-29)
- **Surfaces:**
  - Dynamic Island Shell: `#000000` (pitch black, explicitly requested by owner)
  - Panel Card Surface: `#141418` with hairline border `rgba(255, 255, 255, 0.10)`
  - Elevated Control Tile: `#1F1F26` (rest), `#2B2B35` (hover)
  - Dock Themes:
    1. `Frosted Glass`: `rgba(32, 34, 42, 0.62)` + `backdrop-filter: blur(22px) saturate(160%)`, crisp 1px rim `rgba(255, 255, 255, 0.22)`
    2. `Liquid Glass`: `rgba(255, 255, 255, 0.14)` + `backdrop-filter: blur(28px) saturate(210%)`, specular highlight edge and subtle inner sheen
    3. `Pitch Black`: `#000000` with subtle `rgba(255, 255, 255, 0.14)` border matching Dynamic Island
- **Text (verified >= 4.5:1 WCAG AA via contrast-check.py):**
  - Primary Text: `#FFFFFF` (21:1 on `#000000`, 18.4:1 on `#141418`)
  - Secondary Text: `#A8A8B3` (8.8:1 on `#000000`, 7.7:1 on `#141418`)
  - Muted Metadata: `#8E8E9B` (6.4:1 on `#000000`, 5.6:1 on `#141418`)
- **Semantic Accents (used purposefully, never decorative):**
  - Pomodoro Active: `#30D158` (Apple Green, 10.6:1 on `#000000`)
  - Timer Active: `#FF9F0A` (Apple Orange, 10.2:1 on `#000000`)
  - Active Control / Focus Ring: `#0A84FF` (Apple Blue, 5.7:1 on `#000000`; `#5AC8FA` for text on dark surfaces at 11.4:1)
  - Destructive / Mute Alert: `#FF453A` (Apple Red, 6.2:1 on `#000000`)

## Typography (R-06)
- **Font Family:** `-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif` (chosen for native desktop crispness and Apple-aligned proportion without external render-blocking webfont scripts).
- **Numeric Discipline:** `font-variant-numeric: tabular-nums` on every clock, countdown, stopwatch, slider percentage, and system readout so digits never jitter.

## Icons & Visual Craft (R-04, R-10, R-11, R-12, R-13)
- **Icons:** Purpose-built custom SF-Symbol-inspired SVG icons (`src/components/Icons.tsx`) with balanced filled/semibold silhouettes instead of generic thin-stroke library defaults.
- **Glassmorphism Dose Cap (R-10):** Applied strictly to the Dock surface (when `Frosted Glass` or `Liquid Glass` is selected) and transient HUD pill overlay; Dynamic Island stays solid pitch black `#000000`.
- **Border Radius Hierarchy (R-11):** Pill capsule (`9999px`) reserved for the collapsed Dynamic Island; expanded panel uses `28px`, Dock container `22px`, internal cards `16px`, buttons/inputs `10px`.
- **Shadow & Glow (R-12, R-13):** Subtle elevation shadow strictly on the floating Dynamic Island, Dock, and Settings window to separate them from the desktop wallpaper; zero decorative neon glow.
- **No Em Dashes (R-02):** All UI copy uses colons, commas, periods, or parentheses.
