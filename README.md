# Patil Lawns — Mangal Karyalay Booking & Payment Manager

Responsive web application for **Patil Lawns** designed for desktop, Android, and Apple iPhone browsers.

## Included Features
- **Instant Date Availability Checker:** Pick any date while talking to a customer to see if it is **Available**, **Partially Booked** (Morning/Evening slot free), or **Booked**.
- **Interactive Monthly Calendar:** Color-coded dates (`Available`, `Partial Slot`, `Booked`, and `Within 2 Days` highlight).
- **Celebration & Payment Register:** Records Event Date, Time Slot (`Full Day`, `Morning`, `Evening`), Celebration Type (`Wedding`, `Haldi`, `Engagement`, `Reception`, `Birthday / Naming`, `Other`), Venue Area, Customer Name & Phone, Guest Count, Total Package (₹), Advance Paid (₹), and auto-calculated Balance Due (₹).
- **1–2 Day Upcoming Event Reminders:** Prominent top reminder banner + optional Browser Notification alerts for events occurring within the configured 1–3 day window.
- **Record Protection & Cancel / Delete Support:** Saved bookings are locked by default against accidental edits. Unlock **Admin Mode** (default PIN: `2026`, changeable once unlocked) to edit existing records. Cancelled bookings can be removed anytime via **Cancel / Delete** (with confirmation) to free up the date immediately, and staff can log additional installment payments via **+ Add Payment**.
- **Customer Receipt & WhatsApp Summary:** Print-friendly booking receipt and one-tap WhatsApp confirmation message with balance details.
- **JSON Backup & Restore:** Export and import booking records as `.json` backup files.

## Multi-Device Live Cloud Sync (5+ Phones)
- **Shared Supabase Backend:** Connect a free Supabase project once so 5+ phones (Android, iPhone, Desktop) see the exact same bookings, payments, and cancellations in real time.
- **Double-Booking Prevention:** Before saving a new booking, the app checks the latest cloud register so two phones cannot book the same date/slot at the same time.
- **Offline Cache & Queue:** Bookings remain cached in `localStorage` if a phone temporarily loses signal; pending edits sync automatically when the connection returns.
- **Setup Steps:**
  1. Create a free project at [supabase.com](https://supabase.com), open **SQL Editor**, and run [`supabase-schema.sql`](supabase-schema.sql).
  2. Either paste your **Project URL** and **Anon Key** into [`sync-config.js`](sync-config.js) before hosting (so every phone syncs automatically), **or** tap **☁️ Local Only / Cloud Sync** inside the app on Phone 1 and send the **1-Tap Sync Link** via WhatsApp to the other 4+ phones.
  3. Re-deploy the `patil-lawns-deploy` folder (e.g., Netlify Drop / Vercel / GitHub Pages) so all phones run the updated version.
