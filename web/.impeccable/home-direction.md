# Home redesign brief

Mode: Operate. User has already supplied purpose, constraints and approval to implement autonomously; no additional product interview or login is needed to make the local change. Code-led build; no image-generation credentials available.

## Direction contract
THESIS: Spending is something to recognise at a glance: a clear monthly amount followed quickly by pictured purchases. Replace the equal-weight large-card stack.
OWN-WORLD: Convenience-store price clarity translated into a mobile ledger: neutral light ground, white content, strong dark tabular figures, blue active controls, apricot food, teal travel, plum shopping and rose leisure category accents. Photos are actual record attachments, never decorative fake purchases.
STORY: Read the month, tap a day in the short expense history, recognise a purchase by its photo and amount, tap to inspect; the persistent add action opens the gallery. Empty books show a short direct create action; no demo invitation.
FIRST VIEWPORT: Compact book row; monthly spend at 48px, income and balance at 20px; a 128px daily-spend strip with seven selectable columns; recent purchases at 80px per row, 64px photo and 22px amount. Four-tab bottom navigation; an opaque action toolbar above it. Account/credit summary follows recent purchases.
FORM: Grounded directions considered: 1 delivery-order lists, 2 transit timetables, 3 fitness journals, 4 everyday shop price labels and purchase lists, 5 pocket photo albums, 6 calendar pages, 7 magazine contents. Assigned fourth direction, seed:51cc8141d9501694. Preserve standard app navigation; borrow type, density, palette and one day-selection interaction only.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

Catalog calibration: Metro typography declined for task clarity; retain decisive type scale. Boarding-pass ranking competitive on density but less connected to purchases; retain stable alignment. Acetate manual declined; retain distinct semantic colour roles. Orienteering declined; retain consistent category identity. Streaming shelves competitive for photography but weaker for amount scanning; retain real pictures as leading record material without horizontal purchase rails. Datamatics declined; retain numerical precision, reject strobing. No catalog composition replaces familiar app controls.

Files: edit HomeScreen.tsx, styles.css, main.tsx, Records.tsx, RecordsScreen.tsx, SettingsScreen.tsx, RecognitionScreen.tsx, BookSwitcher.tsx if necessary; create daily-spending helper, home chart, tokens and scoped styles. Delete no route or API handler. User explicitly requests removing demo entry points and rewriting mechanical copy. Existing demos may remain internal test fixtures.
