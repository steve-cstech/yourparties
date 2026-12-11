# Handoff: an Apple-design review of the Expo host app (`mobile/`)

**For:** whoever picks up the app review next, whether a Claude session or an engineer.
**Status:** not started. The web half of this work shipped on `feat/interaction-feel` (2026-11-08).
**Deliverable:** a findings list ranked by impact on hosts, then a plan in the same shape as the web one.

## Why

The web app was reviewed against Apple's fluid-interface guidance (WWDC *Designing Fluid Interfaces* and related talks). The fixes were:
- instant press states
- hover only where hover exists
- an order that doesn't move under the finger
- optimistic switches
- per-control busy states instead of a page-wide lock
- feedback in a toast
- undo for quick removals
- a spring-driven, draggable bottom sheet
- contrast and transparency fallbacks

The native host app has the same screens and copy (see CLAUDE.md's `mobile/` section). A survey shows it has none of this yet. Because it's native, it can do some of it better than the web can: haptics, native sheets, and the platform's own reduce-motion setting.

## Read first

- CLAUDE.md, the `mobile/` section: architecture, the link and session rules, "Menus and notifications".
- The web plan and its rulings: `/Users/stevehartley/.claude/plans/create-the-plan-to-typed-phoenix.md`, and the `feat/interaction-feel` commits.
- The web implementations to copy:
  - `src/components/use-undoable.ts` + `src/lib/undo-queue.ts` (delayed-commit undo)
  - `src/lib/motion.ts` (spring, projection, rubber band, release velocity)
  - `src/components/Toast.tsx`
  - the busy-key pattern in `HostAdmin.tsx`

## Constraints

- **The API is additive only.** Old app builds stay in the wild. Undo must be client-side delayed commit, as on the web; there are no server restore ops.
- **The app may only bundle `limits.ts`, `item-icons.ts` and `templates.ts` from `src/lib`**, plus type-only imports of `app-api-types.ts`. `test/unit/app-shared-modules.test.ts` enforces this. To share `motion.ts` or `undo-queue.ts`, they would have to join that list and stay free of runtime imports; they already are. Otherwise copy them.
- **Nothing secret goes in `EXPO_PUBLIC_*`.**
- **`mobile.yml` is not a required check.** Run `npm run typecheck` and `npx jest` in `mobile/` yourself.
- **Declare animation and gesture libraries before importing them.** `react-native-reanimated` (4.7.1) and `react-native-gesture-handler` (3.4.0) arrive today only as dependencies of expo-router; declare them with `npx expo install` first. `expo-haptics` isn't installed.

## What the app does today (surveyed 2026-11-07, refreshed 2026-11-08)

Paths are under `mobile/`.

- **Press feedback:** about 21 bare `Pressable`s, none with a `pressed` style or `android_ripple`. Examples:
  - `src/ui.tsx` `Button`, `Chip` (also the dashboard tabs), `TextLink`
  - `app/index.tsx` party rows
  - `src/dashboard/Guests.tsx` the "···" menu
  - `src/dashboard/BringList.tsx` icon buttons
  - `app/signin.tsx` provider buttons
  
  The only visual state is `opacity: 0.6` when disabled.
- **No motion code:** no Animated, Reanimated or LayoutAnimation, no reduce-motion handling, no haptics. Dashboard tabs switch by conditional render (`app/party/[slug]/index.tsx`).
- **Every write waits for the server, then reloads.** `run` in `src/host-view.tsx` awaits the op, then `reload()`. `useGuard` locks a card while it runs. The privacy toggles (`src/dashboard/Settings.tsx`) are bound to server data, so an RN `Switch` likely snaps back until the reload lands. `__tests__/settings.test.tsx` asserts the toggles are disabled in flight; optimistic toggles will change that test.
- **Deletes with no confirmation or undo:** item remove (`BringList.tsx`), claim remove and song remove (`Guests.tsx`), announcement delete (`Overview.tsx`).
- **Photo removal is a hidden gesture.** It is `onLongPress` with no cue (`Guests.tsx`).
- **Menus.** The guest menu is an `OptionsSheet` (`src/ui.tsx`): an RN `Modal` with `animationType="slide"`, which runs the chosen option after `onDismiss` (a 600ms fallback on iOS). CLAUDE.md requires choice lists over three buttons to use it; yes/no confirmations stay `Alert`s. The Santa draw confirm isn't marked destructive.
- **Sheets.** `OptionsSheet` and `IconPickerSheet` (`src/icons.tsx`) both slide the whole `Modal`, so the backdrop slides up with the sheet instead of fading. Neither has a grabber, drag or detents.
- **Notifications:** `expo-notifications` (`src/push.ts`). Permission is asked from the Account switch.
- **No pull-to-refresh.** The dashboard reloads only on focus.
- **Light only:** `app.json` sets `"userInterfaceStyle": "light"`, and there is no `useColorScheme`.
- **Type:** system font, fixed sizes from `src/theme.ts`, no `maxFontSizeMultiplier`. These fixed widths crowd at the largest Dynamic Type sizes:
  - quantity field 72 (`BringList.tsx`)
  - responses label 64 (`Overview.tsx`)
  - four `flex: 1` tab chips
  - four stat tiles
- **Hard-coded styles bypass `src/theme.ts`** in `app/signin.tsx`, `app/auth/app-verify.tsx` and `src/config-provider.tsx`.
- **Tests:** 27 jest-expo files using `@testing-library/react-native`. Nothing tests motion, accessibility scaling or colour scheme.

## Questions the review must answer

1. **Press feedback.** One primitive in `src/ui.tsx` (a pressed opacity or scale, `android_ripple` on Android) that every tappable uses. Audit `hitSlop`.
2. **Optimistic writes and per-control busy.** Which writes should show the result immediately (toggles first), and what replaces `useGuard`'s card lock so one slow write doesn't freeze unrelated controls?
3. **Undo parity.** Delayed-commit undo for the four unconfirmed deletes (copy `undo-queue.ts`). Where does the Undo live: a snackbar above the safe area? Photo removal needs a visible affordance or menu item, not only a long-press.
4. **Sheets.** Native `formSheet` presentation through expo-router and react-native-screens (detents and drag-to-dismiss for free) versus a Reanimated sheet. Either way, the backdrop fades rather than slides. Keep `OptionsSheet`'s run-after-dismiss rule for iOS Alerts.
5. **Haptics policy** (`expo-haptics`), used sparingly:
   - selection on toggles and tab changes
   - success on save
   - warning before destructive actions
   - possibly on a notification opening a party
6. **Accessibility settings.** Reduce Motion (`AccessibilityInfo.isReduceMotionEnabled` / Reanimated `useReducedMotion`), Dynamic Type at the largest sizes, and Increase Contrast and Bold Text.
7. **Native patterns.** `ActionSheetIOS` versus `OptionsSheet` on iOS, a segmented control for the dashboard tabs, `RefreshControl` for pull-to-refresh.
8. **Dark mode.** Decide this together with the web's dark-mode follow-up, which is not started.

## Out of scope

- Server and API changes (additive only, and none should be needed).
- The web app: done.
- Store listing work (Milestone 5).
