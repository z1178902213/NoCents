---
version: 1
slug: "src-screens-homescreen-tsx"
primary_target: "src/screens/HomeScreen.tsx"
related_targets: ["src/screens/RecordsScreen.tsx","src/screens/RecognitionScreen.tsx","src/screens/SettingsScreen.tsx"]
---

# Home redesign brief

Mode: Operate. User has already supplied purpose, constraints and approval to implement autonomously; no additional product interview or login is needed to make the local change. Code-led build; no image-generation credentials available.

## Direction contract
THESIS: Spending is something to recognise at a glance: a clear monthly amount followed quickly by pictured purchases. Replace the equal-weight large-card stack.
OWN-WORLD: Convenience-store price clarity translated into a mobile ledger: neutral light ground, white content, strong dark tabular figures, blue active controls, apricot food, teal travel, plum shopping and rose leisure category accents. Photos are actual record attachments, never decorative fake purchases.
STORY: Read the month, recognise a purchase by its photo and amount, tap to inspect; scroll after the ledger to inspect the seven-day trend. The central bottom action opens the gallery on each main tab. Empty books show a short direct create action; no demo invitation.
FIRST VIEWPORT: The original Android acceptance viewport was 412×708; the user's later emulator resize is 1440×2560 physical and 549×952 CSS. Preserve that user configuration and additionally check smaller phone widths in browser. Compact book toolbar; 52px monthly spend with 21px income/balance; dated ledger groups at >=96px per row with 76px photos, 26px amounts, 21px titles, 19px metadata. One bottom navigation contains four destinations and the central gallery action. The seven-day chart and accounts follow the ledger. No second bottom toolbar.
FORM: Grounded directions considered: 1 delivery-order lists, 2 transit timetables, 3 fitness journals, 4 everyday shop price labels and purchase lists, 5 pocket photo albums, 6 calendar pages, 7 magazine contents. Assigned fourth direction, seed:51cc8141d9501694. Preserve standard app navigation; borrow type, density, palette and one day-selection interaction only.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

Catalog calibration: Metro typography declined for task clarity; retain decisive type scale. Boarding-pass ranking competitive on density but less connected to purchases; retain stable alignment. Acetate manual declined; retain distinct semantic colour roles. Orienteering declined; retain consistent category identity. Streaming shelves competitive for photography but weaker for amount scanning; retain real pictures as leading record material without horizontal purchase rails. Datamatics declined; retain numerical precision, reject strobing. No catalog composition replaces familiar app controls.

Files: edit HomeScreen.tsx, styles.css, main.tsx, Records.tsx, RecordsScreen.tsx, SettingsScreen.tsx, RecognitionScreen.tsx, BookSwitcher.tsx if necessary; create daily-spending helper, home chart, tokens and scoped styles. Delete no route or API handler. User explicitly requests removing demo entry points and rewriting mechanical copy. Existing demos may remain internal test fixtures.
