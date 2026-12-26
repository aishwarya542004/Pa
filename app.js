(function () {
  const STORAGE_KEY = "patil_lawns_bookings_v1";
  const PIN_KEY = "patil_lawns_admin_pin_v1";
  const SYNC_CONFIG_KEY = "patil_lawns_sync_config_v1";
  const SYNC_QUEUE_KEY = "patil_lawns_sync_queue_v1";
  const DEFAULT_PIN = "2026";
  const SAMPLE_IDS = new Set(["PL-1001", "PL-1002"]);

  const SCHEMA_SQL = `-- Patil Lawns: Shared Cloud Sync Schema for Supabase
create table if not exists public.patil_bookings (
  id text primary key,
  lawn_id text not null default 'patil-lawns-main',
  date text not null,
  slot text not null,
  event_type text not null,
  venue_area text not null,
  customer_name text not null,
  customer_phone text not null,
  guest_count integer,
  reminder_days integer not null default 2,
  total_amount numeric not null default 0,
  paid_amount numeric not null default 0,
  notes text not null default '',
  locked boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists patil_bookings_lawn_date_idx on public.patil_bookings (lawn_id, date);
alter table public.patil_bookings enable row level security;
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table public.patil_bookings to anon, authenticated;
drop policy if exists "Patil Lawns shared register access" on public.patil_bookings;
create policy "Patil Lawns shared register access" on public.patil_bookings for all to anon, authenticated using (true) with check (true);
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'patil_bookings'
  ) then
    alter publication supabase_realtime add table public.patil_bookings;
  end if;
end $$;`;

  let bookings = loadBookings();
  let isAdminUnlocked = false;
  let currentMonthDate = new Date();
  currentMonthDate.setDate(1);
  let selectedDateISO = toLocalISO(new Date());
  let pinMode = "unlock"; // "unlock" | "change"
  let syncState = "local"; // "local" | "syncing" | "synced" | "error"
  let syncErrorMsg = "";
  let lastSyncedAt = "";
  let realtimeClient = null;
  let realtimeChannel = null;
  let isSyncInFlight = false;

  // Elements
  const reminderBanner = document.getElementById("reminderBanner");
  const reminderList = document.getElementById("reminderList");
  const dismissBannerBtn = document.getElementById("dismissBannerBtn");
  const notifyPermissionBtn = document.getElementById("notifyPermissionBtn");
  const adminToggleBtn = document.getElementById("adminToggleBtn");
  const cloudSyncBtn = document.getElementById("cloudSyncBtn");

  const syncModal = document.getElementById("syncModal");
  const syncStatusBox = document.getElementById("syncStatusBox");
  const syncStatusHeadline = document.getElementById("syncStatusHeadline");
  const syncStatusSub = document.getElementById("syncStatusSub");
  const syncNowBtn = document.getElementById("syncNowBtn");
  const syncConfigForm = document.getElementById("syncConfigForm");
  const syncSupabaseUrlInput = document.getElementById("syncSupabaseUrl");
  const syncSupabaseKeyInput = document.getElementById("syncSupabaseKey");
  const syncLawnIdInput = document.getElementById("syncLawnId");
  const saveSyncConfigBtn = document.getElementById("saveSyncConfigBtn");
  const disconnectSyncBtn = document.getElementById("disconnectSyncBtn");
  const shareSyncBox = document.getElementById("shareSyncBox");
  const copySyncLinkBtn = document.getElementById("copySyncLinkBtn");
  const whatsappSyncLinkBtn = document.getElementById("whatsappSyncLinkBtn");
  const copySqlBtn = document.getElementById("copySqlBtn");

  const quickCheckDate = document.getElementById("quickCheckDate");
  const quickCheckResult = document.getElementById("quickCheckResult");
  const quickBookDateBtn = document.getElementById("quickBookDateBtn");

  const kpiTotal = document.getElementById("kpiTotal");
  const kpiUpcoming = document.getElementById("kpiUpcoming");
  const kpiSoon = document.getElementById("kpiSoon");
  const kpiCollected = document.getElementById("kpiCollected");
  const kpiPending = document.getElementById("kpiPending");

  const calendarMonthLabel = document.getElementById("calendarMonthLabel");
  const calendarGrid = document.getElementById("calendarGrid");
  const prevMonthBtn = document.getElementById("prevMonthBtn");
  const nextMonthBtn = document.getElementById("nextMonthBtn");
  const todayMonthBtn = document.getElementById("todayMonthBtn");

  const searchBookings = document.getElementById("searchBookings");
  const filterEventType = document.getElementById("filterEventType");
  const filterPaymentStatus = document.getElementById("filterPaymentStatus");
  const bookingList = document.getElementById("bookingList");

  const bookingModal = document.getElementById("bookingModal");
  const bookingForm = document.getElementById("bookingForm");
  const bookingModalTitle = document.getElementById("bookingModalTitle");
  const bookingModalEyebrow = document.getElementById("bookingModalEyebrow");
  const bookingIdInput = document.getElementById("bookingId");
  const eventDateInput = document.getElementById("eventDate");
  const eventSlotInput = document.getElementById("eventSlot");
  const eventTypeInput = document.getElementById("eventType");
  const venueAreaInput = document.getElementById("venueArea");
  const customerNameInput = document.getElementById("customerName");
  const customerPhoneInput = document.getElementById("customerPhone");
  const guestCountInput = document.getElementById("guestCount");
  const reminderDaysInput = document.getElementById("reminderDays");
  const totalAmountInput = document.getElementById("totalAmount");
  const paidAmountInput = document.getElementById("paidAmount");
  const balancePreviewInput = document.getElementById("balancePreview");
  const eventNotesInput = document.getElementById("eventNotes");
  const slotConflictWarning = document.getElementById("slotConflictWarning");

  const detailModal = document.getElementById("detailModal");
  const detailModalBody = document.getElementById("detailModalBody");

  const pinModal = document.getElementById("pinModal");
  const pinForm = document.getElementById("pinForm");
  const pinInput = document.getElementById("pinInput");
  const pinModalTitle = document.getElementById("pinModalTitle");
  const pinModalDesc = document.getElementById("pinModalDesc");
  const pinSubmitBtn = document.getElementById("pinSubmitBtn");

  const toast = document.getElementById("toast");

  function toLocalISO(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function addDaysISO(days) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + days);
    return toLocalISO(d);
  }

  function diffDaysFromToday(isoDate) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const [y, m, d] = isoDate.split("-").map(Number);
    const target = new Date(y, m - 1, d);
    return Math.round((target - today) / 86400000);
  }

  function formatINR(amount) {
    return "₹" + Number(amount || 0).toLocaleString("en-IN");
  }

  function formatDisplayDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric"
    });
  }

  function escapeHTML(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(msg) {
    toast.textContent = msg;
    toast.hidden = false;
    window.clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(() => {
      toast.hidden = true;
    }, 2600);
  }

  function getStoredPin() {
    return localStorage.getItem(PIN_KEY) || DEFAULT_PIN;
  }

  function seedSampleBookings() {
    return [
      {
        id: "PL-1001",
        date: addDaysISO(1),
        slot: "Full Day",
        eventType: "Wedding",
        venueArea: "Main Lawn + Hall",
        customerName: "Suresh Kulkarni",
        customerPhone: "9822011223",
        guestCount: 600,
        reminderDays: 2,
        totalAmount: 110000,
        paidAmount: 80000,
        notes: "Sample booking: Mandap setup by 7 AM, evening dinner.",
        locked: true,
        createdAt: new Date().toISOString()
      },
      {
        id: "PL-1002",
        date: addDaysISO(2),
        slot: "Morning",
        eventType: "Haldi",
        venueArea: "Main Lawn",
        customerName: "Sneha Jadhav",
        customerPhone: "9765044556",
        guestCount: 250,
        reminderDays: 2,
        totalAmount: 45000,
        paidAmount: 45000,
        notes: "Sample booking: Yellow floral stage decor confirmed.",
        locked: true,
        createdAt: new Date().toISOString()
      }
    ];
  }

  function loadBookings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const seeded = seedSampleBookings();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
        return seeded;
      }
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveBookings() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bookings));
  }

  function normalizeSyncConfig(raw) {
    if (!raw || typeof raw !== "object") return null;
    const supabaseUrl = String(raw.supabaseUrl || "").trim().replace(/\/+$/, "");
    const supabaseAnonKey = String(raw.supabaseAnonKey || "").trim();
    const lawnId = String(raw.lawnId || "patil-lawns-main").trim() || "patil-lawns-main";
    if (!supabaseUrl || !supabaseAnonKey) return null;
    return { supabaseUrl, supabaseAnonKey, lawnId };
  }

  function getActiveSyncConfig() {
    try {
      const saved = localStorage.getItem(SYNC_CONFIG_KEY);
      if (saved) {
        const parsed = normalizeSyncConfig(JSON.parse(saved));
        if (parsed) return parsed;
      }
    } catch {
      // Ignore malformed stored sync config
    }
    return normalizeSyncConfig(window.PATIL_SYNC_CONFIG);
  }

  function ingestSyncConfigFromHash() {
    const hash = window.location.hash || "";
    if (!hash.startsWith("#sync=")) return false;
    try {
      const encoded = hash.slice(6);
      const json = decodeURIComponent(escape(atob(encoded)));
      const cfg = normalizeSyncConfig(JSON.parse(json));
      if (!cfg) return false;
      localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(cfg));
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      return true;
    } catch {
      return false;
    }
  }

  function buildShareSyncUrl(cfg) {
    const payload = JSON.stringify({
      supabaseUrl: cfg.supabaseUrl,
      supabaseAnonKey: cfg.supabaseAnonKey,
      lawnId: cfg.lawnId
    });
    const encoded = btoa(unescape(encodeURIComponent(payload)));
    return `${window.location.origin}${window.location.pathname}#sync=${encoded}`;
  }

  function loadSyncQueue() {
    try {
      const parsed = JSON.parse(localStorage.getItem(SYNC_QUEUE_KEY) || "{}");
      return {
        upserts: Array.isArray(parsed.upserts) ? parsed.upserts : [],
        deletes: Array.isArray(parsed.deletes) ? parsed.deletes : []
      };
    } catch {
      return { upserts: [], deletes: [] };
    }
  }

  function saveSyncQueue(queue) {
    localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(queue));
  }

  function queueCloudChange(type, id) {
    if (!getActiveSyncConfig()) return;
    const queue = loadSyncQueue();
    if (type === "upsert") {
      queue.deletes = queue.deletes.filter((x) => x !== id);
      if (!queue.upserts.includes(id)) queue.upserts.push(id);
    } else if (type === "delete") {
      queue.upserts = queue.upserts.filter((x) => x !== id);
      if (!queue.deletes.includes(id)) queue.deletes.push(id);
    }
    saveSyncQueue(queue);
  }

  function toCloudRow(record, lawnId) {
    return {
      id: record.id,
      lawn_id: lawnId,
      date: record.date,
      slot: record.slot,
      event_type: record.eventType,
      venue_area: record.venueArea,
      customer_name: record.customerName,
      customer_phone: record.customerPhone,
      guest_count: record.guestCount ? Number(record.guestCount) : null,
      reminder_days: Number(record.reminderDays || 2),
      total_amount: Number(record.totalAmount || 0),
      paid_amount: Number(record.paidAmount || 0),
      notes: record.notes || "",
      locked: record.locked !== false,
      created_at: record.createdAt || new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
  }

  function fromCloudRow(row) {
    return {
      id: row.id,
      date: row.date,
      slot: row.slot,
      eventType: row.event_type,
      venueArea: row.venue_area,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      guestCount: row.guest_count !== null && row.guest_count !== undefined ? Number(row.guest_count) : null,
      reminderDays: Number(row.reminder_days || 2),
      totalAmount: Number(row.total_amount || 0),
      paidAmount: Number(row.paid_amount || 0),
      notes: row.notes || "",
      locked: row.locked !== false,
      createdAt: row.created_at || new Date().toISOString()
    };
  }

  async function cloudRequest(cfg, path, options = {}) {
    const authHeaders = cfg.supabaseAnonKey.startsWith("sb_")
      ? {}
      : { Authorization: `Bearer ${cfg.supabaseAnonKey}` };
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/${path}`, {
      ...options,
      headers: {
        apikey: cfg.supabaseAnonKey,
        ...authHeaders,
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(errText || `HTTP ${res.status}`);
    }
    const text = await res.text();
    return text ? JSON.parse(text) : [];
  }

  async function fetchCloudBookings(cfg) {
    const rows = await cloudRequest(
      cfg,
      `patil_bookings?lawn_id=eq.${encodeURIComponent(cfg.lawnId)}&select=*&order=date.asc,created_at.asc`
    );
    return rows.map(fromCloudRow);
  }

  async function upsertCloudBookings(cfg, records) {
    if (!records.length) return [];
    const payload = records.map((r) => toCloudRow(r, cfg.lawnId));
    return cloudRequest(cfg, "patil_bookings?on_conflict=id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(payload)
    });
  }

  async function deleteCloudBooking(cfg, id) {
    return cloudRequest(
      cfg,
      `patil_bookings?id=eq.${encodeURIComponent(id)}&lawn_id=eq.${encodeURIComponent(cfg.lawnId)}`,
      { method: "DELETE" }
    );
  }

  function updateSyncUI() {
    const cfg = getActiveSyncConfig();
    if (!cfg) syncState = "local";

    if (cloudSyncBtn) {
      cloudSyncBtn.classList.remove("is-synced", "is-syncing", "is-error");
      if (syncState === "synced") {
        cloudSyncBtn.textContent = "🟢 Live Sync";
        cloudSyncBtn.classList.add("is-synced");
      } else if (syncState === "syncing") {
        cloudSyncBtn.textContent = "🟡 Syncing...";
        cloudSyncBtn.classList.add("is-syncing");
      } else if (syncState === "error") {
        cloudSyncBtn.textContent = "🔴 Sync Offline";
        cloudSyncBtn.classList.add("is-error");
      } else {
        cloudSyncBtn.textContent = "☁️ Local Only";
      }
    }

    if (!syncModal) return;
    syncStatusBox.classList.remove("is-synced", "is-error");
    if (!cfg) {
      syncStatusHeadline.textContent = "Local-Only Mode";
      syncStatusSub.textContent = "Bookings are currently saved only on this device. Connect Supabase below so 5+ phones see the same data.";
      syncNowBtn.hidden = true;
      disconnectSyncBtn.hidden = true;
      shareSyncBox.hidden = true;
    } else if (syncState === "error") {
      syncStatusBox.classList.add("is-error");
      syncStatusHeadline.textContent = "Cloud Sync Offline / Connection Issue";
      syncStatusSub.textContent = syncErrorMsg || "Could not reach Supabase. Changes stay cached locally until connection returns.";
      syncNowBtn.hidden = false;
      disconnectSyncBtn.hidden = !localStorage.getItem(SYNC_CONFIG_KEY);
      shareSyncBox.hidden = false;
    } else {
      syncStatusBox.classList.add("is-synced");
      syncStatusHeadline.textContent = syncState === "syncing" ? "Syncing with Cloud..." : `Live Sync Connected (${cfg.lawnId})`;
      syncStatusSub.textContent = lastSyncedAt
        ? `Last synced at ${lastSyncedAt}. All connected phones share this register.`
        : "Connected to shared cloud database.";
      syncNowBtn.hidden = false;
      disconnectSyncBtn.hidden = !localStorage.getItem(SYNC_CONFIG_KEY);
      shareSyncBox.hidden = false;
    }

    if (cfg) {
      const shareUrl = buildShareSyncUrl(cfg);
      const waMsg = encodeURIComponent(`Patil Lawns App — tap this link once on your phone to connect to our live shared booking register:\n${shareUrl}`);
      whatsappSyncLinkBtn.href = `https://wa.me/?text=${waMsg}`;
    }
  }

  async function flushSyncQueue(cfg) {
    const queue = loadSyncQueue();
    if (queue.deletes.length) {
      const remainingDeletes = [];
      for (const id of queue.deletes) {
        try {
          await deleteCloudBooking(cfg, id);
        } catch {
          remainingDeletes.push(id);
        }
      }
      queue.deletes = remainingDeletes;
    }
    if (queue.upserts.length) {
      const toPush = bookings.filter((b) => queue.upserts.includes(b.id));
      if (toPush.length) {
        await upsertCloudBookings(cfg, toPush);
      }
      queue.upserts = [];
    }
    saveSyncQueue(queue);
  }

  async function syncWithCloud({ pushLocalMissing = false, silent = false } = {}) {
    const cfg = getActiveSyncConfig();
    if (!cfg) {
      syncState = "local";
      updateSyncUI();
      return false;
    }
    if (isSyncInFlight) return false;
    isSyncInFlight = true;
    syncState = "syncing";
    updateSyncUI();

    try {
      await flushSyncQueue(cfg);
      let cloudList = await fetchCloudBookings(cfg);

      if (pushLocalMissing) {
        const cloudIds = new Set(cloudList.map((b) => b.id));
        const localExtras = bookings.filter((b) => {
          if (cloudIds.has(b.id)) return false;
          return cloudList.length === 0 || !SAMPLE_IDS.has(b.id);
        });
        if (localExtras.length) {
          await upsertCloudBookings(cfg, localExtras);
          cloudList = await fetchCloudBookings(cfg);
        }
      }

      bookings = cloudList;
      saveBookings();
      syncState = "synced";
      syncErrorMsg = "";
      lastSyncedAt = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      renderAll();
      if (!silent) showToast("Synced with cloud register.");
      return true;
    } catch (err) {
      syncState = "error";
      syncErrorMsg = err?.message || "Sync failed";
      updateSyncUI();
      if (!silent) showToast("Cloud sync failed — changes kept locally.");
      return false;
    } finally {
      isSyncInFlight = false;
    }
  }

  function stopRealtimeSync() {
    if (realtimeChannel && realtimeClient) {
      realtimeClient.removeChannel(realtimeChannel);
    }
    realtimeChannel = null;
    realtimeClient = null;
  }

  function startRealtimeSync() {
    stopRealtimeSync();
    const cfg = getActiveSyncConfig();
    if (!cfg || !window.supabase?.createClient) return;

    try {
      realtimeClient = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: { persistSession: false }
      });
      realtimeChannel = realtimeClient
        .channel(`patil-lawns-${cfg.lawnId}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "patil_bookings", filter: `lawn_id=eq.${cfg.lawnId}` },
          () => {
            syncWithCloud({ silent: true });
          }
        )
        .subscribe();
    } catch {
      // Polling and visibility refresh still keep phones in sync
    }
  }

  function getDateBookings(isoDate, excludeId = "") {
    return bookings.filter((b) => b.date === isoDate && b.id !== excludeId);
  }

  function hasSlotConflict(isoDate, slot, excludeId = "") {
    const existing = getDateBookings(isoDate, excludeId);
    if (!existing.length) return [];
    if (slot === "Full Day") return existing;
    return existing.filter((b) => b.slot === "Full Day" || b.slot === slot);
  }

  function updateAdminUI() {
    adminToggleBtn.textContent = isAdminUnlocked ? "🔓 Admin Mode" : "🔒 Locked";
    adminToggleBtn.classList.toggle("btn-unlocked", isAdminUnlocked);
  }

  function updateBalancePreview() {
    const total = Number(totalAmountInput.value || 0);
    const paid = Number(paidAmountInput.value || 0);
    const bal = Math.max(0, total - paid);
    balancePreviewInput.value = formatINR(bal);
  }

  function checkFormConflict() {
    const iso = eventDateInput.value;
    const slot = eventSlotInput.value;
    const editId = bookingIdInput.value;
    if (!iso) {
      slotConflictWarning.hidden = true;
      return;
    }
    const conflicts = hasSlotConflict(iso, slot, editId);
    if (conflicts.length) {
      const names = conflicts.map((c) => `${c.eventType} (${c.customerName}, ${c.slot})`).join("; ");
      slotConflictWarning.textContent = `⚠ Date/Slot Conflict on ${formatDisplayDate(iso)}: Already booked for ${names}.`;
      slotConflictWarning.hidden = false;
    } else {
      slotConflictWarning.hidden = true;
    }
  }

  function renderReminders() {
    const upcomingSoon = bookings
      .filter((b) => {
        const diff = diffDaysFromToday(b.date);
        const windowDays = Number(b.reminderDays || 2);
        return diff >= 0 && diff <= windowDays;
      })
      .sort((a, b) => a.date.localeCompare(b.date));

    if (!upcomingSoon.length) {
      reminderBanner.hidden = true;
      return;
    }

    reminderBanner.hidden = false;
    reminderList.innerHTML = upcomingSoon
      .map((b) => {
        const diff = diffDaysFromToday(b.date);
        const whenLabel = diff === 0 ? "TODAY" : diff === 1 ? "TOMORROW (1 day left)" : `In ${diff} days`;
        const bal = Math.max(0, Number(b.totalAmount) - Number(b.paidAmount));
        return `
          <div class="reminder-item">
            <div>
              <strong>${whenLabel}: ${escapeHTML(b.eventType)} — ${escapeHTML(b.customerName)}</strong>
              <div>${formatDisplayDate(b.date)} &bull; ${escapeHTML(b.slot)} &bull; ${escapeHTML(b.venueArea)} &bull; Balance: <strong>${formatINR(bal)}</strong></div>
            </div>
            <button class="btn btn-outline btn-xs" type="button" data-view-id="${escapeHTML(b.id)}">View Details</button>
          </div>
        `;
      })
      .join("");
  }

  function renderQuickCheck(isoDate) {
    if (!isoDate) return;
    const matches = getDateBookings(isoDate);
    if (!matches.length) {
      quickCheckResult.className = "avail-result is-free";
      quickCheckResult.textContent = `✅ AVAILABLE — ${formatDisplayDate(isoDate)} is completely free for Wedding, Haldi, or any event.`;
      quickBookDateBtn.hidden = false;
      return;
    }

    const hasFullDay = matches.some((m) => m.slot === "Full Day") || matches.length >= 2;
    const summary = matches
      .map((m) => `${m.eventType} (${m.slot} — ${m.customerName}, Paid ${formatINR(m.paidAmount)} / ${formatINR(m.totalAmount)})`)
      .join(" | ");

    if (hasFullDay) {
      quickCheckResult.className = "avail-result is-booked";
      quickCheckResult.textContent = `❌ BOOKED — ${formatDisplayDate(isoDate)}: ${summary}`;
      quickBookDateBtn.hidden = true;
    } else {
      const takenSlot = matches[0].slot;
      const freeSlot = takenSlot === "Morning" ? "Evening" : "Morning";
      quickCheckResult.className = "avail-result is-partial";
      quickCheckResult.textContent = `⚠ PARTIALLY BOOKED — ${takenSlot} taken (${summary}). ${freeSlot} slot is available!`;
      quickBookDateBtn.hidden = false;
    }
  }

  function renderKPIs() {
    const todayISO = toLocalISO(new Date());
    const upcomingCount = bookings.filter((b) => b.date >= todayISO).length;
    const soonCount = bookings.filter((b) => {
      const diff = diffDaysFromToday(b.date);
      return diff >= 0 && diff <= 2;
    }).length;

    let collected = 0;
    let pending = 0;
    bookings.forEach((b) => {
      const total = Number(b.totalAmount || 0);
      const paid = Number(b.paidAmount || 0);
      collected += paid;
      pending += Math.max(0, total - paid);
    });

    kpiTotal.textContent = String(bookings.length);
    kpiUpcoming.textContent = `${upcomingCount} upcoming`;
    kpiSoon.textContent = String(soonCount);
    kpiCollected.textContent = formatINR(collected);
    kpiPending.textContent = formatINR(pending);
  }

  function renderCalendar() {
    const year = currentMonthDate.getFullYear();
    const month = currentMonthDate.getMonth();
    calendarMonthLabel.textContent = currentMonthDate.toLocaleDateString("en-IN", {
      month: "long",
      year: "numeric"
    });

    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells = [];

    for (let i = 0; i < firstWeekday; i++) {
      cells.push(`<div class="cal-day is-empty" aria-hidden="true"></div>`);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const dayBookings = getDateBookings(iso);
      const diff = diffDaysFromToday(iso);
      const isSoon = dayBookings.length > 0 && diff >= 0 && diff <= 2;
      const isFull = dayBookings.some((b) => b.slot === "Full Day") || dayBookings.length >= 2;

      const classes = ["cal-day"];
      if (iso === selectedDateISO) classes.push("is-selected");
      if (isFull) classes.push("is-booked");
      else if (dayBookings.length === 1) classes.push("is-partial");
      if (isSoon) classes.push("is-soon");

      const tag = dayBookings.length
        ? dayBookings.length > 1
          ? `${dayBookings.length} events`
          : dayBookings[0].eventType
        : "Free";

      cells.push(`
        <button class="${classes.join(" ")}" type="button" data-cal-date="${iso}" aria-label="${formatDisplayDate(iso)}, ${tag}">
          <span class="cal-day-num">${day}</span>
          <span class="cal-day-tag">${escapeHTML(tag)}</span>
        </button>
      `);
    }

    calendarGrid.innerHTML = cells.join("");
  }

  function renderBookingsList() {
    const query = (searchBookings.value || "").trim().toLowerCase();
    const typeFilter = filterEventType.value;
    const payFilter = filterPaymentStatus.value;

    const filtered = bookings
      .filter((b) => {
        if (typeFilter !== "all" && b.eventType !== typeFilter) return false;
        const bal = Math.max(0, Number(b.totalAmount) - Number(b.paidAmount));
        if (payFilter === "Paid" && bal > 0) return false;
        if (payFilter === "Pending" && bal === 0) return false;
        if (query) {
          const hay = `${b.id} ${b.customerName} ${b.customerPhone} ${b.date} ${b.eventType} ${b.notes}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date));

    if (!filtered.length) {
      bookingList.innerHTML = `<p class="muted">No bookings match your current filter. Click <strong>+ New Booking</strong> to add one.</p>`;
      return;
    }

    bookingList.innerHTML = filtered
      .map((b) => {
        const total = Number(b.totalAmount || 0);
        const paid = Number(b.paidAmount || 0);
        const bal = Math.max(0, total - paid);
        const payBadge = bal === 0 ? `<span class="badge badge-green">Paid</span>` : `<span class="badge badge-gold">Due: ${formatINR(bal)}</span>`;
        const lockLabel = b.locked ? "🔒 Locked" : "Unlocked";

        return `
          <article class="booking-item">
            <div class="booking-item-top">
              <div>
                <span class="badge badge-red">${escapeHTML(b.eventType)} &bull; ${escapeHTML(b.slot)}</span>
                <h3>${escapeHTML(b.customerName)} (${escapeHTML(b.customerPhone)})</h3>
              </div>
              ${payBadge}
            </div>
            <p class="booking-meta">
              📅 <strong>${formatDisplayDate(b.date)}</strong> &bull; ${escapeHTML(b.venueArea)}
              ${b.guestCount ? `&bull; ~${escapeHTML(b.guestCount)} guests` : ""}
              &bull; <span>${lockLabel}</span>
            </p>
            <div class="booking-money">
              <span>Total: <strong>${formatINR(total)}</strong></span>
              <span>Paid: <strong>${formatINR(paid)}</strong></span>
              <span>Balance: <strong>${formatINR(bal)}</strong></span>
            </div>
            <div class="booking-actions">
              <button class="btn btn-outline btn-xs" type="button" data-view-id="${escapeHTML(b.id)}">Receipt / Details</button>
              <button class="btn btn-outline btn-xs" type="button" data-pay-id="${escapeHTML(b.id)}" ${bal === 0 ? "disabled" : ""}>+ Add Payment</button>
              ${
                isAdminUnlocked
                  ? `<button class="btn btn-outline btn-xs" type="button" data-edit-id="${escapeHTML(b.id)}">Edit</button>`
                  : ""
              }
              <button class="btn btn-danger btn-xs" type="button" data-delete-id="${escapeHTML(b.id)}">Cancel / Delete</button>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderAll() {
    updateAdminUI();
    updateSyncUI();
    renderReminders();
    renderQuickCheck(quickCheckDate.value);
    renderKPIs();
    renderCalendar();
    renderBookingsList();
  }

  function openBookingModal(prefillDate = "", editBooking = null) {
    bookingForm.reset();
    if (editBooking) {
      bookingModalEyebrow.textContent = `Admin Edit • ${editBooking.id}`;
      bookingModalTitle.textContent = "Update Booking";
      bookingIdInput.value = editBooking.id;
      eventDateInput.value = editBooking.date;
      eventSlotInput.value = editBooking.slot;
      eventTypeInput.value = editBooking.eventType;
      venueAreaInput.value = editBooking.venueArea;
      customerNameInput.value = editBooking.customerName;
      customerPhoneInput.value = editBooking.customerPhone;
      guestCountInput.value = editBooking.guestCount || "";
      reminderDaysInput.value = String(editBooking.reminderDays || 2);
      totalAmountInput.value = editBooking.totalAmount;
      paidAmountInput.value = editBooking.paidAmount;
      eventNotesInput.value = editBooking.notes || "";
    } else {
      bookingModalEyebrow.textContent = "New Reservation";
      bookingModalTitle.textContent = "Add Patil Lawns Booking";
      bookingIdInput.value = "";
      eventDateInput.value = prefillDate || selectedDateISO || toLocalISO(new Date());
      reminderDaysInput.value = "2";
    }
    updateBalancePreview();
    checkFormConflict();
    bookingModal.hidden = false;
  }

  function openDetailModal(booking) {
    const bal = Math.max(0, Number(booking.totalAmount) - Number(booking.paidAmount));
    const waText = encodeURIComponent(
      `Namaste ${booking.customerName},\nPatil Lawns Booking Confirmation (${booking.id}):\nEvent: ${booking.eventType} (${booking.slot})\nDate: ${formatDisplayDate(booking.date)}\nVenue: ${booking.venueArea}\nTotal: ${formatINR(booking.totalAmount)}\nPaid: ${formatINR(booking.paidAmount)}\nBalance Due: ${formatINR(bal)}`
    );
    const cleanPhone = String(booking.customerPhone || "").replace(/\D/g, "");
    const waPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;

    detailModalBody.innerHTML = `
      <table class="receipt-table">
        <tr><th>Booking ID</th><td>${escapeHTML(booking.id)} (${booking.locked ? "🔒 Protected Record" : "Unlocked"})</td></tr>
        <tr><th>Date &amp; Slot</th><td>${formatDisplayDate(booking.date)} &bull; ${escapeHTML(booking.slot)}</td></tr>
        <tr><th>Event &amp; Area</th><td>${escapeHTML(booking.eventType)} &bull; ${escapeHTML(booking.venueArea)}</td></tr>
        <tr><th>Customer</th><td>${escapeHTML(booking.customerName)} (${escapeHTML(booking.customerPhone)})</td></tr>
        <tr><th>Guests</th><td>${booking.guestCount ? escapeHTML(booking.guestCount) : "Not specified"}</td></tr>
        <tr><th>Total Package</th><td>${formatINR(booking.totalAmount)}</td></tr>
        <tr><th>Advance Paid</th><td>${formatINR(booking.paidAmount)}</td></tr>
        <tr><th>Balance Due</th><td><strong>${formatINR(bal)}</strong></td></tr>
        <tr><th>Notes</th><td>${escapeHTML(booking.notes || "—")}</td></tr>
      </table>
      <div class="modal-footer no-print">
        <button class="btn btn-danger btn-sm" type="button" data-delete-id="${escapeHTML(booking.id)}">Cancel / Delete Booking</button>
        <a class="btn btn-outline btn-sm" href="https://wa.me/${waPhone}?text=${waText}" target="_blank" rel="noopener noreferrer">WhatsApp Customer</a>
        <button class="btn btn-primary btn-sm" type="button" id="printReceiptBtn">Print Receipt</button>
      </div>
    `;
    detailModal.hidden = false;
    document.getElementById("printReceiptBtn")?.addEventListener("click", () => window.print());
  }

  function sendBrowserReminderNotifications() {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const due = bookings.filter((b) => {
      const diff = diffDaysFromToday(b.date);
      return diff >= 0 && diff <= Number(b.reminderDays || 2);
    });
    if (!due.length) return;
    const first = due[0];
    const diff = diffDaysFromToday(first.date);
    const when = diff === 0 ? "today" : diff === 1 ? "tomorrow" : `in ${diff} days`;
    new Notification("Patil Lawns Event Reminder", {
      body: `${due.length} upcoming event(s): ${first.eventType} for ${first.customerName} is ${when}.`
    });
  }

  // Event Listeners
  quickCheckDate.value = selectedDateISO;
  quickCheckDate.addEventListener("change", () => {
    selectedDateISO = quickCheckDate.value;
    renderQuickCheck(selectedDateISO);
    renderCalendar();
  });

  quickBookDateBtn.addEventListener("click", () => openBookingModal(quickCheckDate.value));
  document.getElementById("openBookingModalBtn").addEventListener("click", () => openBookingModal(selectedDateISO));
  document.getElementById("closeBookingModal").addEventListener("click", () => (bookingModal.hidden = true));
  document.getElementById("cancelBookingBtn").addEventListener("click", () => (bookingModal.hidden = true));
  document.getElementById("closeDetailModal").addEventListener("click", () => (detailModal.hidden = true));
  dismissBannerBtn.addEventListener("click", () => (reminderBanner.hidden = true));

  [eventDateInput, eventSlotInput].forEach((el) => el.addEventListener("change", checkFormConflict));
  [totalAmountInput, paidAmountInput].forEach((el) => el.addEventListener("input", updateBalancePreview));

  bookingForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = bookingIdInput.value;
    if (editId && !isAdminUnlocked) {
      showToast("Unlock Admin Mode to edit locked records.");
      return;
    }

    const total = Number(totalAmountInput.value || 0);
    const paid = Number(paidAmountInput.value || 0);
    if (paid > total) {
      showToast("Paid amount cannot exceed Total Package amount.");
      return;
    }

    const submitBtn = bookingForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    try {
      const cfg = getActiveSyncConfig();
      if (cfg && !editId) {
        await syncWithCloud({ silent: true });
        const freshConflicts = hasSlotConflict(eventDateInput.value, eventSlotInput.value, "");
        if (freshConflicts.length) {
          checkFormConflict();
          showToast("That date/slot was just booked on another phone!");
          return;
        }
      }

      const existing = editId ? bookings.find((b) => b.id === editId) : null;
      const record = {
        id: editId || `PL-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
        date: eventDateInput.value,
        slot: eventSlotInput.value,
        eventType: eventTypeInput.value,
        venueArea: venueAreaInput.value,
        customerName: customerNameInput.value.trim(),
        customerPhone: customerPhoneInput.value.trim(),
        guestCount: guestCountInput.value ? Number(guestCountInput.value) : null,
        reminderDays: Number(reminderDaysInput.value || 2),
        totalAmount: total,
        paidAmount: paid,
        notes: eventNotesInput.value.trim(),
        locked: true,
        createdAt: existing?.createdAt || new Date().toISOString()
      };

      if (editId) {
        const idx = bookings.findIndex((b) => b.id === editId);
        if (idx !== -1) bookings[idx] = { ...bookings[idx], ...record };
      } else {
        bookings.push(record);
      }

      saveBookings();
      bookingModal.hidden = true;
      selectedDateISO = record.date;
      quickCheckDate.value = record.date;

      if (cfg) {
        try {
          await upsertCloudBookings(cfg, [record]);
          syncState = "synced";
          lastSyncedAt = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
          showToast(editId ? "Booking updated & synced to all phones." : "Booking saved & synced to all phones.");
        } catch {
          queueCloudChange("upsert", record.id);
          syncState = "error";
          syncErrorMsg = "Saved on this phone; pending cloud upload.";
          showToast("Saved locally — will sync to other phones when online.");
        }
      } else {
        showToast(editId ? "Booking updated & re-locked." : "Booking saved & locked.");
      }
      renderAll();
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  // Calendar navigation & day selection
  prevMonthBtn.addEventListener("click", () => {
    currentMonthDate.setMonth(currentMonthDate.getMonth() - 1);
    renderCalendar();
  });
  nextMonthBtn.addEventListener("click", () => {
    currentMonthDate.setMonth(currentMonthDate.getMonth() + 1);
    renderCalendar();
  });
  todayMonthBtn.addEventListener("click", () => {
    currentMonthDate = new Date();
    currentMonthDate.setDate(1);
    selectedDateISO = toLocalISO(new Date());
    quickCheckDate.value = selectedDateISO;
    renderAll();
  });

  calendarGrid.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cal-date]");
    if (!btn) return;
    selectedDateISO = btn.getAttribute("data-cal-date");
    quickCheckDate.value = selectedDateISO;
    renderQuickCheck(selectedDateISO);
    renderCalendar();
  });

  // Search & filters
  [searchBookings, filterEventType, filterPaymentStatus].forEach((el) =>
    el.addEventListener("input", renderBookingsList)
  );

  // Delegation for booking actions & reminder items
  document.addEventListener("click", async (e) => {
    const viewBtn = e.target.closest("[data-view-id]");
    if (viewBtn) {
      const b = bookings.find((x) => x.id === viewBtn.getAttribute("data-view-id"));
      if (b) openDetailModal(b);
      return;
    }

    const payBtn = e.target.closest("[data-pay-id]");
    if (payBtn) {
      const b = bookings.find((x) => x.id === payBtn.getAttribute("data-pay-id"));
      if (!b) return;
      const bal = Math.max(0, Number(b.totalAmount) - Number(b.paidAmount));
      const amtStr = window.prompt(`Add payment received for ${b.customerName} (Balance: ${formatINR(bal)}):`, String(bal));
      if (amtStr === null) return;
      const amt = Number(amtStr);
      if (!Number.isFinite(amt) || amt <= 0 || amt > bal) {
        showToast("Enter a valid payment amount up to the remaining balance.");
        return;
      }
      b.paidAmount = Number(b.paidAmount) + amt;
      saveBookings();
      const cfg = getActiveSyncConfig();
      if (cfg) {
        try {
          await upsertCloudBookings(cfg, [b]);
          syncState = "synced";
          showToast(`Recorded ${formatINR(amt)} payment & synced.`);
        } catch {
          queueCloudChange("upsert", b.id);
          syncState = "error";
          showToast(`Recorded ${formatINR(amt)} locally — will sync when online.`);
        }
      } else {
        showToast(`Recorded ${formatINR(amt)} payment.`);
      }
      renderAll();
      return;
    }

    const editBtn = e.target.closest("[data-edit-id]");
    if (editBtn) {
      if (!isAdminUnlocked) return showToast("Unlock Admin Mode first.");
      const b = bookings.find((x) => x.id === editBtn.getAttribute("data-edit-id"));
      if (b) openBookingModal(b.date, b);
      return;
    }

    const delBtn = e.target.closest("[data-delete-id]");
    if (delBtn) {
      const id = delBtn.getAttribute("data-delete-id");
      const b = bookings.find((x) => x.id === id);
      if (b && window.confirm(`Cancel & delete booking for ${b.customerName} on ${formatDisplayDate(b.date)}? This will make the date available again.`)) {
        bookings = bookings.filter((x) => x.id !== id);
        saveBookings();
        detailModal.hidden = true;
        const cfg = getActiveSyncConfig();
        if (cfg) {
          try {
            await deleteCloudBooking(cfg, id);
            syncState = "synced";
            showToast("Cancelled booking deleted across all phones.");
          } catch {
            queueCloudChange("delete", id);
            syncState = "error";
            showToast("Deleted locally — will sync deletion when online.");
          }
        } else {
          showToast("Cancelled booking deleted. Date is now available.");
        }
        renderAll();
      }
    }
  });

  // Admin PIN flow
  adminToggleBtn.addEventListener("click", () => {
    if (isAdminUnlocked) {
      isAdminUnlocked = false;
      renderAll();
      showToast("Admin Mode locked. Records protected.");
      return;
    }
    pinMode = "unlock";
    pinModalTitle.textContent = "Unlock Admin / Developer Mode";
    pinModalDesc.innerHTML = "Enter Admin PIN (default: <code>2026</code>) to edit or delete locked records.";
    pinSubmitBtn.textContent = "Unlock";
    pinInput.value = "";
    pinModal.hidden = false;
    pinInput.focus();
  });

  document.getElementById("changePinBtn").addEventListener("click", () => {
    if (!isAdminUnlocked) {
      showToast("Unlock Admin Mode first to change the PIN.");
      return;
    }
    pinMode = "change";
    pinModalTitle.textContent = "Change Admin PIN";
    pinModalDesc.textContent = "Enter a new numeric PIN (4–10 digits) for Admin / Developer edits.";
    pinSubmitBtn.textContent = "Save PIN";
    pinInput.value = "";
    pinModal.hidden = false;
    pinInput.focus();
  });

  document.getElementById("closePinModal").addEventListener("click", () => (pinModal.hidden = true));
  document.getElementById("cancelPinBtn").addEventListener("click", () => (pinModal.hidden = true));

  pinForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = pinInput.value.trim();
    if (pinMode === "unlock") {
      if (val === getStoredPin()) {
        isAdminUnlocked = true;
        pinModal.hidden = true;
        renderAll();
        showToast("Admin Mode unlocked.");
      } else {
        showToast("Incorrect PIN.");
      }
    } else {
      if (val.length < 4) {
        showToast("PIN must be at least 4 characters.");
        return;
      }
      localStorage.setItem(PIN_KEY, val);
      pinModal.hidden = true;
      showToast("Admin PIN updated.");
    }
  });

  // Browser Alerts
  notifyPermissionBtn.addEventListener("click", async () => {
    if (!("Notification" in window)) {
      showToast("Browser notifications are not supported here; use the top reminder banner.");
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === "granted") {
      showToast("Browser alerts enabled.");
      sendBrowserReminderNotifications();
    } else {
      showToast("Notification permission not granted.");
    }
  });

  // Backup Export / Import
  document.getElementById("exportBackupBtn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(bookings, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `patil-lawns-backup-${toLocalISO(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Backup downloaded.");
  });

  document.getElementById("importBackupInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) throw new Error("Invalid backup");
      bookings = parsed;
      saveBookings();
      const cfg = getActiveSyncConfig();
      if (cfg && bookings.length) {
        await upsertCloudBookings(cfg, bookings);
        syncState = "synced";
      }
      renderAll();
      showToast(cfg ? "Backup restored & synced to cloud." : "Backup restored successfully.");
    } catch {
      showToast("Invalid backup JSON file.");
    }
    e.target.value = "";
  });

  // Cloud Sync Modal & Lifecycle
  function openSyncModal() {
    const cfg = getActiveSyncConfig();
    syncSupabaseUrlInput.value = cfg?.supabaseUrl || "";
    syncSupabaseKeyInput.value = cfg?.supabaseAnonKey || "";
    syncLawnIdInput.value = cfg?.lawnId || "patil-lawns-main";
    updateSyncUI();
    syncModal.hidden = false;
  }

  cloudSyncBtn?.addEventListener("click", openSyncModal);
  document.getElementById("openSyncFromBackupBtn")?.addEventListener("click", openSyncModal);
  document.getElementById("closeSyncModal")?.addEventListener("click", () => (syncModal.hidden = true));

  syncNowBtn?.addEventListener("click", () => syncWithCloud({ pushLocalMissing: true }));

  syncConfigForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const cfg = normalizeSyncConfig({
      supabaseUrl: syncSupabaseUrlInput.value,
      supabaseAnonKey: syncSupabaseKeyInput.value,
      lawnId: syncLawnIdInput.value
    });
    if (!cfg) {
      showToast("Enter a valid Supabase Project URL and Anon Key.");
      return;
    }

    saveSyncConfigBtn.disabled = true;
    localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(cfg));
    const ok = await syncWithCloud({ pushLocalMissing: true, silent: true });
    saveSyncConfigBtn.disabled = false;

    if (ok) {
      startRealtimeSync();
      showToast("Cloud Sync connected! Share the 1-tap link with your other phones.");
    } else {
      showToast("Could not connect — check URL, Key, and SQL table setup.");
    }
  });

  disconnectSyncBtn?.addEventListener("click", () => {
    if (!window.confirm("Disconnect Cloud Sync on this phone and switch back to Local-Only mode?")) return;
    localStorage.removeItem(SYNC_CONFIG_KEY);
    localStorage.removeItem(SYNC_QUEUE_KEY);
    stopRealtimeSync();
    syncState = getActiveSyncConfig() ? "syncing" : "local";
    renderAll();
    if (getActiveSyncConfig()) {
      startRealtimeSync();
      syncWithCloud({ silent: true });
    }
    showToast("Disconnected custom Cloud Sync.");
  });

  copySyncLinkBtn?.addEventListener("click", async () => {
    const cfg = getActiveSyncConfig();
    if (!cfg) return;
    const url = buildShareSyncUrl(cfg);
    try {
      await navigator.clipboard.writeText(url);
      showToast("1-Tap Sync Link copied! Open it on your other 4 phones.");
    } catch {
      window.prompt("Copy this 1-Tap Sync Link and open it on your other phones:", url);
    }
  });

  copySqlBtn?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(SCHEMA_SQL);
      showToast("Database SQL copied! Paste in Supabase SQL Editor and Run.");
    } catch {
      showToast("Copy SQL from supabase-schema.sql in your project folder.");
    }
  });

  window.addEventListener("online", () => syncWithCloud({ pushLocalMissing: true, silent: true }));
  window.addEventListener("focus", () => syncWithCloud({ silent: true }));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") syncWithCloud({ silent: true });
  });
  window.setInterval(() => {
    if (document.visibilityState === "visible" && getActiveSyncConfig()) {
      syncWithCloud({ silent: true });
    }
  }, 20000);

  // PWA Install Prompt & Offline Service Worker
  let deferredInstallPrompt = null;
  const installAppBtn = document.getElementById("installAppBtn");
  const installModal = document.getElementById("installModal");

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
  });

  installAppBtn?.addEventListener("click", async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      return;
    }
    if (installModal) installModal.hidden = false;
  });

  document.getElementById("closeInstallModal")?.addEventListener("click", () => {
    if (installModal) installModal.hidden = true;
  });
  document.getElementById("okInstallModalBtn")?.addEventListener("click", () => {
    if (installModal) installModal.hidden = true;
  });

  if ("serviceWorker" in navigator && window.location.protocol.startsWith("http")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        // Ignore registration errors on unsupported contexts
      });
    });
  }

  const linkedFromHash = ingestSyncConfigFromHash();
  renderAll();
  sendBrowserReminderNotifications();
  if (getActiveSyncConfig()) {
    startRealtimeSync();
    syncWithCloud({ pushLocalMissing: true, silent: !linkedFromHash }).then((ok) => {
      if (linkedFromHash && ok) showToast("Phone linked! Live Cloud Sync is active.");
    });
  }
})();
