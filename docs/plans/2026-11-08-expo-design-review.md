# The Expo host app: Apple-design review and plan

**Brief:** `docs/plans/2026-11-08-expo-design-review-handoff.md`. **Reviewed:** `mobile/` at `origin/main` (`60f09d8`), 2026-11-08.
**Status:** approved by Steve 2026-11-08, with all four recommended choices: our own sheet, iOS menus on `ActionSheetIOS`, haptics now (no-op until a build carries the module), and the whole plan in one PR.

## Findings, ranked by impact on hosts

1. **A second tap is silently dropped.** `useGuard` (`src/host-view.tsx`) holds one in-flight flag for a whole panel, but disables only the card that is busy. While a cover photo uploads, "Save details", "Save chip-in" and both switches look live and do nothing. In Guests and Bring-list, `useBusy` locks every row while any one write runs. This is worse than the web's old shared `pending`, which at least looked disabled.
2. **Five removals are instant, final and unconfirmed:** Remove RSVP (guest menu), a claim, a song (`Guests.tsx`), a bring-list item (`BringList.tsx`), and an update (`Overview.tsx`). A mis-tap deletes guest data. On the web these are delayed-commit with Undo.
3. **Results land off-screen.** Errors and notices render at the top of each panel (`ErrorText`, `notice` in `app/party/[slug]/index.tsx`). A host who removes a claim halfway down the guest list sees nothing happen, or the row simply vanishes after the reload.
4. **Nothing reacts to a touch.** None of the 21 `Pressable`s has a pressed state or `android_ripple`. The only state is 0.6 opacity when disabled. Several targets are under 44pt: the bring-list icon buttons (a bare 24pt icon, no `hitSlop`) and the small `TextLink`s (14pt text, `hitSlop` 8).
5. **Switches and icon picks wait for the server.** The privacy switches are bound to server data, so they snap back and then flip again after the save-and-reload. An icon pick closes the sheet and the row changes about a second later.
6. **The keyboard covers fields.** The dashboard's `ScrollView` (`Screen` in `src/ui.tsx`) doesn't adjust for the keyboard. On iOS the lower Settings fields (Vibe, payment link, cost, Santa budget) and the update composer can sit under it. Only `signin.tsx` uses `KeyboardAvoidingView`.
7. **The tabs scroll away.** The four tab chips are the first row of the scrolling content. On a long guest list the host scrolls back up to switch tabs, and the new tab opens at the old scroll offset.
8. **Sheets slide as one piece and can't be dragged.** `OptionsSheet` and `IconPickerSheet` use `Modal animationType="slide"`, so the dimmed backdrop slides up with the sheet. Neither has a grabber or drag-to-dismiss, and the 600ms timer before an iOS Alert is a workaround for that Modal.
9. **No way to refresh.** New replies appear only when the dashboard regains focus. There is no pull-to-refresh on the dashboard or on My parties.
10. **Photo removal is hidden.** It is long-press only, with no visible cue except a VoiceOver hint.
11. **Large text crowds the layout.** At the largest Dynamic Type sizes, the 72pt quantity field, the 64pt "Going/Maybe" label column, four equal tab chips and four stat tiles in one row all clip or wrap badly. No text has a size cap, which is right, but the layouts don't adapt.
12. **No motion, haptics or reduce-motion handling.** Tab changes, saves and removals give no physical feedback. Once motion is added it must respect Reduce Motion.
13. **Smaller items:**
    - The Santa draw confirm isn't styled destructive, though it can't be undone.
    - Hard-coded colours bypass `theme.ts` in `signin.tsx`, `auth/app-verify.tsx` and `config-provider.tsx`.
    - Dark mode is off (`userInterfaceStyle: "light"`), deliberately.

## Decisions

- **Share, don't copy, the pure modules.** `undo-queue.ts` and `motion.ts` join `limits.ts`/`item-icons.ts`/`templates.ts` on the app's shared list. Both already have no runtime imports. `app-shared-modules.test.ts` gains them, and `mobile.yml`'s path filter gains them too.
- **One sheet component, Reanimated + Gesture Handler** (both are already in the app's native build as expo-router dependencies; we only declare them). It gets a fading backdrop, a spring from the live position, a grabber you can drag or flick, rubber-banding, and a fade-only version under Reduce Motion. It uses the same maths as the web (`motion.ts`). The alternative is native `formSheet` routes, which give detents for free. They were rejected because a sheet's options are callbacks, and routes can't carry them without a side channel.
- **iOS menus use the native action sheet** (`ActionSheetIOS`) for the guest, photo and report menus. iOS styles destructive items and Cancel natively, and its callback runs after the sheet has gone, so the 600ms timer goes. Android keeps `OptionsSheet`, now on the new sheet. The CLAUDE.md rule (any list over three choices is never an `Alert`) still holds.
- **Haptics via `expo-haptics`, sparingly:**
  - selection: a tab or filter change, an icon pick, a switch
  - success: a save or post
  - warning: when a destructive confirmation opens
  - light: Undo
  
  This is a new native module, so it **needs a new dev/store build** (the fingerprint changes). Until a build carries it, the code must no-op.
- **Dark mode stays off** and will be decided with the web's dark-mode plan. This work only moves the stray hard-coded colours into `theme.ts`, so turning it on later is a token change.
- **No server or API changes.** Undo is client-side delayed commit, as on the web.

## Work, in commit order (each keeps `npm run typecheck` and `npx jest` green in `mobile/`)

1. **Shared modules.** Add `undo-queue.ts` and `motion.ts` to the shared list, the unit test and `mobile.yml`'s paths. Run `npx expo install react-native-reanimated react-native-gesture-handler` (and `expo-haptics` if approved), plus the jest setup each needs.
2. **Press feedback.** A `Tappable` primitive in `ui.tsx`:
   - press-in is instant (opacity, or tint for rows); release eases back
   - buttons scale to 0.97, except under Reduce Motion
   - `android_ripple` on Android
   - every `Pressable` moves to it, and `Button`, `Chip` and `TextLink` use it
   - audit hit targets: the icon buttons get 44pt boxes, and `TextLink` gets a 44pt minimum height through `hitSlop`
3. **Per-control busy.** `useGuard` becomes a keyed set: a repeat tap on the *same* key is ignored, and other keys run. Settings' cards and the guest rows/items each get their own key. Deleting the party is the one global lock.
4. **Toast.** `src/toast.tsx`, mounted once by the dashboard above the safe area:
   - two slots, as on the web: status (hides after 4s, or carries Undo) and error (stays until dismissed)
   - announced with `AccessibilityInfo.announceForAccessibility`
   - panel-top `ErrorText`/`notice` go, except for form-field errors that sit next to their field
5. **Optimistic writes.** Both privacy switches and the per-item icon pick show the new value at once and revert, with an error toast, if the write fails. `settings.test.tsx`'s "disabled in flight" test becomes "flips at once, reverts on failure".
6. **Delayed-commit undo** for the five removals, through a `useUndoableRemovals` hook over the shared `undo-queue.ts`:
   - Rows hide at once, and the delete is sent when the Undo toast goes.
   - The flush triggers: the app going to the background (`AppState`), the dashboard unmounting, and before Delete party or Open on the web.
   - On failure, only the rows still in place come back.
   - "Remove from party…", photo removal and Delete party keep their confirmations.
7. **The sheet.** `src/sheet.tsx` (Reanimated + Gesture Handler + `motion.ts`). `IconPickerSheet` and Android's `OptionsSheet` move to it. iOS menus move to `ActionSheetIOS`.
8. **Dashboard chrome.**
   - The tabs become a segmented control pinned at the top (`stickyHeaderIndices`), and switching tabs scrolls to the top.
   - Pull-to-refresh (`RefreshControl`) on the dashboard and on My parties.
   - `automaticallyAdjustKeyboardInsets` and interactive keyboard dismissal on `Screen`'s `ScrollView`.
9. **Photos.** A tap opens the photo's menu (long-press still works), with a visible "···" badge on each photo.
10. **Haptics** (if approved), behind a `haptic()` helper that no-ops where the module is missing.
11. **Large text.** `useWindowDimensions().fontScale` drives the large-text layouts:
    - stat tiles go 2×2
    - the Responses label stacks above the names
    - the quantity field gets a `minWidth` rather than a fixed width
    - the segmented control's labels may wrap
12. **Odds and ends.** The draw confirm becomes destructive, and the hard-coded colours move into `theme.ts`.
13. **Docs.** CLAUDE.md's `mobile/` section: the shared-module list, toast, undo (the "app has no undo yet" line goes), the sheet, haptics and the busy keys.

## Verification

- **Automated:** in `mobile/`, `npm run typecheck`, `npx jest` (new tests for each item: keyed busy, toast slots, undo flush on background and unmount, optimistic switch revert, the sheet's reduce-motion path, and `fontScale` layouts), and `npx expo export`, whose bundle is grepped for Supabase keys as `mobile.yml` does. At the root, `npm test`, so the shared-module test passes.
- **No simulator on this machine**, so motion, haptics and Dynamic Type need a look on a real phone. The PR will carry a short checklist:
  - press states and the 44pt targets
  - a flick on the icon sheet, and a slow drag that snaps back
  - Undo, then backgrounding the app within 6s and checking the delete went through
  - the keyboard over the Settings fields
  - pull-to-refresh
  - Reduce Motion
  - the largest Dynamic Type size
