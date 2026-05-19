/* =============================================================================
 * ROADMAP PLANNER — Engineering Roadmap Planning App
 * Single-file vanilla JS bundle. Loaded by index.html (file:// compatible).
 * Persistence: JSON files on disk via the File System Access API. The
 * directory handle is cached in IndexedDB so the connection survives reloads.
 * ============================================================================= */

(function () {
  'use strict';

  // ---- DayJS plugins ---------------------------------------------------------
  dayjs.extend(dayjs_plugin_weekOfYear);
  dayjs.extend(dayjs_plugin_isSameOrAfter);
  dayjs.extend(dayjs_plugin_isSameOrBefore);
  dayjs.extend(dayjs_plugin_customParseFormat);
  dayjs.extend(dayjs_plugin_advancedFormat);
  dayjs.extend(dayjs_plugin_duration);
  try { dayjs.locale('pt-br'); } catch (e) {}

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const STORAGE_KEY = 'roadmap-planner-v1';
  const STATUSES = ['Pendente', 'Em andamento', 'Em teste', 'Bloqueado', 'Finalizado'];
  const STATUS_ICONS = {
    'Pendente': 'circle',
    'Em andamento': 'circle-play',
    'Em teste': 'flask-conical',
    'Bloqueado': 'octagon-alert',
    'Finalizado': 'circle-check',
  };
  const PRIORITIES = ['Alta', 'Média', 'Baixa'];
  const SENIORITIES = ['Júnior', 'Pleno', 'Senior', 'Tech Lead'];
  // Curated palette organized by hue (reds → oranges → yellows → greens →
  // teals → cyans → blues → indigos → purples → pinks → neutrals). Mixing
  // saturations and lightness gives many distinguishable choices.
  const GROUP_COLORS = [
    // reds / corals
    '#ef4444', '#dc2626', '#b91c1c', '#f87171', '#fca5a5',
    // oranges
    '#f97316', '#ea580c', '#c2410c', '#fb923c', '#fdba74',
    // ambers / yellows
    '#f59e0b', '#d97706', '#fbbf24', '#facc15', '#eab308',
    // limes / greens
    '#a3e635', '#84cc16', '#65a30d', '#4ade80', '#22c55e',
    '#16a34a', '#15803d', '#10b981', '#059669', '#34d399',
    // teals / cyans
    '#14b8a6', '#0d9488', '#2dd4bf', '#06b6d4', '#0891b2',
    '#22d3ee', '#67e8f9',
    // sky / blues
    '#0ea5e9', '#0284c7', '#38bdf8', '#3b82f6', '#2563eb',
    '#1d4ed8', '#60a5fa', '#93c5fd',
    // indigos / violets
    '#6366f1', '#4f46e5', '#7c5cff', '#8b5cf6', '#7c3aed',
    '#a78bfa', '#c4b5fd',
    // purples / fuchsias
    '#a855f7', '#9333ea', '#7e22ce', '#c084fc', '#d946ef',
    '#c026d3', '#a21caf',
    // pinks / roses
    '#ec4899', '#db2777', '#f472b6', '#fb7185', '#e11d48',
    '#f43f5e',
    // neutrals (useful for "support" / cross-cutting features)
    '#64748b', '#475569', '#78716c', '#57534e',
  ];
  const WEEKDAY_SHORT = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
  const WEEKDAY_LABEL = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const MONTH_LABEL = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

  const DEFAULT_SETTINGS = {
    projectName: 'Roadmap Plataforma 2026',
    projectStartDate: dayjs().format('YYYY-MM-DD'),
    workingHoursPerDay: 8,
    workingDays: [1, 2, 3, 4, 5],
    timezone: 'America/Sao_Paulo',
    theme: 'light',
    currency: 'BRL',
  };

  const DEFAULT_FEATURES = [];
  const DEFAULT_DEVS = [];
  const DEFAULT_TASKS = [];

  // ============================================================================
  // STATE
  // ============================================================================

  const state = {
    settings: { ...DEFAULT_SETTINGS },
    tasks: [],
    developers: [],
    features: [],
    route: 'dashboard',
    filters: { search: '', status: null, feature: null, priority: null, special: null },
    taskView: 'list',
    timelineZoom: 'day',
    chartInstances: {},
  };

  // ============================================================================
  // PERSISTENCE
  // ============================================================================

  // Ensures every entity has the expected shape — called after each disk load.
  // Backfills defaults for fields that may be absent in older or hand-edited JSONs.
  function validateState() {
    state.settings = { ...DEFAULT_SETTINGS, ...(state.settings || {}) };

    state.tasks.forEach((t) => {
      // Legacy field rename from earlier model.
      if (t.groupId !== undefined && t.featureId === undefined) {
        t.featureId = t.groupId;
        delete t.groupId;
      }
      if (!t.createdAt) t.createdAt = new Date().toISOString();
      if (!t.updatedAt) t.updatedAt = t.createdAt;
      if (!Array.isArray(t.dependencies)) t.dependencies = [];
      if (!Array.isArray(t.assignedDeveloperIds)) t.assignedDeveloperIds = [];
      if (typeof t.parallelDevelopers !== 'number') t.parallelDevelopers = Math.max(1, t.assignedDeveloperIds.length);
      if (typeof t.estimateDays !== 'number') t.estimateDays = 1;
      if (typeof t.executionOrder !== 'number') t.executionOrder = 0;
      if (!t.priority) t.priority = 'Média';
      if (!t.status) t.status = 'Pendente';
      if (typeof t.startDate === 'undefined') t.startDate = null;
      if (typeof t.endDate === 'undefined') t.endDate = null;
    });

    state.developers.forEach((d) => {
      if (typeof d.active !== 'boolean') d.active = true;
      if (!Array.isArray(d.availableWeekDays)) d.availableWeekDays = [1, 2, 3, 4, 5];
      if (typeof d.workloadPercentage !== 'number') d.workloadPercentage = 100;
      if (typeof d.weeklyCapacityHours !== 'number') d.weeklyCapacityHours = 40;
    });
  }

  // Persistence is disk-only — every mutation triggers a debounced JSON write.
  function persistState() {
    if (Storage.isConnected) Storage.scheduleSync();
  }

  // ============================================================================
  // DISK PERSISTENCE (File System Access API)
  // ============================================================================
  // Persists settings/features/developers/tasks as separate JSON files in a
  // user-picked directory. The directory handle is cached in IndexedDB so the
  // connection survives reloads. Requires File System Access API
  // (Chromium-based browsers); unsupported browsers see a blocking gate.
  // ============================================================================

  const Storage = {
    handle: null,
    isConnected: false,
    folderName: '',
    syncStatus: 'idle', // 'idle' | 'saving' | 'saved' | 'error'
    _pendingTimer: null,
    _listeners: new Set(),

    supported() {
      return typeof window.showDirectoryPicker === 'function';
    },

    on(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); },
    _emit() { this._listeners.forEach((fn) => fn()); },

    async _openIDB() {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open('roadmap-planner-handles', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('handles');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },

    async _idbGet() {
      try {
        const db = await this._openIDB();
        return await new Promise((resolve) => {
          const tx = db.transaction('handles', 'readonly');
          const req = tx.objectStore('handles').get('data-folder');
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        });
      } catch { return null; }
    },

    async _idbPut(handle) {
      try {
        const db = await this._openIDB();
        return await new Promise((resolve) => {
          const tx = db.transaction('handles', 'readwrite');
          tx.objectStore('handles').put(handle, 'data-folder');
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        });
      } catch { return false; }
    },

    async _idbDelete() {
      try {
        const db = await this._openIDB();
        return await new Promise((resolve) => {
          const tx = db.transaction('handles', 'readwrite');
          tx.objectStore('handles').delete('data-folder');
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        });
      } catch { return false; }
    },

    async _verifyPermission(handle, requireUserGesture = false) {
      const opts = { mode: 'readwrite' };
      if ((await handle.queryPermission(opts)) === 'granted') return true;
      if (requireUserGesture && (await handle.requestPermission(opts)) === 'granted') return true;
      return false;
    },

    // Called once at app startup. Restores connection silently if permission still granted.
    async init() {
      if (!this.supported()) return;
      const handle = await this._idbGet();
      if (!handle) return;
      try {
        const ok = await this._verifyPermission(handle, false);
        if (ok) {
          this.handle = handle;
          this.isConnected = true;
          this.folderName = handle.name || 'pasta';
          this.syncStatus = 'saved';
          this._emit();
        } else {
          // Need a user gesture to re-grant — keep handle but mark as needing reconnect.
          this.handle = handle;
          this.folderName = handle.name || 'pasta';
          this.isConnected = false;
          this._emit();
        }
      } catch (e) {
        console.warn('Storage init failed', e);
      }
    },

    async pickFolder() {
      if (!this.supported()) {
        toast('Seu navegador não suporta persistência em pasta. Use Chrome/Edge.', 'error', 5000);
        return false;
      }
      try {
        const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'roadmap-planner-data' });
        const ok = await this._verifyPermission(handle, true);
        if (!ok) {
          toast('Permissão negada', 'error');
          return false;
        }
        this.handle = handle;
        this.isConnected = true;
        this.folderName = handle.name || 'pasta';
        this.syncStatus = 'idle';
        await this._idbPut(handle);
        this._emit();
        return true;
      } catch (e) {
        if (e.name !== 'AbortError') {
          toast('Falha ao conectar: ' + e.message, 'error');
        }
        return false;
      }
    },

    // Re-grants permission for an existing handle (requires user gesture).
    async reconnect() {
      if (!this.handle) return this.pickFolder();
      const ok = await this._verifyPermission(this.handle, true);
      if (ok) {
        this.isConnected = true;
        this.syncStatus = 'saved';
        this._emit();
        return true;
      }
      return false;
    },

    async disconnect() {
      this.handle = null;
      this.isConnected = false;
      this.folderName = '';
      this.syncStatus = 'idle';
      await this._idbDelete();
      this._emit();
    },

    async readAll() {
      if (!this.isConnected || !this.handle) return null;
      const out = {};
      const filenames = { settings: 'settings.json', features: 'features.json', developers: 'developers.json', tasks: 'tasks.json' };
      for (const [key, name] of Object.entries(filenames)) {
        try {
          const fh = await this.handle.getFileHandle(name);
          const file = await fh.getFile();
          const text = await file.text();
          out[key] = text.trim() ? JSON.parse(text) : (key === 'settings' ? {} : []);
        } catch (e) {
          out[key] = key === 'settings' ? null : [];
        }
      }
      return out;
    },

    async writeAll() {
      if (!this.isConnected || !this.handle) return false;
      this.syncStatus = 'saving';
      this._emit();
      try {
        const files = {
          'settings.json': state.settings,
          'features.json': state.features,
          'developers.json': state.developers,
          'tasks.json': state.tasks,
        };
        for (const [name, data] of Object.entries(files)) {
          const fh = await this.handle.getFileHandle(name, { create: true });
          const writable = await fh.createWritable();
          await writable.write(JSON.stringify(data, null, 2));
          await writable.close();
        }
        this.syncStatus = 'saved';
        this._emit();
        return true;
      } catch (e) {
        console.warn('Disk write failed', e);
        this.syncStatus = 'error';
        this._emit();
        toast('Falha ao salvar em disco: ' + e.message, 'error');
        return false;
      }
    },

    // Debounced disk write — coalesces bursts of state changes into a single I/O.
    scheduleSync() {
      if (this._pendingTimer) clearTimeout(this._pendingTimer);
      this._pendingTimer = setTimeout(() => {
        this._pendingTimer = null;
        this.writeAll();
      }, 350);
    },
  };

  // ============================================================================
  // UTILITIES
  // ============================================================================

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  }

  function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function statusClass(status) {
    const s = String(status || '').toLowerCase();
    const noDiacritics = s.normalize('NFD').replace(new RegExp('[\\u0300-\\u036f]', 'g'), '');
    return 'status-' + noDiacritics.replace(/\s+/g, '-');
  }

  function priorityClass(priority) {
    return 'priority-' + (priority || '').toLowerCase();
  }

  function initials(name) {
    if (!name) return '??';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function getFeature(id) {
    return state.features.find((g) => g.id === id);
  }

  // Feature estimates are derived: a feature's effort is the sum of its tasks'
  // estimates. UI exposes this as a read-only computed value, not a user input.
  function computeFeatureEstimate(featureId) {
    return state.tasks
      .filter((t) => t.featureId === featureId)
      .reduce((acc, t) => acc + (t.estimateDays || 0), 0);
  }

  function computeFeatureStats(featureId) {
    const tasks = state.tasks.filter((t) => t.featureId === featureId);
    const done = tasks.filter((t) => t.status === 'Finalizado').length;
    const blocked = tasks.filter((t) => t.status === 'Bloqueado').length;
    const inProgress = tasks.filter((t) => t.status === 'Em andamento' || t.status === 'Em teste').length;
    const estimateDays = tasks.reduce((acc, t) => acc + (t.estimateDays || 0), 0);
    const doneDays = tasks.filter((t) => t.status === 'Finalizado').reduce((acc, t) => acc + (t.estimateDays || 0), 0);
    const pct = estimateDays ? Math.round((doneDays / estimateDays) * 100) : 0;
    return { tasks, total: tasks.length, done, blocked, inProgress, estimateDays, doneDays, pct };
  }

  function getDev(id) {
    return state.developers.find((d) => d.id === id);
  }

  function getTask(id) {
    return state.tasks.find((t) => t.id === id);
  }

  function isWorkingDay(date, workingDays) {
    return workingDays.includes(date.day());
  }

  function nextWorkingDay(date, workingDays) {
    if (!workingDays || !workingDays.length) return date;
    let d = date;
    let guard = 14;
    while (!isWorkingDay(d, workingDays) && guard-- > 0) d = d.add(1, 'day');
    return d;
  }

  function previousWorkingDay(date, workingDays) {
    if (!workingDays || !workingDays.length) return date;
    let d = date;
    let guard = 14;
    while (!isWorkingDay(d, workingDays) && guard-- > 0) d = d.subtract(1, 'day');
    return d;
  }

  // Returns the date `days` working days from `start` INCLUSIVE.
  // addWorkingDays(monday, 1) === monday; addWorkingDays(monday, 5) === friday.
  function addWorkingDays(start, days, workingDays) {
    if (!workingDays || !workingDays.length) return start.add(days - 1, 'day');
    let d = nextWorkingDay(start, workingDays);
    let count = 1;
    while (count < days) {
      d = d.add(1, 'day');
      if (isWorkingDay(d, workingDays)) count++;
    }
    return d;
  }

  // Inverse of addWorkingDays. Walks BACK from `end` counting working days INCLUSIVE.
  // subtractWorkingDays(friday, 1) === friday; subtractWorkingDays(friday, 5) === monday.
  function subtractWorkingDays(end, days, workingDays) {
    if (!workingDays || !workingDays.length) return end.subtract(days - 1, 'day');
    let d = previousWorkingDay(end, workingDays);
    let count = 1;
    while (count < days) {
      d = d.subtract(1, 'day');
      if (isWorkingDay(d, workingDays)) count++;
    }
    return d;
  }

  function workingDaysBetween(start, end, workingDays) {
    let d = start;
    let count = 0;
    while (d.isSameOrBefore(end, 'day')) {
      if (isWorkingDay(d, workingDays)) count++;
      d = d.add(1, 'day');
    }
    return count;
  }

  function weekKey(date) {
    return date.startOf('week').format('YYYY-MM-DD');
  }

  // ============================================================================
  // SCHEDULING ENGINE
  // ============================================================================
  // Topological pass over tasks honoring dependency edges, manual start/end
  // dates, the working-day calendar, and per-dev availability. Each dev is
  // tracked as an array of busy intervals so a later task can backfill into a
  // gap left by an earlier (higher-priority) task that is blocked on another
  // resource.
  // ============================================================================

  function intervalsBusyOn(intervals, date) {
    for (const iv of intervals || []) {
      if (date.isSameOrAfter(iv.start, 'day') && date.isSameOrBefore(iv.end, 'day')) return iv;
    }
    return null;
  }

  // Finds the earliest start date (≥ fromDate) such that all `devs` are free
  // for `duration` consecutive working days. Without `devs`, falls back to a
  // plain working-day walk.
  function findFirstSlot(devs, duration, fromDate, workingDays, devBusy) {
    if (!devs.length) {
      const start = nextWorkingDay(fromDate, workingDays);
      const end = addWorkingDays(start, duration, workingDays);
      return { start, end, blockedBy: null };
    }
    let d = nextWorkingDay(fromDate, workingDays);
    let firstBlocker = null;
    let safety = 5000;
    while (safety-- > 0) {
      let cursor = d;
      let counted = 0;
      let lastDay = d;
      let blocked = false;
      let jumpTo = cursor;
      let attemptBlocker = null;
      while (counted < duration) {
        if (!isWorkingDay(cursor, workingDays)) { cursor = cursor.add(1, 'day'); continue; }
        let hit = null;
        let hitDevId = null;
        for (const did of devs) {
          const iv = intervalsBusyOn(devBusy.get(did), cursor);
          if (iv) { hit = iv; hitDevId = did; break; }
        }
        if (hit) {
          blocked = true;
          attemptBlocker = hitDevId;
          jumpTo = hit.end;
          break;
        }
        lastDay = cursor;
        counted++;
        if (counted < duration) cursor = cursor.add(1, 'day');
      }
      if (!blocked) return { start: d, end: lastDay, blockedBy: firstBlocker };
      if (!firstBlocker) firstBlocker = attemptBlocker;
      d = jumpTo.add(1, 'day');
      while (!isWorkingDay(d, workingDays)) d = d.add(1, 'day');
    }
    // Fallback (shouldn't happen for reasonable inputs)
    const start = nextWorkingDay(fromDate, workingDays);
    const end = addWorkingDays(start, duration, workingDays);
    return { start, end, blockedBy: firstBlocker };
  }

  function computeSchedule() {
    const projectStart = nextWorkingDay(dayjs(state.settings.projectStartDate), state.settings.workingDays);
    const workingDays = state.settings.workingDays;
    const taskMap = new Map(state.tasks.map((t) => [t.id, t]));
    const schedule = new Map();
    const visited = new Set();
    // Per-dev calendar of busy intervals. Each entry: { start: dayjs, end: dayjs }.
    const devBusy = new Map();

    function visit(id, stack = new Set()) {
      if (visited.has(id)) return;
      if (stack.has(id)) return;
      stack.add(id);
      const t = taskMap.get(id);
      if (!t) return;
      (t.dependencies || []).forEach((dep) => visit(dep, stack));
      stack.delete(id);

      let hasBlockedDep = false;
      (t.dependencies || []).forEach((dep) => {
        const depTask = taskMap.get(dep);
        if (depTask && depTask.status === 'Bloqueado') hasBlockedDep = true;
      });

      const assignedDevs = (t.assignedDeveloperIds || []).filter((did) => {
        const d = state.developers.find((x) => x.id === did);
        return d && d.active;
      });

      const parallelism = Math.max(1, assignedDevs.length || t.parallelDevelopers || 1);
      const duration = Math.max(1, Math.ceil((t.estimateDays || 1) / parallelism));

      let start, end;
      let waitingDevId = null;
      const conflicts = [];

      if (t.endDate) {
        // Forced end date: walk back from the end by `duration` working days.
        // Dates are PINNED — conflicts are surfaced visually, not auto-resolved.
        end = previousWorkingDay(dayjs(t.endDate), workingDays);
        start = subtractWorkingDays(end, duration, workingDays);

        (t.dependencies || []).forEach((dep) => {
          const ds = schedule.get(dep);
          if (ds && ds.end.isSameOrAfter(start, 'day')) {
            conflicts.push({ type: 'dep', taskId: dep, until: ds.end });
          }
        });
        assignedDevs.forEach((did) => {
          (devBusy.get(did) || []).forEach((iv) => {
            if (start.isSameOrBefore(iv.end, 'day') && end.isSameOrAfter(iv.start, 'day')) {
              conflicts.push({ type: 'dev', devId: did, until: iv.end });
            }
          });
        });
      } else {
        // Forward schedule with backfilling.
        let earliest = projectStart;
        (t.dependencies || []).forEach((dep) => {
          const ds = schedule.get(dep);
          if (ds) {
            const after = nextWorkingDay(ds.end.add(1, 'day'), workingDays);
            if (after.isAfter(earliest)) earliest = after;
          }
        });
        if (t.startDate) {
          const manual = nextWorkingDay(dayjs(t.startDate), workingDays);
          if (manual.isAfter(earliest)) earliest = manual;
        }
        const slot = findFirstSlot(assignedDevs, duration, earliest, workingDays, devBusy);
        start = slot.start;
        end = slot.end;
        // Only flag a waiting dev if backfilling couldn't avoid the wait.
        if (slot.start.isAfter(earliest, 'day') && slot.blockedBy) waitingDevId = slot.blockedBy;
      }

      // Reserve the dev calendar for this task's actual occupation.
      assignedDevs.forEach((did) => {
        if (!devBusy.has(did)) devBusy.set(did, []);
        devBusy.get(did).push({ start, end });
      });

      schedule.set(id, {
        start,
        end,
        duration,
        blocked: t.status === 'Bloqueado' || hasBlockedDep,
        devs: assignedDevs,
        parallelism,
        waitingDevId,
        endForced: !!t.endDate,
        startForced: !t.endDate && !!t.startDate,
        conflicts,
      });
      visited.add(id);
    }

    const ordered = [...state.tasks].sort((a, b) => (a.executionOrder || 0) - (b.executionOrder || 0));
    ordered.forEach((t) => visit(t.id));

    return schedule;
  }

  // ============================================================================
  // CAPACITY ENGINE
  // ============================================================================
  // Per-week aggregation. Demand = sum of parallelDevelopers across each working
  // day of every task in that week. Capacity = active devs * available
  // weekdays * workloadPercentage.
  // ============================================================================

  function computeCapacity(schedule) {
    const workingDays = state.settings.workingDays;
    const weeks = new Map();

    if (!schedule.size) return weeks;

    let minD, maxD;
    schedule.forEach((s) => {
      if (!minD || s.start.isBefore(minD)) minD = s.start;
      if (!maxD || s.end.isAfter(maxD)) maxD = s.end;
    });

    // build empty weeks
    let cur = minD.startOf('week');
    const lastWeek = maxD.startOf('week');
    while (cur.isSameOrBefore(lastWeek, 'day')) {
      let cap = 0;
      state.developers.forEach((d) => {
        if (!d.active) return;
        const eligibleDays = (d.availableWeekDays || []).filter((wd) => workingDays.includes(wd)).length;
        cap += eligibleDays * ((d.workloadPercentage || 100) / 100);
      });
      weeks.set(cur.format('YYYY-MM-DD'), {
        weekStart: cur,
        capacity: cap,
        demand: 0,
        tasks: [],
      });
      cur = cur.add(1, 'week');
    }

    // distribute demand (use actual parallelism from the schedule: assigned devs or fallback)
    schedule.forEach((sch, id) => {
      const task = getTask(id);
      if (!task) return;
      if (task.status === 'Finalizado') return;
      let d = sch.start;
      while (d.isSameOrBefore(sch.end, 'day')) {
        if (workingDays.includes(d.day())) {
          const k = d.startOf('week').format('YYYY-MM-DD');
          const wk = weeks.get(k);
          if (wk) {
            wk.demand += (sch.parallelism || task.parallelDevelopers || 1);
            if (!wk.tasks.find((tk) => tk.id === id)) wk.tasks.push(task);
          }
        }
        d = d.add(1, 'day');
      }
    });

    return weeks;
  }

  // ============================================================================
  // STATS
  // ============================================================================

  function computeStats(schedule) {
    const tasks = state.tasks;
    const total = tasks.length;
    const finalizadas = tasks.filter((t) => t.status === 'Finalizado').length;
    const emAndamento = tasks.filter((t) => t.status === 'Em andamento').length;
    const bloqueadas = tasks.filter((t) => t.status === 'Bloqueado').length;
    const criticas = tasks.filter((t) => t.criticalTask).length;
    const fundacionais = tasks.filter((t) => t.foundationTask).length;
    const concluidoPct = total ? Math.round((finalizadas / total) * 100) : 0;

    let projectEnd = null;
    schedule.forEach((s) => {
      if (!projectEnd || s.end.isAfter(projectEnd)) projectEnd = s.end;
    });

    const capacity = computeCapacity(schedule);
    let overWeeks = 0;
    let totalUtil = 0;
    let nWeeks = 0;
    capacity.forEach((w) => {
      if (w.capacity > 0) {
        const u = w.demand / w.capacity;
        if (u > 1) overWeeks++;
        totalUtil += u;
        nWeeks++;
      }
    });
    const avgUtil = nWeeks ? totalUtil / nWeeks : 0;

    return {
      total, finalizadas, emAndamento, bloqueadas, criticas, fundacionais,
      concluidoPct, projectEnd, overWeeks, avgUtil, capacity,
    };
  }

  // ============================================================================
  // ICONS
  // ============================================================================

  function refreshIcons() {
    if (window.lucide && window.lucide.createIcons) {
      try { window.lucide.createIcons(); } catch (e) {}
    }
  }

  // ============================================================================
  // TOAST
  // ============================================================================

  function toast(message, type = 'success', duration = 3200) {
    const root = document.getElementById('toast-root');
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    const icons = { success: 'check', error: 'x', info: 'info', warning: 'triangle-alert' };
    el.innerHTML = `
      <div class="toast-icon"><i data-lucide="${icons[type] || 'info'}"></i></div>
      <div>${escapeHtml(message)}</div>
    `;
    root.appendChild(el);
    refreshIcons();
    setTimeout(() => {
      el.classList.add('toast-out');
      setTimeout(() => el.remove(), 220);
    }, duration);
  }

  // ============================================================================
  // MODAL
  // ============================================================================

  function showModal(title, bodyHtml, { footerHtml, size, onMount } = {}) {
    const root = document.getElementById('modal-root');
    root.innerHTML = '';
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal ${size ? 'modal-' + size : ''}">
        <div class="modal-header">
          <div class="modal-title">${title}</div>
          <button class="modal-close" data-close="1"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
        ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
      </div>`;
    root.appendChild(backdrop);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || e.target.closest('[data-close="1"]')) closeModal();
    });
    document.addEventListener('keydown', onEsc);
    refreshIcons();
    if (onMount) onMount(backdrop);
    return backdrop;
  }

  function onEsc(e) {
    if (e.key === 'Escape') closeModal();
  }

  function closeModal() {
    const root = document.getElementById('modal-root');
    root.innerHTML = '';
    document.removeEventListener('keydown', onEsc);
  }

  function confirmDialog(title, message, onConfirm, { confirmLabel = 'Confirmar', danger = true } = {}) {
    const body = `<p style="color:var(--text-secondary); font-size:13.5px; line-height:1.6; margin:0;">${escapeHtml(message)}</p>`;
    const footer = `
      <button class="btn btn-ghost" data-close="1">Cancelar</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="confirm-ok">${escapeHtml(confirmLabel)}</button>
    `;
    showModal(title, body, {
      footerHtml: footer,
      size: 'sm',
      onMount: (modal) => {
        modal.querySelector('#confirm-ok').addEventListener('click', () => {
          closeModal();
          onConfirm();
        });
      },
    });
  }

  // ============================================================================
  // ROUTING
  // ============================================================================

  const ROUTES = {
    dashboard: { title: 'Dashboard', subtitle: 'Visão geral do roadmap', primary: { label: 'Nova tarefa', action: () => openTaskForm() }, render: renderDashboard },
    tasks:     { title: 'Tarefas',   subtitle: 'CRUD completo com filtros, busca e kanban', primary: { label: 'Nova tarefa', action: () => openTaskForm() }, render: renderTasks, search: true },
    timeline:  { title: 'Timeline',  subtitle: 'Gantt visual com dependências e gargalos', primary: { label: 'Nova tarefa', action: () => openTaskForm() }, render: renderTimeline },
    capacity:  { title: 'Capacidade', subtitle: 'Utilização semanal e gargalos da squad', primary: { label: 'Nova tarefa', action: () => openTaskForm() }, render: renderCapacity },
    squad:     { title: 'Squad',     subtitle: 'Desenvolvedores e capacidade individual', primary: { label: 'Novo dev', action: () => openDevForm() }, render: renderSquad },
    features:  { title: 'Features',  subtitle: 'Unidades de entrega com estimativa auto-somada', primary: { label: 'Nova feature', action: () => openFeatureForm() }, render: renderFeatures },
    settings:  { title: 'Configurações', subtitle: 'Parâmetros globais do projeto', primary: null, render: renderSettings },
  };

  function navigate(route) {
    if (!ROUTES[route]) route = 'dashboard';
    state.route = route;
    location.hash = route;
    document.querySelectorAll('#main-nav .nav-item, .sidebar .nav-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.route === route);
    });

    const def = ROUTES[route];
    document.getElementById('view-title').textContent = def.title;
    document.getElementById('view-subtitle').textContent = def.subtitle;

    const searchWrap = document.getElementById('global-search-wrap');
    searchWrap.style.display = def.search ? 'flex' : 'none';

    const primary = document.getElementById('primary-action');
    const primaryLabel = document.getElementById('primary-action-label');
    if (def.primary) {
      primary.style.display = '';
      primaryLabel.textContent = def.primary.label;
      primary.onclick = def.primary.action;
    } else {
      primary.style.display = 'none';
    }

    Object.values(state.chartInstances).forEach((c) => { try { c.destroy(); } catch (e) {} });
    state.chartInstances = {};

    const vc = document.getElementById('view-container');
    vc.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
    requestAnimationFrame(() => {
      def.render();
      refreshIcons();
    });
  }

  function render() {
    const app = document.getElementById('app');
    // Disk-only persistence: until the user picks a data folder, the app is
    // locked behind a gate to prevent edits that would never be saved.
    if (!Storage.isConnected) {
      app.classList.add('gate-mode');
      renderGate();
      return;
    }
    app.classList.remove('gate-mode');
    navigate(state.route);
    updateSidebarBadges();
  }

  function updateSidebarBadges() {
    const t = document.getElementById('nav-tasks-count');
    const d = document.getElementById('nav-devs-count');
    const f = document.getElementById('nav-features-count');
    const b = document.getElementById('brand-project-name');
    if (t) t.textContent = state.tasks.length;
    if (d) d.textContent = state.developers.length;
    if (f) f.textContent = state.features.length;
    if (b) b.textContent = state.settings.projectName || 'Roadmap Planner';
  }

  // ============================================================================
  // CONNECT GATE
  // ============================================================================

  function renderGate() {
    const vc = document.getElementById('view-container');
    const supported = Storage.supported();
    const hasStaleHandle = !!Storage.handle && !Storage.isConnected;

    vc.innerHTML = supported ? `
      <div class="gate-container fade-in">
        <div class="gate-card">
          <div class="gate-logo"><i data-lucide="database"></i></div>
          <h1 class="gate-title">${hasStaleHandle ? 'Reconectar pasta' : 'Bem-vindo ao Roadmap Planner'}</h1>
          <p class="gate-text">
            ${hasStaleHandle
              ? `A pasta <strong>${escapeHtml(Storage.folderName)}/</strong> aguarda autorização. Clique abaixo para reconectar e continuar de onde parou.`
              : 'Os dados são salvos como arquivos JSON na sua máquina. Conecte uma pasta para começar — você pode versionar com git, fazer backup ou compartilhar com a equipe.'}
          </p>
          <button class="btn btn-primary btn-lg" id="gate-connect">
            <i data-lucide="${hasStaleHandle ? 'plug-zap' : 'folder-open'}"></i>
            ${hasStaleHandle ? `Reconectar ${escapeHtml(Storage.folderName)}/` : 'Conectar pasta de dados'}
          </button>
          ${!hasStaleHandle ? `
            <p class="gate-hint">A pasta deve conter (ou ela criará): <code>settings.json</code>, <code>features.json</code>, <code>developers.json</code>, <code>tasks.json</code>.</p>
          ` : ''}
          <hr class="gate-divider">
          <button class="btn btn-ghost btn-sm" id="gate-import">
            <i data-lucide="upload"></i>Importar de um JSON único
          </button>
          <p class="gate-hint" style="margin-top:8px;">Útil para restaurar de um backup exportado anteriormente.</p>
        </div>
      </div>
    ` : `
      <div class="gate-container fade-in">
        <div class="gate-card">
          <div class="gate-logo" style="background:linear-gradient(135deg, rgba(245,158,11,0.22), rgba(245,158,11,0.08));">
            <i data-lucide="triangle-alert" style="color:#fcd34d;"></i>
          </div>
          <h1 class="gate-title">Navegador não suportado</h1>
          <p class="gate-text">Este app requer a <strong>File System Access API</strong> para salvar os arquivos JSON em disco. Abra-o no <strong>Google Chrome</strong> ou no <strong>Microsoft Edge</strong>.</p>
        </div>
      </div>
    `;

    refreshIcons();

    const connectBtn = vc.querySelector('#gate-connect');
    if (connectBtn) {
      connectBtn.addEventListener('click', async () => {
        const ok = hasStaleHandle ? await Storage.reconnect() : await Storage.pickFolder();
        if (!ok) return;
        const disk = await Storage.readAll();
        if (disk) applyDiskData(disk);
        toast(`Conectado a ${Storage.folderName}/`, 'success');
        render();
      });
    }
    const importBtn = vc.querySelector('#gate-import');
    if (importBtn) {
      importBtn.addEventListener('click', () => document.getElementById('import-file').click());
    }
  }

  // ============================================================================
  // DASHBOARD VIEW
  // ============================================================================

  function renderDashboard() {
    const schedule = computeSchedule();
    const stats = computeStats(schedule);
    const vc = document.getElementById('view-container');

    const featureBreakdown = state.features.map((g) => {
      const fs = computeFeatureStats(g.id);
      return { feature: g, total: fs.total, done: fs.done, estimateDays: fs.estimateDays, doneDays: fs.doneDays };
    }).sort((a, b) => b.estimateDays - a.estimateDays);

    const upcomingTasks = state.tasks
      .filter((t) => t.status !== 'Finalizado' && schedule.has(t.id))
      .map((t) => ({ task: t, sch: schedule.get(t.id) }))
      .sort((a, b) => a.sch.start.valueOf() - b.sch.start.valueOf())
      .slice(0, 6);

    const projectStart = dayjs(state.settings.projectStartDate);
    const duration = stats.projectEnd ? workingDaysBetween(projectStart, stats.projectEnd, state.settings.workingDays) : 0;
    const weeksTotal = stats.projectEnd ? Math.max(1, Math.ceil(stats.projectEnd.diff(projectStart, 'day') / 7)) : 0;

    vc.innerHTML = `
      <div class="fade-in">
        <div class="stat-grid">
          ${statCard({ label: 'Total de tarefas', value: stats.total, icon: 'list-checks', color: '#7c5cff' })}
          ${statCard({ label: 'Concluídas', value: `${stats.finalizadas}`, sub: `${stats.concluidoPct}% do roadmap`, icon: 'circle-check', color: '#10b981' })}
          ${statCard({ label: 'Em andamento', value: stats.emAndamento, icon: 'circle-play', color: '#3b82f6' })}
          ${statCard({ label: 'Bloqueadas', value: stats.bloqueadas, icon: 'octagon-alert', color: '#ef4444' })}
          ${statCard({ label: 'Críticas', value: stats.criticas, icon: 'flame', color: '#fb7185' })}
          ${statCard({ label: 'Fundacionais', value: stats.fundacionais, icon: 'gem', color: '#22d3ee' })}
          ${statCard({ label: 'Semanas sobrecarregadas', value: stats.overWeeks, sub: `${Math.round(stats.avgUtil * 100)}% utilização média`, icon: 'activity', color: '#f59e0b' })}
          ${statCard({ label: 'Previsão de término', value: stats.projectEnd ? stats.projectEnd.format('DD/MM/YYYY') : '—', sub: `${duration} dias úteis · ${weeksTotal} sem.`, icon: 'flag', color: '#a78bfa' })}
        </div>

        <div class="card mb-4" style="padding: 22px;">
          <div class="flex-row gap-3 mb-3">
            <div class="card-title">Progresso do roadmap</div>
            <div class="text-muted text-xs" style="margin-left:auto;">${stats.finalizadas} de ${stats.total} concluídas</div>
          </div>
          <div class="progress-bar">
            <div class="progress-bar-fill" style="width:${stats.concluidoPct}%"></div>
          </div>
        </div>

        <div class="dashboard-grid">
          <div class="chart-card">
            <div class="chart-card-header">
              <div class="chart-card-title">Capacidade semanal vs Demanda</div>
              <div class="flex-row gap-2 text-xs text-muted">
                <span class="flex-row gap-1"><span style="width:9px;height:9px;border-radius:2px;background:#7c5cff;display:inline-block;"></span>Demanda</span>
                <span class="flex-row gap-1"><span style="width:9px;height:9px;border-radius:2px;background:#22d3ee;display:inline-block;"></span>Capacidade</span>
              </div>
            </div>
            <div class="chart-container"><canvas id="chart-capacity"></canvas></div>
          </div>
          <div class="chart-card">
            <div class="chart-card-header">
              <div class="chart-card-title">Status</div>
            </div>
            <div class="chart-container"><canvas id="chart-status"></canvas></div>
          </div>
        </div>

        <div class="dashboard-row">
          <div class="chart-card">
            <div class="chart-card-header">
              <div class="chart-card-title">Estimativa por feature</div>
            </div>
            <div class="chart-container" style="height: ${Math.max(160, featureBreakdown.length * 36)}px"><canvas id="chart-features"></canvas></div>
          </div>
          <div class="chart-card">
            <div class="chart-card-header">
              <div class="chart-card-title">Próximas tarefas</div>
              <div class="text-muted text-xs">${upcomingTasks.length} agendadas</div>
            </div>
            <div class="timeline-list">
              ${upcomingTasks.length ? upcomingTasks.map(({ task, sch }) => {
                const g = getFeature(task.featureId);
                return `
                  <div class="timeline-list-item" data-task-id="${task.id}">
                    <div class="timeline-list-marker" style="--group-color: ${g ? g.color : '#7c5cff'}"></div>
                    <div class="timeline-list-content">
                      <div class="timeline-list-title">${escapeHtml(task.title)}</div>
                      <div class="timeline-list-meta">${sch.start.format('DD/MM')} → ${sch.end.format('DD/MM')} · ${g ? g.name : 'Sem feature'} · ${sch.duration}d</div>
                    </div>
                    ${task.criticalTask ? '<span class="badge badge-critical"><span class="badge-dot"></span>Crítica</span>' : ''}
                    ${task.foundationTask ? '<span class="badge badge-foundation"><i data-lucide="gem" style="width:10px;height:10px"></i>Foundation</span>' : ''}
                  </div>
                `;
              }).join('') : emptyState('calendar-clock', 'Sem tarefas agendadas', 'Crie tarefas para ver previsões aqui.')}
            </div>
          </div>
        </div>
      </div>
    `;

    upcomingTasks.forEach(({ task }) => {
      vc.querySelectorAll(`[data-task-id="${task.id}"]`).forEach((el) => {
        el.addEventListener('click', () => openTaskForm(task.id));
      });
    });

    renderCapacityChart(stats.capacity);
    renderStatusChart();
    renderFeatureChart(featureBreakdown);
  }

  function statCard({ label, value, sub, icon, color }) {
    const bg = `color-mix(in srgb, ${color} 14%, transparent)`;
    return `
      <div class="stat-card" style="--accent-color: ${color}; --accent-color-bg: ${bg};">
        <div class="stat-card-header">
          <span class="stat-card-label">${escapeHtml(label)}</span>
          <span class="stat-card-icon"><i data-lucide="${icon}"></i></span>
        </div>
        <div class="stat-card-value">${escapeHtml(String(value))}</div>
        ${sub ? `<div class="stat-card-trend">${escapeHtml(sub)}</div>` : ''}
      </div>`;
  }

  function emptyState(icon, title, text) {
    return `
      <div class="empty-state">
        <i data-lucide="${icon}"></i>
        <div class="empty-state-title">${escapeHtml(title)}</div>
        <div class="empty-state-text">${escapeHtml(text)}</div>
      </div>`;
  }

  // ---- Charts ----
  function chartTextColor() {
    return getComputedStyle(document.documentElement).getPropertyValue('--text-secondary').trim() || '#a5a8b8';
  }
  function chartGridColor() { return 'rgba(255,255,255,0.05)'; }

  function renderCapacityChart(capacity) {
    const ctx = document.getElementById('chart-capacity');
    if (!ctx) return;
    const weeks = Array.from(capacity.values()).slice(0, 16);
    const labels = weeks.map((w) => 'Sem ' + w.weekStart.format('DD/MM'));
    const demand = weeks.map((w) => +w.demand.toFixed(1));
    const cap = weeks.map((w) => +w.capacity.toFixed(1));

    state.chartInstances.capacity = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Demanda', data: demand, backgroundColor: 'rgba(124,92,255,0.78)', borderRadius: 6, barPercentage: 0.7, categoryPercentage: 0.7 },
          { label: 'Capacidade', data: cap, backgroundColor: 'rgba(34,211,238,0.45)', borderRadius: 6, barPercentage: 0.7, categoryPercentage: 0.7 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y.toFixed(1)} pessoa-dias`,
            },
            backgroundColor: 'rgba(28,28,46,0.96)',
            borderColor: 'rgba(255,255,255,0.08)',
            borderWidth: 1,
            padding: 10,
            titleColor: '#ecedf2',
            bodyColor: '#a5a8b8',
          },
        },
        scales: {
          x: { ticks: { color: chartTextColor(), font: { size: 11 } }, grid: { display: false } },
          y: { ticks: { color: chartTextColor(), font: { size: 11 } }, grid: { color: chartGridColor() }, beginAtZero: true },
        },
      },
    });
  }

  function renderStatusChart() {
    const ctx = document.getElementById('chart-status');
    if (!ctx) return;
    const counts = STATUSES.map((s) => state.tasks.filter((t) => t.status === s).length);
    const colors = ['#94a3b8', '#3b82f6', '#a855f7', '#ef4444', '#10b981'];

    state.chartInstances.status = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: STATUSES,
        datasets: [{
          data: counts,
          backgroundColor: colors,
          borderColor: 'rgba(17,17,28,1)',
          borderWidth: 3,
          hoverOffset: 8,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              color: chartTextColor(),
              font: { size: 11.5, weight: '500' },
              boxWidth: 9,
              boxHeight: 9,
              padding: 12,
              usePointStyle: true,
              pointStyle: 'circle',
            },
          },
          tooltip: {
            backgroundColor: 'rgba(28,28,46,0.96)',
            borderColor: 'rgba(255,255,255,0.08)',
            borderWidth: 1,
            padding: 10,
            titleColor: '#ecedf2',
            bodyColor: '#a5a8b8',
          },
        },
      },
    });
  }

  function renderFeatureChart(featureBreakdown) {
    const ctx = document.getElementById('chart-features');
    if (!ctx) return;
    const labels = featureBreakdown.map((f) => f.feature.name);
    const colors = featureBreakdown.map((f) => f.feature.color);
    const dones = featureBreakdown.map((f) => f.doneDays);
    const remaining = featureBreakdown.map((f) => f.estimateDays - f.doneDays);

    state.chartInstances.features = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Concluído (d)', data: dones, backgroundColor: colors.map((c) => c + 'cc'), borderRadius: 6, stack: 's' },
          { label: 'Restante (d)', data: remaining, backgroundColor: colors.map((c) => c + '44'), borderRadius: 6, stack: 's' },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: 'y',
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: { label: (c) => `${c.dataset.label}: ${c.parsed.x}d` },
            backgroundColor: 'rgba(28,28,46,0.96)',
            borderColor: 'rgba(255,255,255,0.08)',
            borderWidth: 1,
            padding: 10,
            titleColor: '#ecedf2',
            bodyColor: '#a5a8b8',
          },
        },
        scales: {
          x: { stacked: true, ticks: { color: chartTextColor(), font: { size: 11 }, callback: (v) => v + 'd' }, grid: { color: chartGridColor() }, beginAtZero: true },
          y: { stacked: true, ticks: { color: chartTextColor(), font: { size: 12, weight: '500' } }, grid: { display: false } },
        },
      },
    });
  }

  // ============================================================================
  // TASKS VIEW
  // ============================================================================

  function renderTasks() {
    const schedule = computeSchedule();
    const vc = document.getElementById('view-container');
    const filtered = applyTaskFilters(state.tasks);

    vc.innerHTML = `
      <div class="fade-in">
        <div class="toolbar">
          <div class="toolbar-group" id="status-filters">
            <button class="filter-chip ${!state.filters.status ? 'active' : ''}" data-status="">Todos</button>
            ${STATUSES.map((s) => `<button class="filter-chip ${state.filters.status === s ? 'active' : ''}" data-status="${escapeHtml(s)}"><span class="badge-dot" style="background:${statusDotColor(s)}"></span>${escapeHtml(s)}</button>`).join('')}
          </div>
          <div class="toolbar-spacer"></div>
          <div class="toolbar-group" id="special-filters">
            <button class="filter-chip ${state.filters.special === 'foundation' ? 'active' : ''}" data-special="foundation"><i data-lucide="gem"></i>Foundation</button>
            <button class="filter-chip ${state.filters.special === 'critical' ? 'active' : ''}" data-special="critical"><i data-lucide="flame"></i>Críticas</button>
            <button class="filter-chip ${state.filters.special === 'blocked' ? 'active' : ''}" data-special="blocked"><i data-lucide="octagon-alert"></i>Bloqueadas</button>
          </div>
          <div class="view-toggle">
            <button class="${state.taskView === 'list' ? 'active' : ''}" data-view="list"><i data-lucide="list"></i>Lista</button>
            <button class="${state.taskView === 'kanban' ? 'active' : ''}" data-view="kanban"><i data-lucide="kanban"></i>Kanban</button>
          </div>
        </div>

        ${state.filters.feature ? `
          <div class="flex-row gap-2 mb-3">
            <span class="text-xs text-muted">Feature:</span>
            <span class="filter-chip active" id="clear-group-filter">${escapeHtml(getFeature(state.filters.feature)?.name || '')} <i data-lucide="x" style="width:12px;height:12px"></i></span>
          </div>` : ''}

        ${filtered.length === 0
          ? emptyState('inbox', 'Nenhuma tarefa encontrada', 'Ajuste os filtros ou crie uma nova tarefa para começar.')
          : (state.taskView === 'list' ? renderTaskList(filtered, schedule) : renderKanban(filtered, schedule))
        }
      </div>
    `;

    vc.querySelectorAll('#status-filters .filter-chip').forEach((el) => {
      el.addEventListener('click', () => {
        const s = el.dataset.status;
        state.filters.status = s || null;
        renderTasks();
      });
    });
    vc.querySelectorAll('#special-filters .filter-chip').forEach((el) => {
      el.addEventListener('click', () => {
        const s = el.dataset.special;
        state.filters.special = state.filters.special === s ? null : s;
        renderTasks();
      });
    });
    vc.querySelectorAll('.view-toggle button').forEach((el) => {
      el.addEventListener('click', () => {
        state.taskView = el.dataset.view;
        persistState();
        renderTasks();
      });
    });
    const clearGroup = vc.querySelector('#clear-group-filter');
    if (clearGroup) clearGroup.addEventListener('click', () => {
      state.filters.feature = null;
      renderTasks();
    });

    attachTaskListHandlers(vc, schedule);
  }

  function statusDotColor(s) {
    return ({
      'Pendente': '#94a3b8',
      'Em andamento': '#3b82f6',
      'Em teste': '#a855f7',
      'Bloqueado': '#ef4444',
      'Finalizado': '#10b981',
    })[s] || '#94a3b8';
  }

  function applyTaskFilters(tasks) {
    let result = tasks.slice();
    const f = state.filters;
    if (f.search) {
      const q = f.search.toLowerCase();
      result = result.filter((t) =>
        (t.title || '').toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q) ||
        (t.id || '').toLowerCase().includes(q)
      );
    }
    if (f.status) result = result.filter((t) => t.status === f.status);
    if (f.feature) result = result.filter((t) => t.featureId === f.feature);
    if (f.priority) result = result.filter((t) => t.priority === f.priority);
    if (f.special === 'foundation') result = result.filter((t) => t.foundationTask);
    if (f.special === 'critical') result = result.filter((t) => t.criticalTask);
    if (f.special === 'blocked') result = result.filter((t) => t.status === 'Bloqueado');
    result.sort((a, b) => (a.executionOrder || 0) - (b.executionOrder || 0));
    return result;
  }

  function renderTaskList(tasks, schedule) {
    return `<div class="task-list" id="task-list">
      ${tasks.map((t) => taskRow(t, schedule.get(t.id))).join('')}
    </div>`;
  }

  function taskRow(t, sch) {
    const g = getFeature(t.featureId);
    const depCount = (t.dependencies || []).length;
    const devs = (t.assignedDeveloperIds || []).map((did) => state.developers.find((x) => x.id === did)).filter(Boolean);
    return `
      <div class="task-row ${t.criticalTask ? 'is-critical' : ''} ${t.status === 'Bloqueado' ? 'is-blocked' : ''}" data-task-id="${t.id}" data-order="${t.executionOrder}">
        <span class="task-drag-handle" data-drag><i data-lucide="grip-vertical"></i></span>
        <div class="task-group-marker" style="--group-color:${g ? g.color : '#7c5cff'}"></div>
        <div class="task-main">
          <div class="task-title">
            <span>${escapeHtml(t.title)}</span>
            ${t.foundationTask ? '<span class="badge badge-foundation"><i data-lucide="gem" style="width:10px;height:10px"></i>Foundation</span>' : ''}
            ${t.criticalTask ? '<span class="badge badge-critical"><i data-lucide="flame" style="width:10px;height:10px"></i>Crítica</span>' : ''}
          </div>
          <div class="task-meta">
            <span class="task-id">${escapeHtml(t.id)}</span>
            <span class="task-meta-item"><i data-lucide="folder"></i>${g ? escapeHtml(g.name) : 'Sem feature'}</span>
            <span class="task-meta-item"><i data-lucide="clock"></i>${t.estimateDays}d est.</span>
            ${devs.length ? `<span class="task-meta-item"><i data-lucide="user"></i>${devs.map((d) => escapeHtml(d.name.split(' ')[0])).join(', ')}</span>` : '<span class="task-meta-item" style="color:var(--text-faint);"><i data-lucide="user-x"></i>Sem dev</span>'}
            ${sch ? `<span class="task-meta-item"><i data-lucide="calendar-range"></i>${sch.start.format('DD/MM')} → ${sch.end.format('DD/MM')}</span>` : ''}
            ${depCount ? `<span class="task-deps-count"><i data-lucide="link" style="width:11px;height:11px"></i>${depCount}</span>` : ''}
          </div>
        </div>
        <div class="task-row-avatars">
          ${devs.slice(0, 3).map((d) => `<span class="avatar sm" title="${escapeHtml(d.name)}" style="--avatar-color:${d.color || '#7c5cff'}">${initials(d.name)}</span>`).join('')}
          ${devs.length > 3 ? `<span class="avatar sm" style="background:var(--bg-elevated);color:var(--text-secondary);">+${devs.length - 3}</span>` : ''}
        </div>
        <span class="badge ${priorityClass(t.priority)}">${escapeHtml(t.priority)}</span>
        <span class="badge ${statusClass(t.status)}"><span class="badge-dot"></span>${escapeHtml(t.status)}</span>
        <div class="task-actions">
          <button class="task-action" data-action="edit" title="Editar"><i data-lucide="pencil"></i></button>
          <button class="task-action" data-action="duplicate" title="Duplicar"><i data-lucide="copy"></i></button>
          <button class="task-action" data-action="delete" title="Excluir"><i data-lucide="trash-2"></i></button>
        </div>
      </div>
    `;
  }

  function renderKanban(tasks, schedule) {
    const cols = STATUSES.map((s) => {
      const colTasks = tasks.filter((t) => t.status === s);
      return `
        <div class="kanban-column" data-status="${escapeHtml(s)}">
          <div class="kanban-column-header">
            <span class="badge-dot" style="background:${statusDotColor(s)}"></span>
            <span class="kanban-column-title">${escapeHtml(s)}</span>
            <span class="kanban-column-count">${colTasks.length}</span>
          </div>
          <div class="kanban-list" data-kanban-list="${escapeHtml(s)}">
            ${colTasks.map((t) => kanbanCard(t, schedule.get(t.id))).join('')}
          </div>
        </div>
      `;
    }).join('');
    return `<div class="kanban-board">${cols}</div>`;
  }

  function kanbanCard(t, sch) {
    const g = getFeature(t.featureId);
    const devs = (t.assignedDeveloperIds || []).map((did) => state.developers.find((x) => x.id === did)).filter(Boolean);
    return `
      <div class="kanban-card" data-task-id="${t.id}" style="--group-color:${g ? g.color : '#7c5cff'}">
        <div class="kanban-card-title">${escapeHtml(t.title)}</div>
        <div class="kanban-card-meta">
          ${g ? `<span class="badge" style="background:${g.color}22;color:${g.color};border-color:${g.color}44;">${escapeHtml(g.name)}</span>` : ''}
          ${t.foundationTask ? '<span class="badge badge-foundation"><i data-lucide="gem" style="width:9px;height:9px"></i>Foundation</span>' : ''}
          ${t.criticalTask ? '<span class="badge badge-critical"><i data-lucide="flame" style="width:9px;height:9px"></i>Crítica</span>' : ''}
        </div>
        <div class="kanban-card-footer">
          <span><i data-lucide="clock" style="width:11px;height:11px"></i> ${t.estimateDays}d</span>
          ${sch ? `<span>${sch.start.format('DD/MM')} → ${sch.end.format('DD/MM')}</span>` : ''}
        </div>
        ${devs.length ? `
          <div class="task-row-avatars" style="margin-top:8px;">
            ${devs.slice(0, 4).map((d) => `<span class="avatar sm" title="${escapeHtml(d.name)}" style="--avatar-color:${d.color || '#7c5cff'}">${initials(d.name)}</span>`).join('')}
            ${devs.length > 4 ? `<span class="avatar sm" style="background:var(--bg-elevated);color:var(--text-secondary);">+${devs.length - 4}</span>` : ''}
          </div>
        ` : ''}
      </div>
    `;
  }

  function attachTaskListHandlers(vc, schedule) {
    if (state.taskView === 'list') {
      const list = vc.querySelector('#task-list');
      if (list) {
        new Sortable(list, {
          handle: '[data-drag]',
          animation: 220,
          ghostClass: 'sortable-ghost',
          dragClass: 'sortable-drag',
          onEnd: () => {
            const ids = Array.from(list.querySelectorAll('.task-row')).map((el) => el.dataset.taskId);
            ids.forEach((id, i) => {
              const t = getTask(id);
              if (t) t.executionOrder = i + 1;
            });
            persistState();
            renderTasks();
            toast('Ordem atualizada', 'success');
          },
        });
      }
    } else {
      vc.querySelectorAll('[data-kanban-list]').forEach((list) => {
        new Sortable(list, {
          group: 'kanban',
          animation: 220,
          ghostClass: 'sortable-ghost',
          onEnd: (evt) => {
            const taskId = evt.item.dataset.taskId;
            const newStatus = evt.to.dataset.kanbanList;
            const t = getTask(taskId);
            if (t && t.status !== newStatus) {
              t.status = newStatus;
              t.updatedAt = new Date().toISOString();
              persistState();
              toast(`"${t.title}" movida para ${newStatus}`, 'success');
              renderTasks();
              updateSidebarBadges();
            }
          },
        });
      });
    }

    vc.querySelectorAll('.task-row, .kanban-card').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-action]') || e.target.closest('[data-drag]')) return;
        openTaskForm(el.dataset.taskId);
      });
    });

    vc.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const taskId = btn.closest('[data-task-id]').dataset.taskId;
        const action = btn.dataset.action;
        const t = getTask(taskId);
        if (!t) return;
        if (action === 'edit') openTaskForm(taskId);
        else if (action === 'duplicate') duplicateTask(taskId);
        else if (action === 'delete') {
          confirmDialog(
            'Excluir tarefa?',
            `Tem certeza que deseja excluir "${t.title}"? Esta ação não pode ser desfeita.`,
            () => { deleteTask(taskId); toast('Tarefa excluída', 'success'); }
          );
        }
      });
    });
  }

  // ============================================================================
  // TIMELINE / GANTT VIEW
  // ============================================================================

  function renderTimeline() {
    const schedule = computeSchedule();
    const vc = document.getElementById('view-container');

    if (!state.tasks.length) {
      vc.innerHTML = `<div class="fade-in">${emptyState('gantt-chart-square', 'Sem tarefas para exibir', 'Cadastre tarefas para visualizar o roadmap completo.')}</div>`;
      return;
    }

    const dayWidthByZoom = { day: 56, week: 24, month: 10, quarter: 5 };
    const dayWidth = dayWidthByZoom[state.timelineZoom] || 24;
    const rowHeight = 40;

    let minD, maxD;
    schedule.forEach((s) => {
      if (!minD || s.start.isBefore(minD)) minD = s.start;
      if (!maxD || s.end.isAfter(maxD)) maxD = s.end;
    });
    if (!minD) minD = dayjs(state.settings.projectStartDate);
    if (!maxD) maxD = minD.add(30, 'day');

    minD = minD.startOf('week');
    maxD = maxD.endOf('week').add(7, 'day');
    const totalDays = maxD.diff(minD, 'day') + 1;
    const gridWidth = totalDays * dayWidth;

    // Timeline ordering: group by feature (in the order features appear in
    // state.features), then by executionOrder within each feature. Tasks
    // without a feature land at the bottom.
    const featureRank = new Map(state.features.map((f, i) => [f.id, i]));
    const sortedTasks = state.tasks.slice().sort((a, b) => {
      const ra = a.featureId ? (featureRank.get(a.featureId) ?? 9998) : 9999;
      const rb = b.featureId ? (featureRank.get(b.featureId) ?? 9998) : 9999;
      if (ra !== rb) return ra - rb;
      return (a.executionOrder || 0) - (b.executionOrder || 0);
    });

    const statusCounts = STATUSES.map((s) => ({
      status: s,
      count: state.tasks.filter((t) => t.status === s).length,
      color: statusDotColor(s),
    }));
    const totalTasks = state.tasks.length;
    const doneCount = statusCounts.find((s) => s.status === 'Finalizado').count;
    const donePct = totalTasks ? Math.round((doneCount / totalTasks) * 100) : 0;
    const nowFmt = dayjs().format('DD/MM/YYYY · HH:mm');

    // Project end = latest end date across all scheduled, non-completed tasks.
    // Fallback to overall max if everything is already finished.
    let projectEnd = null;
    let projectEndOpen = null;
    schedule.forEach((sch, taskId) => {
      const tk = getTask(taskId);
      if (!projectEnd || sch.end.isAfter(projectEnd)) projectEnd = sch.end;
      if (tk && tk.status !== 'Finalizado') {
        if (!projectEndOpen || sch.end.isAfter(projectEndOpen)) projectEndOpen = sch.end;
      }
    });
    const projectEndShown = projectEndOpen || projectEnd;
    const daysToEnd = projectEndShown ? projectEndShown.diff(dayjs().startOf('day'), 'day') : null;

    vc.innerHTML = `
      <div class="timeline-summary fade-in" id="timeline-summary">
        <div class="timeline-summary-top">
          <div class="timeline-summary-title">
            <div class="timeline-summary-project">${escapeHtml(state.settings.projectName || 'Roadmap')}</div>
            <div class="timeline-summary-sub">
              <strong>${totalTasks}</strong> tarefa${totalTasks === 1 ? '' : 's'}
              · <strong>${donePct}%</strong> concluído
            </div>
          </div>
          <div class="timeline-summary-meta">
            ${projectEndShown ? `
              <div class="timeline-summary-end" title="Previsão de término do projeto">
                <i data-lucide="flag"></i>
                <div>
                  <div class="timeline-summary-end-label">Previsão de término</div>
                  <div class="timeline-summary-end-value">
                    ${projectEndShown.format('DD/MM/YYYY')}
                    ${daysToEnd != null ? `<span class="timeline-summary-end-delta">${daysToEnd >= 0 ? 'em ' + daysToEnd + 'd' : Math.abs(daysToEnd) + 'd atrasado'}</span>` : ''}
                  </div>
                </div>
              </div>
            ` : ''}
            <div class="timeline-summary-clock" id="timeline-clock">
              <i data-lucide="clock"></i>
              <span id="timeline-clock-text">${nowFmt}</span>
            </div>
          </div>
        </div>
        <div class="timeline-status-pills">
          ${statusCounts.map((s) => `
            <div class="status-pill" style="--pill-color:${s.color};">
              <span class="status-pill-dot"></span>
              <span class="status-pill-count">${s.count}</span>
              <span class="status-pill-label">${escapeHtml(s.status)}</span>
            </div>
          `).join('')}
        </div>
      </div>
      <div class="fade-in gantt-container">
        <div class="gantt-toolbar">
          <div class="gantt-zoom">
            ${['day', 'week', 'month', 'quarter'].map((z) => `
              <button class="${state.timelineZoom === z ? 'active' : ''}" data-zoom="${z}">${({day:'Dia',week:'Semana',month:'Mês',quarter:'Trimestre'})[z]}</button>
            `).join('')}
          </div>
          <button class="btn btn-secondary btn-sm" id="today-btn"><i data-lucide="locate-fixed"></i>Hoje</button>
          <div class="gantt-legend">
            <span class="gantt-legend-item"><span class="gantt-legend-swatch" style="background:linear-gradient(135deg,#7c5cff,#6d4ff0)"></span>Tarefa</span>
            <span class="gantt-legend-item"><span class="gantt-legend-swatch" style="background:linear-gradient(135deg,#64748b,#475569)"></span>Finalizada</span>
            <span class="gantt-legend-item"><span class="gantt-legend-swatch" style="background:repeating-linear-gradient(45deg,#ef4444,#ef4444 5px,rgba(0,0,0,0.3) 5px,rgba(0,0,0,0.3) 10px)"></span>Bloqueada</span>
            <span class="gantt-legend-item"><span class="gantt-legend-swatch" style="background:rgba(251,113,133,0.7);box-shadow:0 0 0 2px rgba(251,113,133,0.3)"></span>Crítica</span>
            <span class="gantt-legend-item">★ Foundation</span>
          </div>
        </div>
        <div class="gantt-body">
          <div class="gantt-sidebar" id="gantt-sidebar">
            <div class="gantt-sidebar-header">Tarefas</div>
            ${sortedTasks.map((t) => {
              const g = getFeature(t.featureId);
              const devs = (t.assignedDeveloperIds || []).map((did) => state.developers.find((x) => x.id === did)).filter(Boolean);
              const isDone = t.status === 'Finalizado';
              return `
                <div class="gantt-sidebar-row ${isDone ? 'done' : ''}" data-task-id="${t.id}">
                  <div class="gantt-sidebar-row-group" style="--group-color:${g ? g.color : '#7c5cff'}"></div>
                  <div class="gantt-sidebar-row-title">
                    ${isDone ? '<i data-lucide="check-circle-2" class="gantt-sidebar-row-check" style="width:13px;height:13px;"></i>' : ''}
                    ${t.foundationTask ? '<i data-lucide="gem" style="width:11px;height:11px;color:#c4b5fd"></i>' : ''}
                    ${t.criticalTask && !isDone ? '<i data-lucide="flame" style="width:11px;height:11px;color:#fda4af"></i>' : ''}
                    <span class="gantt-sidebar-row-title-text" style="overflow:hidden;text-overflow:ellipsis;flex:1;">${escapeHtml(t.title)}</span>
                  </div>
                  <div class="gantt-row-avatars">
                    ${devs.slice(0, 3).map((d) => `<span class="avatar sm" title="${escapeHtml(d.name)}" style="--avatar-color:${d.color || '#7c5cff'}">${initials(d.name)}</span>`).join('')}
                    ${devs.length > 3 ? `<span class="avatar sm" style="--avatar-color:#6b6e7c;background:var(--bg-elevated);color:var(--text-secondary);">+${devs.length - 3}</span>` : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
          <div class="gantt-scroll" id="gantt-scroll">
            <div class="gantt-grid" id="gantt-grid" style="width:${gridWidth}px;">
              ${renderGanttHeader(minD, maxD, dayWidth)}
              <div class="gantt-rows" id="gantt-rows" style="position:relative; width:${gridWidth}px;">
                ${renderGanttDayBg(minD, totalDays, dayWidth, sortedTasks.length, rowHeight)}
                ${renderGanttRows(sortedTasks, schedule, minD, dayWidth, rowHeight)}
                ${renderGanttDeps(sortedTasks, schedule, minD, dayWidth, rowHeight)}
                ${renderTodayLine(minD, maxD, dayWidth)}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    // Live-update the timestamp every 30 s so an open screen always shows the
    // current time when the user grabs a screenshot. The interval self-clears
    // once the element is gone (navigation to another view).
    if (state.clockTimer) clearInterval(state.clockTimer);
    state.clockTimer = setInterval(() => {
      const el = document.getElementById('timeline-clock-text');
      if (!el) { clearInterval(state.clockTimer); state.clockTimer = null; return; }
      el.textContent = dayjs().format('DD/MM/YYYY · HH:mm');
    }, 30000);

    vc.querySelectorAll('[data-zoom]').forEach((b) => {
      b.addEventListener('click', () => {
        state.timelineZoom = b.dataset.zoom;
        persistState();
        renderTimeline();
      });
    });

    const sidebar = vc.querySelector('#gantt-sidebar');
    const scroll = vc.querySelector('#gantt-scroll');
    if (sidebar && scroll) {
      let syncing = false;
      sidebar.addEventListener('scroll', () => {
        if (syncing) return; syncing = true;
        scroll.scrollTop = sidebar.scrollTop;
        syncing = false;
      });
      scroll.addEventListener('scroll', () => {
        if (syncing) return; syncing = true;
        sidebar.scrollTop = scroll.scrollTop;
        syncing = false;
      });
    }

    vc.querySelector('#today-btn').addEventListener('click', () => {
      const today = dayjs();
      const offset = Math.max(0, today.diff(minD, 'day') * dayWidth - 120);
      vc.querySelector('#gantt-scroll').scrollTo({ left: offset, behavior: 'smooth' });
    });

    vc.querySelectorAll('.gantt-sidebar-row').forEach((row) => {
      row.addEventListener('click', () => openTaskForm(row.dataset.taskId));
    });
    vc.querySelectorAll('.gantt-bar').forEach((bar) => {
      bar.addEventListener('click', (e) => {
        e.stopPropagation();
        openTaskForm(bar.dataset.taskId);
      });
      bar.addEventListener('mouseenter', (e) => showBarTooltip(e, bar.dataset.taskId, schedule));
      bar.addEventListener('mousemove', (e) => positionTooltip(e));
      bar.addEventListener('mouseleave', () => hideTooltip());
    });

    // auto-scroll to today on first render
    const today = dayjs();
    if (today.isSameOrAfter(minD) && today.isSameOrBefore(maxD)) {
      const offset = Math.max(0, today.diff(minD, 'day') * dayWidth - 240);
      setTimeout(() => vc.querySelector('#gantt-scroll')?.scrollTo({ left: offset }), 50);
    }
  }

  function renderGanttHeader(minD, maxD, dayWidth) {
    const days = maxD.diff(minD, 'day') + 1;
    const compact = dayWidth < 22;
    const ultra = dayWidth < 8;

    // Top row: months (or quarters for ultra)
    let topCells = '';
    let cur = minD.clone();
    while (cur.isSameOrBefore(maxD, 'day')) {
      const monthStart = cur.startOf('month').isBefore(minD) ? minD : cur.startOf('month');
      const monthEnd = cur.endOf('month').isAfter(maxD) ? maxD : cur.endOf('month');
      const monthDays = monthEnd.diff(monthStart, 'day') + 1;
      const w = monthDays * dayWidth;
      const label = ultra ? cur.format('MMM/YY') : cur.format('MMM YYYY');
      topCells += `<div class="gantt-header-cell-top" style="width:${w}px;">${label}</div>`;
      cur = monthEnd.add(1, 'day');
    }

    // Bottom row: days or weeks
    let bottomCells = '';
    if (dayWidth >= 22) {
      // day labels
      cur = minD.clone();
      const today = dayjs();
      for (let i = 0; i < days; i++) {
        const isWeekend = !state.settings.workingDays.includes(cur.day());
        const isToday = cur.isSame(today, 'day');
        bottomCells += `<div class="gantt-header-cell-bottom ${isWeekend ? 'weekend' : ''} ${isToday ? 'today' : ''}" style="width:${dayWidth}px;">${cur.format('DD')}</div>`;
        cur = cur.add(1, 'day');
      }
    } else if (dayWidth >= 8) {
      // week labels every 7 days
      cur = minD.clone();
      while (cur.isSameOrBefore(maxD, 'day')) {
        const wkEnd = cur.add(6, 'day').isAfter(maxD) ? maxD : cur.add(6, 'day');
        const wkDays = wkEnd.diff(cur, 'day') + 1;
        bottomCells += `<div class="gantt-header-cell-bottom" style="width:${wkDays * dayWidth}px;">${cur.format('DD/MM')}</div>`;
        cur = wkEnd.add(1, 'day');
      }
    } else {
      // month labels in bottom
      cur = minD.clone();
      while (cur.isSameOrBefore(maxD, 'day')) {
        const monthStart = cur.startOf('month').isBefore(minD) ? minD : cur.startOf('month');
        const monthEnd = cur.endOf('month').isAfter(maxD) ? maxD : cur.endOf('month');
        const w = (monthEnd.diff(monthStart, 'day') + 1) * dayWidth;
        bottomCells += `<div class="gantt-header-cell-bottom" style="width:${w}px;">${cur.format('MMM')}</div>`;
        cur = monthEnd.add(1, 'day');
      }
    }

    return `
      <div class="gantt-header" style="width:${days * dayWidth}px;">
        <div class="gantt-header-top">${topCells}</div>
        <div class="gantt-header-bottom">${bottomCells}</div>
      </div>
    `;
  }

  function renderGanttDayBg(minD, totalDays, dayWidth, rowCount, rowHeight) {
    if (dayWidth < 8) return '';
    const today = dayjs();
    const workingDays = state.settings.workingDays;
    let cells = '';
    let cur = minD.clone();
    for (let i = 0; i < totalDays; i++) {
      const isWeekend = !workingDays.includes(cur.day());
      const isToday = cur.isSame(today, 'day');
      if (isWeekend || isToday) {
        // Mark the transition cells so we can draw stronger borders at the
        // working ↔ non-working boundary.
        const prevIsWorking = workingDays.includes(cur.subtract(1, 'day').day());
        const nextIsWorking = workingDays.includes(cur.add(1, 'day').day());
        const cls = [
          isWeekend ? 'weekend' : '',
          isToday ? 'today' : '',
          isWeekend && prevIsWorking ? 'weekend-start' : '',
          isWeekend && nextIsWorking ? 'weekend-end' : '',
        ].filter(Boolean).join(' ');
        cells += `<div class="gantt-day-col ${cls}" style="position:absolute; left:${i * dayWidth}px; top:0; bottom:0; width:${dayWidth}px;"></div>`;
      }
      cur = cur.add(1, 'day');
    }
    return cells;
  }

  function renderGanttRows(tasks, schedule, minD, dayWidth, rowHeight) {
    return tasks.map((t, i) => {
      const sch = schedule.get(t.id);
      if (!sch) return `<div class="gantt-row" style="height:${rowHeight}px;"></div>`;
      const startOffset = sch.start.diff(minD, 'day');
      const widthDays = sch.end.diff(sch.start, 'day') + 1;
      const left = startOffset * dayWidth;
      const w = Math.max(dayWidth * 0.6, widthDays * dayWidth - 2);
      const g = getFeature(t.featureId);
      const barColor = g ? g.color : '#7c5cff';
      const devs = (sch.devs || []).map((did) => state.developers.find((x) => x.id === did)).filter(Boolean);
      const devNames = devs.map((d) => d.name.split(' ')[0]).join(', ');

      const progressMap = { 'Pendente': 0, 'Em andamento': 50, 'Em teste': 80, 'Bloqueado': 30, 'Finalizado': 100 };
      const progress = progressMap[t.status] ?? 0;

      // Decide what fits in the bar based on width.
      let barContent = '';
      if (dayWidth >= 24 && w > 90) {
        barContent = `
          <span style="position:relative;z-index:1; overflow:hidden; text-overflow:ellipsis; flex:1; min-width:0;">${escapeHtml(t.title)}</span>
          ${devs.length ? `<span style="position:relative;z-index:1; font-size:10.5px; font-weight:500; opacity:0.92; margin-left:6px; flex-shrink:0;">${escapeHtml(devNames)}</span>` : ''}
        `;
      } else if (w > 50 && devs.length) {
        barContent = `<span style="position:relative;z-index:1; font-size:10.5px; font-weight:600;">${escapeHtml(devNames)}</span>`;
      } else if (dayWidth >= 24) {
        barContent = `<span style="position:relative;z-index:1;">${escapeHtml(t.title)}</span>`;
      }

      const hasConflict = (sch.conflicts || []).length > 0;
      const pinClass = sch.endForced ? 'pinned-end' : sch.startForced ? 'pinned-start' : '';
      const isDone = t.status === 'Finalizado';
      return `
        <div class="gantt-row" style="height:${rowHeight}px; position:relative;">
          <div
            class="gantt-bar ${sch.blocked ? 'blocked' : ''} ${t.criticalTask ? 'critical' : ''} ${t.foundationTask ? 'foundation' : ''} ${statusClass(t.status)} ${isDone ? 'finalizado' : ''} ${pinClass} ${hasConflict ? 'has-conflict' : ''}"
            data-task-id="${t.id}"
            style="left:${left}px; top:7px; width:${w}px; --bar-color:${barColor}; display:flex; align-items:center;"
          >
            ${dayWidth >= 8 && w > 40 && !isDone ? `<div class="gantt-bar-progress" style="width:${progress}%"></div>` : ''}
            ${isDone ? '<i data-lucide="check" class="gantt-bar-done-icon" style="width:13px;height:13px;"></i>' : ''}
            ${barContent}
            ${sch.endForced && w > 18 ? '<i data-lucide="pin" class="gantt-bar-pin" style="width:11px;height:11px;"></i>' : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  function renderGanttDeps(tasks, schedule, minD, dayWidth, rowHeight) {
    const totalDays = (function () {
      let maxD = null;
      schedule.forEach((s) => { if (!maxD || s.end.isAfter(maxD)) maxD = s.end; });
      if (!maxD) return 30;
      return maxD.diff(minD, 'day') + 30;
    })();
    const width = totalDays * dayWidth;
    const height = tasks.length * rowHeight;
    const taskIndex = new Map(tasks.map((t, i) => [t.id, i]));

    let paths = '';
    tasks.forEach((t, i) => {
      const sch = schedule.get(t.id);
      if (!sch) return;
      (t.dependencies || []).forEach((depId) => {
        const depSch = schedule.get(depId);
        const depIdx = taskIndex.get(depId);
        if (!depSch || depIdx == null) return;

        const x1 = (depSch.end.diff(minD, 'day') + 1) * dayWidth - 1;
        const y1 = depIdx * rowHeight + rowHeight / 2;
        const x2 = (sch.start.diff(minD, 'day')) * dayWidth + 1;
        const y2 = i * rowHeight + rowHeight / 2;

        const depTask = getTask(depId);
        const isCriticalEdge = t.criticalTask && depTask && depTask.criticalTask;

        // S-curve
        const dx = Math.max(12, Math.abs(x2 - x1) * 0.35);
        const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
        paths += `<path d="${d}" class="${isCriticalEdge ? 'critical' : ''}" marker-end="url(#${isCriticalEdge ? 'arrow-c' : 'arrow'})" />`;
      });
    });

    return `
      <svg class="gantt-deps" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="overflow:visible;">
        <defs>
          <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M 0 0 L 8 4 L 0 8 z" fill="rgba(148,163,184,0.7)"/>
          </marker>
          <marker id="arrow-c" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M 0 0 L 8 4 L 0 8 z" fill="rgba(251,113,133,0.85)"/>
          </marker>
        </defs>
        ${paths}
      </svg>
    `;
  }

  function renderTodayLine(minD, maxD, dayWidth) {
    const today = dayjs();
    if (!today.isSameOrAfter(minD) || !today.isSameOrBefore(maxD)) return '';
    const offset = today.diff(minD, 'day') * dayWidth;
    return `<div class="gantt-today-line" style="left:${offset}px;"></div>`;
  }

  function showBarTooltip(e, taskId, schedule) {
    const t = getTask(taskId);
    if (!t) return;
    const sch = schedule.get(taskId);
    const g = getFeature(t.featureId);
    hideTooltip();
    const tip = document.createElement('div');
    tip.className = 'tooltip';
    tip.id = '__tip';
    const devs = (sch?.devs || t.assignedDeveloperIds || []).map((did) => state.developers.find((x) => x.id === did)).filter(Boolean);
    const waitingDev = sch?.waitingDevId ? state.developers.find((x) => x.id === sch.waitingDevId) : null;
    const pinTag = sch?.endForced
      ? '<span style="margin-left:6px; color:#fcd34d;"><i data-lucide="pin" style="width:11px;height:11px;vertical-align:-1px;"></i> fim forçado</span>'
      : sch?.startForced ? '<span style="margin-left:6px; color:#93c5fd;"><i data-lucide="pin" style="width:11px;height:11px;vertical-align:-1px;"></i> início forçado</span>' : '';
    const conflictRows = (sch?.conflicts || []).map((c) => {
      if (c.type === 'dep') {
        const depTask = getTask(c.taskId);
        return `<div class="tooltip-row" style="color:#fda4af;"><span>⚠ Conflito dep.</span><strong>${depTask ? escapeHtml(depTask.title.slice(0, 22)) : c.taskId} termina ${c.until.format('DD/MM')}</strong></div>`;
      }
      if (c.type === 'dev') {
        const dev = state.developers.find((d) => d.id === c.devId);
        return `<div class="tooltip-row" style="color:#fda4af;"><span>⚠ Conflito dev</span><strong>${dev ? escapeHtml(dev.name.split(' ')[0]) : c.devId} livre ${c.until.format('DD/MM')}</strong></div>`;
      }
      return '';
    }).join('');
    tip.innerHTML = `
      <div class="tooltip-title">${escapeHtml(t.title)}${pinTag}</div>
      <div class="tooltip-row"><span>Feature</span><strong>${g ? escapeHtml(g.name) : '—'}</strong></div>
      <div class="tooltip-row"><span>Status</span><strong>${escapeHtml(t.status)}</strong></div>
      <div class="tooltip-row"><span>Prioridade</span><strong>${escapeHtml(t.priority)}</strong></div>
      <div class="tooltip-row"><span>Estimativa</span><strong>${t.estimateDays}d ${devs.length ? '/ ' + devs.length + ' dev' + (devs.length > 1 ? 's' : '') : ''}</strong></div>
      ${devs.length ? `<div class="tooltip-row"><span>Devs</span><strong>${devs.map((d) => escapeHtml(d.name.split(' ')[0])).join(', ')}</strong></div>` : ''}
      ${sch ? `<div class="tooltip-row"><span>Início</span><strong>${sch.start.format('DD/MM/YYYY')}${sch.endForced ? ' (auto)' : sch.startForced ? ' (forçado)' : ''}</strong></div>` : ''}
      ${sch ? `<div class="tooltip-row"><span>Fim</span><strong>${sch.end.format('DD/MM/YYYY')}${sch.endForced ? ' (forçado)' : ' (auto)'}</strong></div>` : ''}
      ${sch ? `<div class="tooltip-row"><span>Duração</span><strong>${sch.duration} dias úteis</strong></div>` : ''}
      ${waitingDev ? `<div class="tooltip-row" style="color:#fcd34d;"><span>Aguardando</span><strong>${escapeHtml(waitingDev.name.split(' ')[0])} estar livre</strong></div>` : ''}
      ${conflictRows}
      ${t.dependencies?.length ? `<div class="tooltip-row"><span>Deps</span><strong>${t.dependencies.length}</strong></div>` : ''}
      ${t.description ? `<div class="tooltip-desc">${escapeHtml(t.description)}</div>` : ''}
    `;
    document.body.appendChild(tip);
    positionTooltip(e);
  }

  function positionTooltip(e) {
    const tip = document.getElementById('__tip');
    if (!tip) return;
    const r = tip.getBoundingClientRect();
    let x = e.clientX + 14;
    let y = e.clientY + 14;
    if (x + r.width > window.innerWidth - 8) x = e.clientX - r.width - 14;
    if (y + r.height > window.innerHeight - 8) y = e.clientY - r.height - 14;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }

  function hideTooltip() {
    const t = document.getElementById('__tip');
    if (t) t.remove();
  }

  // ============================================================================
  // CAPACITY VIEW
  // ============================================================================

  function renderCapacity() {
    const schedule = computeSchedule();
    const capacity = computeCapacity(schedule);
    const vc = document.getElementById('view-container');
    const weeks = Array.from(capacity.values());

    const overloaded = weeks.filter((w) => w.capacity > 0 && w.demand > w.capacity);
    const totalCap = weeks.reduce((acc, w) => acc + w.capacity, 0);
    const totalDemand = weeks.reduce((acc, w) => acc + w.demand, 0);
    const avgUtil = weeks.length ? weeks.reduce((acc, w) => acc + (w.capacity ? w.demand / w.capacity : 0), 0) / weeks.length : 0;

    vc.innerHTML = `
      <div class="fade-in">
        <div class="stat-grid">
          ${statCard({ label: 'Capacidade total', value: totalCap.toFixed(0), sub: 'pessoa-dias', icon: 'battery-charging', color: '#22d3ee' })}
          ${statCard({ label: 'Demanda total', value: totalDemand.toFixed(0), sub: 'pessoa-dias', icon: 'trending-up', color: '#7c5cff' })}
          ${statCard({ label: 'Utilização média', value: Math.round(avgUtil * 100) + '%', sub: weeks.length + ' semanas', icon: 'activity', color: '#10b981' })}
          ${statCard({ label: 'Semanas sobrecarregadas', value: overloaded.length, sub: 'demanda > capacidade', icon: 'triangle-alert', color: '#fb7185' })}
        </div>

        <div class="card mb-4" style="padding: 22px;">
          <div class="flex-row gap-3 mb-3">
            <div class="card-title">Utilização semanal</div>
          </div>
          <div class="chart-container"><canvas id="chart-util"></canvas></div>
        </div>

        <div class="card mb-4" style="padding: 22px;">
          <div class="card-title mb-3">Mapa de capacidade</div>
          <div class="capacity-grid">
            ${weeks.length ? weeks.map((w) => {
              const u = w.capacity ? w.demand / w.capacity : 0;
              const pct = Math.round(u * 100);
              let cls = 'capacity-good';
              if (u > 1) cls = 'capacity-over';
              else if (u > 0.85) cls = 'capacity-high';
              else if (u < 0.4) cls = 'capacity-low';
              return `
                <div class="capacity-week ${u > 1 ? 'over-cap' : ''}">
                  <div class="capacity-week-label">${w.weekStart.format('DD/MM')}</div>
                  <div class="capacity-week-pct">${pct}<span style="font-size:13px;color:var(--text-muted);font-weight:600;">%</span></div>
                  <div class="capacity-week-bar"><div class="capacity-week-bar-fill ${cls}" style="width:${Math.min(100, pct)}%"></div></div>
                  <div class="capacity-week-detail">${w.demand.toFixed(1)} / ${w.capacity.toFixed(1)} dias</div>
                </div>`;
            }).join('') : emptyState('bar-chart-3', 'Sem dados de capacidade', 'Cadastre tarefas e devs.')}
          </div>
        </div>

        ${overloaded.length ? `
          <div class="card" style="padding: 22px;">
            <div class="card-title mb-3"><i data-lucide="triangle-alert" style="width:14px;height:14px;color:#fda4af;vertical-align:middle"></i> Semanas sobrecarregadas</div>
            <div class="task-list">
              ${overloaded.map((w) => `
                <div class="task-row" style="cursor:default;">
                  <div></div>
                  <div class="task-group-marker" style="--group-color:#fb7185"></div>
                  <div class="task-main">
                    <div class="task-title"><span>Semana de ${w.weekStart.format('DD/MM/YYYY')}</span></div>
                    <div class="task-meta">
                      <span class="task-meta-item"><i data-lucide="users"></i>${w.demand.toFixed(1)} pessoa-dias demandados</span>
                      <span class="task-meta-item"><i data-lucide="battery"></i>${w.capacity.toFixed(1)} pessoa-dias disponíveis</span>
                      <span class="task-meta-item"><i data-lucide="layers"></i>${w.tasks.length} tarefas concorrentes</span>
                    </div>
                  </div>
                  <span class="badge badge-critical">${Math.round((w.demand / w.capacity) * 100)}%</span>
                  <div></div>
                  <div></div>
                  <div></div>
                </div>`).join('')}
            </div>
          </div>` : ''}
      </div>
    `;

    renderUtilChart(weeks);
  }

  function renderUtilChart(weeks) {
    const ctx = document.getElementById('chart-util');
    if (!ctx) return;
    const labels = weeks.map((w) => w.weekStart.format('DD/MM'));
    const data = weeks.map((w) => w.capacity ? +(w.demand / w.capacity * 100).toFixed(1) : 0);
    const colors = data.map((v) => {
      if (v > 100) return 'rgba(251,113,133,0.8)';
      if (v > 85) return 'rgba(245,158,11,0.8)';
      if (v < 40) return 'rgba(34,211,238,0.6)';
      return 'rgba(16,185,129,0.7)';
    });

    state.chartInstances.util = new Chart(ctx, {
      type: 'bar',
      data: { labels, datasets: [{ label: 'Utilização %', data, backgroundColor: colors, borderRadius: 5 }] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { backgroundColor: 'rgba(28,28,46,0.96)', borderColor: 'rgba(255,255,255,0.08)', borderWidth: 1, padding: 10, titleColor: '#ecedf2', bodyColor: '#a5a8b8' },
        },
        scales: {
          x: { ticks: { color: chartTextColor(), font: { size: 11 } }, grid: { display: false } },
          y: { ticks: { color: chartTextColor(), font: { size: 11 }, callback: (v) => v + '%' }, grid: { color: chartGridColor() }, beginAtZero: true, suggestedMax: 120 },
        },
      },
    });
  }

  // ============================================================================
  // SQUAD VIEW
  // ============================================================================

  function renderSquad() {
    const vc = document.getElementById('view-container');
    const totalCap = state.developers.filter((d) => d.active).reduce((acc, d) => {
      const days = (d.availableWeekDays || []).filter((w) => state.settings.workingDays.includes(w)).length;
      return acc + days * (d.workloadPercentage / 100) * state.settings.workingHoursPerDay;
    }, 0);

    vc.innerHTML = `
      <div class="fade-in">
        <div class="stat-grid">
          ${statCard({ label: 'Devs no time', value: state.developers.length, sub: state.developers.filter((d) => d.active).length + ' ativos', icon: 'users', color: '#7c5cff' })}
          ${statCard({ label: 'Capacidade semanal', value: totalCap.toFixed(0) + 'h', sub: (totalCap / state.settings.workingHoursPerDay).toFixed(1) + ' dias-pessoa', icon: 'battery-charging', color: '#22d3ee' })}
          ${statCard({ label: 'Sêniores', value: state.developers.filter((d) => d.seniority === 'Senior' || d.seniority === 'Tech Lead').length, icon: 'star', color: '#f59e0b' })}
          ${statCard({ label: 'Part-time', value: state.developers.filter((d) => d.workloadPercentage < 100).length, icon: 'clock', color: '#fb7185' })}
        </div>

        ${state.developers.length ? `
          <div class="entity-grid">
            ${state.developers.map((d) => devCard(d)).join('')}
          </div>` : emptyState('users-round', 'Sem desenvolvedores', 'Adicione devs à squad para calcular capacidade.')}
      </div>
    `;

    vc.querySelectorAll('.dev-card').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-action]')) return;
        openDevForm(el.dataset.devId);
      });
    });
    vc.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.closest('[data-dev-id]').dataset.devId;
        const action = btn.dataset.action;
        const dev = getDev(id);
        if (!dev) return;
        if (action === 'edit') openDevForm(id);
        else if (action === 'delete') {
          confirmDialog('Excluir desenvolvedor?', `Tem certeza que deseja remover "${dev.name}"?`, () => {
            state.developers = state.developers.filter((d) => d.id !== id);
            persistState();
            toast('Desenvolvedor removido', 'success');
            renderSquad();
            updateSidebarBadges();
          });
        }
      });
    });
  }

  function devCard(d) {
    const tasks = state.tasks.filter((t) => (t.parallelDevelopers || 1) > 0);
    const days = (d.availableWeekDays || []).filter((w) => state.settings.workingDays.includes(w)).length;
    return `
      <div class="dev-card ${!d.active ? 'inactive' : ''}" data-dev-id="${d.id}">
        <div class="dev-card-header">
          <div class="avatar" style="--avatar-color:${d.color || '#7c5cff'}">${initials(d.name)}</div>
          <div style="flex:1; min-width:0;">
            <div class="dev-name">${escapeHtml(d.name)}</div>
            <div class="dev-meta">
              <span>${escapeHtml(d.seniority || '—')}</span>
              <span>·</span>
              <span>${escapeHtml(d.role || '—')}</span>
              ${!d.active ? '<span>·</span><span style="color:#fda4af">Inativo</span>' : ''}
            </div>
          </div>
          <div class="task-actions" style="opacity:1;">
            <button class="task-action" data-action="edit"><i data-lucide="pencil"></i></button>
            <button class="task-action" data-action="delete"><i data-lucide="trash-2"></i></button>
          </div>
        </div>

        <div class="dev-stats">
          <div class="dev-stat">
            <div class="dev-stat-label">Carga</div>
            <div class="dev-stat-value">${d.workloadPercentage}%</div>
          </div>
          <div class="dev-stat">
            <div class="dev-stat-label">Capacidade</div>
            <div class="dev-stat-value">${d.weeklyCapacityHours}h</div>
          </div>
        </div>

        <div class="workload-bar"><div class="workload-bar-fill" style="width:${d.workloadPercentage}%"></div></div>

        <div class="weekdays-row">
          ${WEEKDAY_SHORT.map((w, i) => `
            <div class="weekday-chip ${(d.availableWeekDays || []).includes(i) ? 'active' : ''}" title="${WEEKDAY_LABEL[i]}">${w}</div>
          `).join('')}
        </div>
      </div>
    `;
  }

  // ============================================================================
  // FEATURES VIEW
  // ============================================================================

  function renderFeatures() {
    const vc = document.getElementById('view-container');
    const totalEstimate = state.tasks.reduce((acc, t) => acc + (t.estimateDays || 0), 0);
    const orphanTasks = state.tasks.filter((t) => !t.featureId).length;

    vc.innerHTML = `
      <div class="fade-in">
        <div class="stat-grid">
          ${statCard({ label: 'Features cadastradas', value: state.features.length, icon: 'layers', color: '#7c5cff' })}
          ${statCard({ label: 'Tarefas em features', value: state.tasks.filter((t) => t.featureId).length, sub: orphanTasks + ' sem feature', icon: 'folder-tree', color: '#22d3ee' })}
          ${statCard({ label: 'Maior feature', value: maxFeature().count + 'd', sub: maxFeature().name, icon: 'box', color: '#10b981' })}
          ${statCard({ label: 'Estimativa total', value: totalEstimate + 'd', sub: state.tasks.length + ' tarefas', icon: 'clock', color: '#f59e0b' })}
        </div>

        ${state.features.length ? `
          <div class="entity-grid">
            ${state.features.map((g) => featureCard(g)).join('')}
          </div>
        ` : emptyState('layers', 'Sem features', 'Crie features (unidades de entrega) para agrupar e estimar suas tarefas.')}
      </div>
    `;

    vc.querySelectorAll('.group-card').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-action]')) return;
        openFeatureForm(el.dataset.featureId);
      });
    });
    vc.querySelectorAll('[data-feature-id] [data-action]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.closest('[data-feature-id]').dataset.featureId;
        const action = btn.dataset.action;
        const g = getFeature(id);
        if (!g) return;
        if (action === 'edit') openFeatureForm(id);
        else if (action === 'view') {
          state.filters.feature = id;
          navigate('tasks');
        }
        else if (action === 'delete') {
          const dependent = state.tasks.filter((t) => t.featureId === id).length;
          confirmDialog(
            'Excluir feature?',
            `Tem certeza que deseja excluir "${g.name}"?${dependent ? ` ${dependent} tarefa(s) ficarão sem feature.` : ''}`,
            () => {
              state.features = state.features.filter((x) => x.id !== id);
              state.tasks.forEach((t) => { if (t.featureId === id) t.featureId = ''; });
              persistState();
              toast('Feature excluída', 'success');
              renderFeatures();
              updateSidebarBadges();
            }
          );
        }
      });
    });
  }

  function maxFeature() {
    if (!state.features.length) return { count: 0, name: '—' };
    const counts = state.features.map((g) => ({ g, d: computeFeatureEstimate(g.id) }));
    counts.sort((a, b) => b.d - a.d);
    return { count: counts[0].d, name: counts[0].g.name };
  }

  function featureCard(g) {
    const stats = computeFeatureStats(g.id);
    const progressColor = stats.pct >= 100 ? '#10b981' : stats.blocked ? '#fb7185' : g.color;

    return `
      <div class="group-card" data-feature-id="${g.id}" style="--group-color:${g.color}">
        <div style="display:flex; align-items:flex-start; gap:14px;">
          <div class="group-card-swatch"></div>
          <div style="flex:1; min-width:0;">
            <div class="group-card-name">${escapeHtml(g.name)}</div>
            <div class="group-card-desc">${escapeHtml(g.description || 'Sem descrição')}</div>
          </div>
          <div class="task-actions" style="opacity:1;">
            <button class="task-action" data-action="view" title="Ver tarefas"><i data-lucide="arrow-right"></i></button>
            <button class="task-action" data-action="edit" title="Editar"><i data-lucide="pencil"></i></button>
            <button class="task-action" data-action="delete" title="Excluir"><i data-lucide="trash-2"></i></button>
          </div>
        </div>

        <div style="display:flex; align-items:baseline; gap:10px; margin-top:14px;">
          <span style="font-size:34px; font-weight:800; color:var(--text-primary); letter-spacing:-0.02em; font-variant-numeric:tabular-nums; line-height:1;">${stats.estimateDays}</span>
          <span style="font-size:13px; font-weight:600; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.04em;">dias estimados</span>
          <span class="badge ${stats.blocked ? 'badge-critical' : ''}" style="margin-left:auto; ${!stats.blocked ? 'background: ' + g.color + '22; color: ' + g.color + '; border-color: ' + g.color + '44;' : ''}">
            <i data-lucide="${stats.blocked ? 'octagon-alert' : 'sigma'}" style="width:11px;height:11px;"></i>
            ${stats.blocked ? stats.blocked + ' bloq.' : 'auto-somada'}
          </span>
        </div>

        <div style="margin-top:12px;">
          <div class="flex-row gap-2 text-xs text-muted" style="justify-content:space-between; margin-bottom:6px;">
            <span>Progresso</span>
            <span><strong style="color:var(--text-primary);">${stats.pct}%</strong> · ${stats.doneDays}d / ${stats.estimateDays}d</span>
          </div>
          <div class="progress-bar"><div class="progress-bar-fill" style="width:${stats.pct}%; background:${progressColor};"></div></div>
        </div>

        <div class="group-card-stats">
          <div class="group-card-stat"><strong>${stats.total}</strong>Tarefas</div>
          <div class="group-card-stat"><strong>${stats.done}</strong>Concluídas</div>
          <div class="group-card-stat"><strong>${stats.inProgress}</strong>Em andamento</div>
        </div>
      </div>
    `;
  }

  // ============================================================================
  // SETTINGS VIEW
  // ============================================================================

  function renderSettings() {
    const s = state.settings;
    const vc = document.getElementById('view-container');

    vc.innerHTML = `
      <div class="fade-in" style="max-width:760px; margin:0 auto;">
        <div class="card" style="padding:28px;">
          <div class="card-title mb-4" style="font-size:15px;">Identidade do projeto</div>
          <div class="form-row">
            <label class="form-label">Nome do projeto</label>
            <input class="form-input" id="set-name" type="text" value="${escapeHtml(s.projectName)}">
          </div>
          <div class="form-grid">
            <div class="form-row">
              <label class="form-label">Data de início</label>
              <input class="form-input" id="set-start" type="date" value="${s.projectStartDate}">
            </div>
            <div class="form-row">
              <label class="form-label">Timezone</label>
              <input class="form-input" id="set-tz" type="text" value="${escapeHtml(s.timezone)}">
            </div>
          </div>
        </div>

        <div class="card mt-4" style="padding:28px;">
          <div class="card-title mb-4" style="font-size:15px;">Calendário de trabalho</div>
          <div class="form-row">
            <label class="form-label">Horas por dia útil</label>
            <input class="form-input" id="set-hours" type="number" min="1" max="24" step="0.5" value="${s.workingHoursPerDay}">
          </div>
          <div class="form-row">
            <label class="form-label">Dias úteis</label>
            <div class="weekdays-picker" id="set-weekdays">
              ${WEEKDAY_SHORT.map((w, i) => `
                <div class="weekday-pick ${s.workingDays.includes(i) ? 'active' : ''}" data-wd="${i}" title="${WEEKDAY_LABEL[i]}">${w}</div>
              `).join('')}
            </div>
          </div>
        </div>

        <div class="card mt-4" style="padding:28px;">
          <div class="card-title mb-4" style="font-size:15px;">Aparência</div>
          <div class="form-row">
            <label class="form-label">Tema</label>
            <div class="view-toggle" id="set-theme" style="width:fit-content;">
              <button class="${s.theme === 'dark' ? 'active' : ''}" data-theme="dark"><i data-lucide="moon"></i>Dark</button>
              <button class="${s.theme === 'light' ? 'active' : ''}" data-theme="light"><i data-lucide="sun"></i>Light</button>
            </div>
          </div>
        </div>

        <div class="card mt-4" style="padding:28px;">
          <div class="card-title mb-3" style="font-size:15px;">Atualizações</div>
          <p class="text-muted text-sm mb-3" style="margin-top:0;">
            Baixa a última versão do app diretamente do GitHub
            (<code style="background:var(--bg-overlay); padding:1px 6px; border-radius:4px; font-size:11.5px;">${escapeHtml(Updater.REPO)}</code>)
            e sobrescreve os arquivos da aplicação. Seus dados em <code>database/</code> não são afetados.
          </p>
          <div class="flex-row gap-2" style="flex-wrap:wrap;">
            <button class="btn btn-secondary" id="btn-app-update"><i data-lucide="download-cloud"></i>Atualizar aplicação</button>
            <a class="btn btn-ghost" href="https://github.com/${Updater.REPO}" target="_blank" rel="noopener"><i data-lucide="external-link"></i>Ver no GitHub</a>
          </div>
        </div>

        <div class="card mt-4" style="padding:28px;">
          <div class="card-title mb-3" style="font-size:15px;">Persistência em disco</div>
          ${Storage.supported() ? `
            <div style="background:var(--bg-elevated); border:1px solid var(--border-soft); border-radius:11px; padding:14px 16px; margin-bottom:14px; display:flex; align-items:center; gap:14px;">
              <div style="width:42px; height:42px; border-radius:10px; background:${Storage.isConnected ? 'rgba(16,185,129,0.16)' : 'rgba(124,92,255,0.14)'}; display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                <i data-lucide="${Storage.isConnected ? 'hard-drive-download' : 'hard-drive'}" style="width:20px;height:20px;color:${Storage.isConnected ? '#34d399' : '#a78bfa'};"></i>
              </div>
              <div style="flex:1; min-width:0;">
                <div style="font-weight:700; color:var(--text-primary); font-size:13.5px;">
                  ${Storage.isConnected ? `Conectado: <code style="background:var(--bg-overlay); padding:2px 7px; border-radius:5px; font-size:12px;">${escapeHtml(Storage.folderName)}/</code>` : (Storage.handle ? 'Permissão expirada — clique em "Reconectar"' : 'Sem pasta conectada')}
                </div>
                <div class="text-muted text-xs" style="margin-top:3px;">${Storage.isConnected ? 'Os JSONs são reescritos automaticamente a cada alteração.' : 'Conecte uma pasta para salvar settings/features/developers/tasks como JSON em disco.'}</div>
              </div>
            </div>
            <div class="flex-row gap-2" style="flex-wrap:wrap;">
              ${!Storage.isConnected
                ? `<button class="btn btn-primary" id="btn-storage-connect"><i data-lucide="folder-open"></i>${Storage.handle ? 'Reconectar pasta' : 'Conectar pasta de dados'}</button>`
                : `<button class="btn btn-secondary" id="btn-storage-save"><i data-lucide="save"></i>Salvar agora</button>
                   <button class="btn btn-secondary" id="btn-storage-reload"><i data-lucide="refresh-cw"></i>Recarregar do disco</button>
                   <button class="btn btn-secondary" id="btn-storage-change"><i data-lucide="folder-sync"></i>Alterar pasta</button>
                   <button class="btn btn-danger" id="btn-storage-disconnect"><i data-lucide="unplug"></i>Desconectar</button>`
              }
            </div>
          ` : `
            <div style="background:rgba(245,158,11,0.08); border:1px solid rgba(245,158,11,0.25); border-radius:11px; padding:14px 16px; display:flex; align-items:flex-start; gap:12px;">
              <i data-lucide="triangle-alert" style="width:18px;height:18px;color:#fcd34d; flex-shrink:0; margin-top:1px;"></i>
              <div>
                <div style="font-weight:700; color:var(--text-primary); font-size:13.5px;">Persistência em arquivo indisponível</div>
                <div class="text-muted text-xs" style="margin-top:3px;">Seu navegador não suporta a File System Access API. Use Chrome ou Edge, ou exporte/importe JSON manualmente abaixo.</div>
              </div>
            </div>
          `}
        </div>

        <div class="card mt-4" style="padding:28px;">
          <div class="card-title mb-4" style="font-size:15px;">Backup / portabilidade</div>
          <p class="text-muted text-sm mb-3" style="margin-top:0;">Exporte tudo em um único JSON para compartilhar com o time ou fazer backup, ou importe um JSON existente.</p>
          <div class="flex-row gap-2" style="flex-wrap:wrap;">
            <button class="btn btn-secondary" id="btn-export-data"><i data-lucide="download"></i>Exportar JSON único</button>
            <button class="btn btn-secondary" id="btn-import-data"><i data-lucide="upload"></i>Importar JSON único</button>
            <button class="btn btn-danger" id="btn-reset-data"><i data-lucide="rotate-ccw"></i>Restaurar padrão</button>
            <button class="btn btn-danger" id="btn-clear-data"><i data-lucide="trash-2"></i>Limpar tudo</button>
          </div>
        </div>

        <div class="flex-row gap-2 mt-4" style="justify-content:flex-end;">
          <button class="btn btn-primary" id="save-settings"><i data-lucide="save"></i>Salvar alterações</button>
        </div>
      </div>
    `;

    vc.querySelectorAll('[data-wd]').forEach((el) => {
      el.addEventListener('click', () => el.classList.toggle('active'));
    });
    vc.querySelectorAll('[data-theme]').forEach((b) => {
      b.addEventListener('click', () => {
        vc.querySelectorAll('[data-theme]').forEach((x) => x.classList.toggle('active', x === b));
        applyTheme(b.dataset.theme);
        state.settings.theme = b.dataset.theme;
        persistState();
      });
    });

    vc.querySelector('#save-settings').addEventListener('click', () => {
      const name = vc.querySelector('#set-name').value.trim();
      const start = vc.querySelector('#set-start').value;
      const tz = vc.querySelector('#set-tz').value.trim();
      const hours = parseFloat(vc.querySelector('#set-hours').value);
      const weekdays = Array.from(vc.querySelectorAll('[data-wd].active')).map((el) => +el.dataset.wd).sort();
      if (!name) return toast('Informe o nome do projeto', 'error');
      if (!start) return toast('Informe a data inicial', 'error');
      if (!weekdays.length) return toast('Selecione ao menos um dia útil', 'error');
      Object.assign(state.settings, {
        projectName: name,
        projectStartDate: start,
        timezone: tz || 'UTC',
        workingHoursPerDay: hours || 8,
        workingDays: weekdays,
      });
      persistState();
      updateSidebarBadges();
      toast('Configurações salvas', 'success');
      renderSettings();
    });

    const btnConnect = vc.querySelector('#btn-storage-connect');
    if (btnConnect) btnConnect.addEventListener('click', onStorageButtonClick);
    const btnSave = vc.querySelector('#btn-storage-save');
    if (btnSave) btnSave.addEventListener('click', async () => {
      const ok = await Storage.writeAll();
      if (ok) toast('Salvo em disco', 'success');
    });
    const btnReload = vc.querySelector('#btn-storage-reload');
    if (btnReload) btnReload.addEventListener('click', async () => {
      const disk = await Storage.readAll();
      if (disk) {
        applyDiskData(disk);
        render();
        toast('Recarregado do disco', 'success');
      }
    });
    const btnChange = vc.querySelector('#btn-storage-change');
    if (btnChange) btnChange.addEventListener('click', onChangeFolder);
    const btnDisconnect = vc.querySelector('#btn-storage-disconnect');
    if (btnDisconnect) btnDisconnect.addEventListener('click', () => {
      confirmDialog(
        'Desconectar pasta?',
        'Você precisará conectar outra pasta antes de fazer alterações. Os arquivos JSON em disco continuam intactos.',
        async () => {
          await Storage.disconnect();
          toast('Desconectado — conecte uma pasta para continuar', 'info', 4000);
          render();
        },
        { confirmLabel: 'Desconectar', danger: false }
      );
    });

    vc.querySelector('#btn-export-data').addEventListener('click', exportData);
    vc.querySelector('#btn-import-data').addEventListener('click', () => document.getElementById('import-file').click());

    const updBtn = vc.querySelector('#btn-app-update');
    if (updBtn) updBtn.addEventListener('click', openAppUpdateModal);
    vc.querySelector('#btn-reset-data').addEventListener('click', () => {
      confirmDialog('Restaurar dados padrão?', 'Todos os dados atuais serão substituídos pelos dados de exemplo.', () => {
        state.settings = { ...DEFAULT_SETTINGS };
        state.tasks = JSON.parse(JSON.stringify(DEFAULT_TASKS));
        state.developers = JSON.parse(JSON.stringify(DEFAULT_DEVS));
        state.features = JSON.parse(JSON.stringify(DEFAULT_FEATURES));
        persistState();
        applyTheme(state.settings.theme);
        render();
        toast('Dados restaurados', 'success');
      });
    });
    vc.querySelector('#btn-clear-data').addEventListener('click', () => {
      confirmDialog('Limpar tudo?', 'Todas as tarefas, devs e features serão excluídos. Esta ação é irreversível.', () => {
        state.tasks = [];
        state.developers = [];
        state.features = [];
        persistState();
        render();
        toast('Tudo limpo', 'success');
      });
    });
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const tg = document.getElementById('theme-toggle');
    if (tg) {
      // Lucide replaces <i> with <svg>, so we re-inject the placeholder to swap icons.
      tg.innerHTML = `<i data-lucide="${theme === 'dark' ? 'moon' : 'sun'}"></i>`;
    }
    refreshIcons();
  }

  // ============================================================================
  // TASK FORM
  // ============================================================================

  function openTaskForm(id = null) {
    const t = id ? getTask(id) : null;
    const isNew = !t;
    const data = t ? { ...t } : {
      id: uid('t'),
      title: '',
      description: '',
      estimateDays: 1,
      executionOrder: state.tasks.length + 1,
      status: 'Pendente',
      foundationTask: false,
      parallelDevelopers: 1,
      dependencies: [],
      assignedDeveloperIds: [],
      featureId: state.features[0]?.id || '',
      startDate: null,
      priority: 'Média',
      criticalTask: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    if (!Array.isArray(data.assignedDeveloperIds)) data.assignedDeveloperIds = [];

    const body = `
      <div class="form-row">
        <label class="form-label" for="task-title">Título <span class="form-label-hint">obrigatório</span></label>
        <input class="form-input" id="task-title" type="text" value="${escapeHtml(data.title)}" placeholder="Ex.: Integração de pagamento Stripe">
      </div>
      <div class="form-row">
        <label class="form-label">Descrição</label>
        <textarea class="form-textarea" id="task-desc" placeholder="Detalhes técnicos, critério de aceite...">${escapeHtml(data.description)}</textarea>
      </div>
      <div class="form-grid-3">
        <div class="form-row">
          <label class="form-label">Status</label>
          <select class="form-select" id="task-status">
            ${STATUSES.map((s) => `<option value="${escapeHtml(s)}" ${s === data.status ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <label class="form-label">Prioridade</label>
          <select class="form-select" id="task-priority">
            ${PRIORITIES.map((p) => `<option value="${escapeHtml(p)}" ${p === data.priority ? 'selected' : ''}>${escapeHtml(p)}</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <label class="form-label">Feature</label>
          <select class="form-select" id="task-feature">
            <option value="">— Sem feature —</option>
            ${state.features.map((g) => `<option value="${g.id}" ${g.id === data.featureId ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-grid-3">
        <div class="form-row">
          <label class="form-label">Estimativa (dias)</label>
          <input class="form-input" id="task-est" type="number" min="0.5" step="0.5" value="${data.estimateDays}">
        </div>
        <div class="form-row">
          <label class="form-label">Início forçado <span class="form-label-hint">opcional</span></label>
          <input class="form-input" id="task-start" type="date" value="${data.startDate || ''}">
        </div>
        <div class="form-row">
          <label class="form-label">Fim forçado <span class="form-label-hint">opcional</span></label>
          <input class="form-input" id="task-end" type="date" value="${data.endDate || ''}">
        </div>
      </div>
      <p class="text-muted text-xs" style="margin:-8px 0 14px;">
        Sem datas: o scheduler calcula início e fim a partir das dependências e disponibilidade dos devs.
        Com <strong>Início forçado</strong>: a tarefa não começa antes dessa data (o fim é auto-calculado).
        Com <strong>Fim forçado</strong>: o início é calculado <em>de trás pra frente</em> em dias úteis (tem prioridade sobre Início forçado).
      </p>
      <div class="form-row">
        <label class="form-label">
          Desenvolvedores alocados
          <span class="form-label-hint" id="dev-counter">${data.assignedDeveloperIds.length} selecionado(s) · duração efetiva: <strong id="dev-duration">${Math.max(1, Math.ceil((data.estimateDays || 1) / Math.max(1, data.assignedDeveloperIds.length || 1)))}d</strong></span>
        </label>
        <div class="dep-picker" id="task-devs-picker">
          ${state.developers.length === 0 ? '<p class="text-muted text-xs" style="padding:14px; text-align:center; margin:0;">Cadastre desenvolvedores no menu Squad antes de alocar.</p>' :
            state.developers.slice().sort((a, b) => a.name.localeCompare(b.name)).map((dev) => `
              <label class="dep-option ${!dev.active ? 'is-inactive' : ''}">
                <input type="checkbox" value="${dev.id}" ${data.assignedDeveloperIds.includes(dev.id) ? 'checked' : ''} ${!dev.active ? 'disabled' : ''}>
                <span class="avatar sm" style="--avatar-color:${dev.color || '#7c5cff'}">${initials(dev.name)}</span>
                <span style="flex:1;">
                  <span style="display:block; font-weight:600; color:var(--text-primary);">${escapeHtml(dev.name)}</span>
                  <span style="display:block; font-size:11px; color:var(--text-muted);">${escapeHtml(dev.seniority || '')} · ${escapeHtml(dev.role || '')} · ${dev.workloadPercentage}%${!dev.active ? ' · Inativo' : ''}</span>
                </span>
              </label>
            `).join('')}
        </div>
        <p class="text-muted text-xs" style="margin:6px 0 0;">A tarefa só inicia quando todos os devs alocados estiverem livres. Mais devs reduzem a duração proporcionalmente.</p>
      </div>
      <div class="form-grid">
        <div class="form-row">
          <label class="form-switch">
            <input type="checkbox" id="task-foundation" ${data.foundationTask ? 'checked' : ''}>
            <span class="switch-track"><span class="switch-thumb"></span></span>
            <span class="form-switch-label"><i data-lucide="gem" style="width:13px;height:13px;vertical-align:-2px"></i> Tarefa fundacional</span>
          </label>
          <p class="text-muted text-xs" style="margin:6px 0 0;">Destrava outras funcionalidades — recebe destaque visual.</p>
        </div>
        <div class="form-row">
          <label class="form-switch">
            <input type="checkbox" id="task-critical" ${data.criticalTask ? 'checked' : ''}>
            <span class="switch-track"><span class="switch-thumb"></span></span>
            <span class="form-switch-label"><i data-lucide="flame" style="width:13px;height:13px;vertical-align:-2px"></i> Tarefa crítica</span>
          </label>
          <p class="text-muted text-xs" style="margin:6px 0 0;">Atrasos bloqueiam o roadmap inteiro.</p>
        </div>
      </div>
      <div class="form-row">
        <label class="form-label">Dependências <span class="form-label-hint" id="dep-counter">${data.dependencies.length} selecionada(s)</span></label>
        <div class="dep-picker" id="task-deps">
          ${state.tasks.filter((tt) => tt.id !== data.id).sort((a, b) => (a.executionOrder || 0) - (b.executionOrder || 0)).map((tt) => {
            const g = getFeature(tt.featureId);
            return `
              <label class="dep-option">
                <input type="checkbox" value="${tt.id}" ${data.dependencies.includes(tt.id) ? 'checked' : ''}>
                <span class="dep-option-group" style="--group-color:${g ? g.color : '#7c5cff'}"></span>
                <span style="flex:1;">${escapeHtml(tt.title)}</span>
                <span class="task-id">${escapeHtml(tt.id)}</span>
              </label>
            `;
          }).join('')}
        </div>
      </div>
    `;

    const footer = `
      ${!isNew ? '<button class="btn btn-danger" id="task-delete"><i data-lucide="trash-2"></i>Excluir</button>' : ''}
      <button class="btn btn-ghost" data-close="1">Cancelar</button>
      <button class="btn btn-primary" id="task-save"><i data-lucide="${isNew ? 'plus' : 'save'}"></i>${isNew ? 'Criar tarefa' : 'Salvar'}</button>
    `;

    showModal(isNew ? 'Nova tarefa' : `Editar — ${escapeHtml(data.title)}`, body, {
      footerHtml: footer,
      onMount: (modal) => {
        modal.querySelector('#task-save').addEventListener('click', () => {
          const title = modal.querySelector('#task-title').value.trim();
          if (!title) return toast('Título é obrigatório', 'error');
          const deps = Array.from(modal.querySelectorAll('#task-deps input:checked')).map((c) => c.value);
          if (hasCycle(data.id, deps)) return toast('Dependências contém ciclo — impossível', 'error');
          const assignedDeveloperIds = Array.from(modal.querySelectorAll('#task-devs-picker input:checked')).map((c) => c.value);

          const updated = {
            ...data,
            title,
            description: modal.querySelector('#task-desc').value.trim(),
            status: modal.querySelector('#task-status').value,
            priority: modal.querySelector('#task-priority').value,
            featureId: modal.querySelector('#task-feature').value,
            estimateDays: parseFloat(modal.querySelector('#task-est').value) || 1,
            assignedDeveloperIds,
            parallelDevelopers: Math.max(1, assignedDeveloperIds.length),
            startDate: modal.querySelector('#task-start').value || null,
            endDate: modal.querySelector('#task-end').value || null,
            foundationTask: modal.querySelector('#task-foundation').checked,
            criticalTask: modal.querySelector('#task-critical').checked,
            dependencies: deps,
            updatedAt: new Date().toISOString(),
          };
          if (isNew) state.tasks.push(updated);
          else Object.assign(getTask(data.id), updated);
          persistState();
          closeModal();
          toast(isNew ? 'Tarefa criada' : 'Tarefa atualizada', 'success');
          render();
        });
        if (!isNew) {
          modal.querySelector('#task-delete').addEventListener('click', () => {
            closeModal();
            confirmDialog('Excluir tarefa?', `Tem certeza que deseja excluir "${data.title}"?`, () => {
              deleteTask(data.id);
              toast('Tarefa excluída', 'success');
            });
          });
        }

        const depWrap = modal.querySelector('#task-deps');
        const counter = modal.querySelector('#dep-counter');
        if (depWrap) depWrap.addEventListener('change', () => {
          const n = depWrap.querySelectorAll('input:checked').length;
          if (counter) counter.textContent = `${n} selecionada(s)`;
        });

        // Live preview: dev count + derived duration recompute whenever picks change.
        const devsWrap = modal.querySelector('#task-devs-picker');
        const devCounter = modal.querySelector('#dev-counter');
        const durationDisplay = modal.querySelector('#dev-duration');
        const estInput = modal.querySelector('#task-est');
        function refreshDevPreview() {
          const n = devsWrap ? devsWrap.querySelectorAll('input:checked').length : 0;
          const est = parseFloat(estInput.value) || 1;
          const dur = Math.max(1, Math.ceil(est / Math.max(1, n || 1)));
          if (devCounter) devCounter.innerHTML = `${n} selecionado(s) · duração efetiva: <strong id="dev-duration">${dur}d</strong>`;
        }
        if (devsWrap) devsWrap.addEventListener('change', refreshDevPreview);
        if (estInput) estInput.addEventListener('input', refreshDevPreview);
      },
    });
  }

  function hasCycle(taskId, newDeps) {
    // simulate adding deps and check for cycle via DFS
    const adj = new Map(state.tasks.map((t) => [t.id, [...(t.dependencies || [])]]));
    adj.set(taskId, newDeps);
    const WHITE = 0, GRAY = 1, BLACK = 2;
    const color = new Map();
    state.tasks.forEach((t) => color.set(t.id, WHITE));
    if (!color.has(taskId)) color.set(taskId, WHITE);

    function dfs(n) {
      color.set(n, GRAY);
      for (const d of adj.get(n) || []) {
        if (color.get(d) === GRAY) return true;
        if (color.get(d) === WHITE && dfs(d)) return true;
      }
      color.set(n, BLACK);
      return false;
    }
    return dfs(taskId);
  }

  function duplicateTask(id) {
    const t = getTask(id);
    if (!t) return;
    const copy = JSON.parse(JSON.stringify(t));
    copy.id = uid('t');
    copy.title = t.title + ' (cópia)';
    copy.status = 'Pendente';
    copy.executionOrder = state.tasks.length + 1;
    copy.createdAt = new Date().toISOString();
    copy.updatedAt = copy.createdAt;
    state.tasks.push(copy);
    persistState();
    toast('Tarefa duplicada', 'success');
    render();
  }

  function deleteTask(id) {
    state.tasks = state.tasks.filter((t) => t.id !== id);
    state.tasks.forEach((t) => {
      if ((t.dependencies || []).includes(id)) {
        t.dependencies = t.dependencies.filter((d) => d !== id);
      }
    });
    persistState();
    render();
  }

  // ============================================================================
  // DEVELOPER FORM
  // ============================================================================

  function openDevForm(id = null) {
    const d = id ? getDev(id) : null;
    const isNew = !d;
    const data = d ? { ...d } : {
      id: uid('d'),
      name: '',
      seniority: 'Pleno',
      role: 'Backend',
      active: true,
      availableWeekDays: [1, 2, 3, 4, 5],
      workloadPercentage: 100,
      weeklyCapacityHours: 40,
      color: GROUP_COLORS[Math.floor(Math.random() * GROUP_COLORS.length)],
    };

    const body = `
      <div class="form-grid">
        <div class="form-row">
          <label class="form-label">Nome</label>
          <input class="form-input" id="dev-name" type="text" value="${escapeHtml(data.name)}" placeholder="Ex.: Ana Silva">
        </div>
        <div class="form-row">
          <label class="form-label">Função</label>
          <input class="form-input" id="dev-role" type="text" value="${escapeHtml(data.role || '')}" placeholder="Ex.: Backend">
        </div>
      </div>
      <div class="form-grid">
        <div class="form-row">
          <label class="form-label">Senioridade</label>
          <select class="form-select" id="dev-seniority">
            ${SENIORITIES.map((s) => `<option value="${s}" ${s === data.seniority ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <label class="form-label">Workload (%)</label>
          <input class="form-input" id="dev-workload" type="number" min="10" max="100" step="5" value="${data.workloadPercentage}">
        </div>
      </div>
      <div class="form-row">
        <label class="form-label">Capacidade semanal (horas)</label>
        <input class="form-input" id="dev-hours" type="number" min="1" max="80" step="1" value="${data.weeklyCapacityHours}">
      </div>
      <div class="form-row">
        <label class="form-label">Dias disponíveis</label>
        <div class="weekdays-picker" id="dev-weekdays">
          ${WEEKDAY_SHORT.map((w, i) => `
            <div class="weekday-pick ${data.availableWeekDays.includes(i) ? 'active' : ''}" data-wd="${i}" title="${WEEKDAY_LABEL[i]}">${w}</div>
          `).join('')}
        </div>
      </div>
      <div class="form-row">
        <label class="form-label">Cor</label>
        <div class="color-picker" id="dev-colors">
          ${GROUP_COLORS.map((c) => `<div class="color-swatch ${c === data.color ? 'active' : ''}" data-color="${c}" style="background:${c}; --swatch-color:${c}33;"></div>`).join('')}
        </div>
      </div>
      <div class="form-row">
        <label class="form-switch">
          <input type="checkbox" id="dev-active" ${data.active ? 'checked' : ''}>
          <span class="switch-track"><span class="switch-thumb"></span></span>
          <span class="form-switch-label">Ativo</span>
        </label>
      </div>
    `;

    const footer = `
      ${!isNew ? '<button class="btn btn-danger" id="dev-delete"><i data-lucide="trash-2"></i>Excluir</button>' : ''}
      <button class="btn btn-ghost" data-close="1">Cancelar</button>
      <button class="btn btn-primary" id="dev-save"><i data-lucide="${isNew ? 'plus' : 'save'}"></i>${isNew ? 'Adicionar' : 'Salvar'}</button>
    `;

    showModal(isNew ? 'Novo desenvolvedor' : `Editar — ${escapeHtml(data.name)}`, body, {
      footerHtml: footer,
      onMount: (modal) => {
        modal.querySelectorAll('[data-wd]').forEach((el) => el.addEventListener('click', () => el.classList.toggle('active')));
        modal.querySelectorAll('#dev-colors .color-swatch').forEach((el) => el.addEventListener('click', () => {
          modal.querySelectorAll('#dev-colors .color-swatch').forEach((x) => x.classList.toggle('active', x === el));
        }));
        modal.querySelector('#dev-save').addEventListener('click', () => {
          const name = modal.querySelector('#dev-name').value.trim();
          if (!name) return toast('Informe o nome', 'error');
          const updated = {
            ...data,
            name,
            role: modal.querySelector('#dev-role').value.trim(),
            seniority: modal.querySelector('#dev-seniority').value,
            workloadPercentage: clamp(parseInt(modal.querySelector('#dev-workload').value, 10) || 100, 10, 100),
            weeklyCapacityHours: parseFloat(modal.querySelector('#dev-hours').value) || 40,
            availableWeekDays: Array.from(modal.querySelectorAll('[data-wd].active')).map((el) => +el.dataset.wd).sort(),
            color: modal.querySelector('#dev-colors .color-swatch.active')?.dataset.color || data.color,
            active: modal.querySelector('#dev-active').checked,
          };
          if (isNew) state.developers.push(updated);
          else Object.assign(getDev(data.id), updated);
          persistState();
          closeModal();
          toast(isNew ? 'Desenvolvedor adicionado' : 'Atualizado', 'success');
          render();
        });
        if (!isNew) {
          modal.querySelector('#dev-delete').addEventListener('click', () => {
            closeModal();
            confirmDialog('Excluir desenvolvedor?', `Tem certeza que deseja excluir "${data.name}"?`, () => {
              state.developers = state.developers.filter((x) => x.id !== data.id);
              persistState();
              toast('Removido', 'success');
              render();
            });
          });
        }
      },
    });
  }

  // ============================================================================
  // GROUP FORM
  // ============================================================================

  function openFeatureForm(id = null) {
    const g = id ? getFeature(id) : null;
    const isNew = !g;
    const data = g ? { ...g } : {
      id: uid('f'),
      name: '',
      color: GROUP_COLORS[Math.floor(Math.random() * GROUP_COLORS.length)],
      description: '',
    };

    const stats = !isNew ? computeFeatureStats(data.id) : { total: 0, done: 0, estimateDays: 0, pct: 0 };

    const body = `
      <div class="form-row">
        <label class="form-label">Nome da feature</label>
        <input class="form-input" id="ftr-name" type="text" value="${escapeHtml(data.name)}" placeholder="Ex.: Checkout, Descarregamento Não-Padrão...">
      </div>
      <div class="form-row">
        <label class="form-label">Descrição</label>
        <textarea class="form-textarea" id="ftr-desc" placeholder="O que esta feature entrega? Qual problema resolve?">${escapeHtml(data.description)}</textarea>
      </div>
      <div class="form-row">
        <label class="form-label">Cor</label>
        <div class="color-picker" id="ftr-colors">
          ${GROUP_COLORS.map((c) => `<div class="color-swatch ${c === data.color ? 'active' : ''}" data-color="${c}" style="background:${c}; --swatch-color:${c}33;"></div>`).join('')}
        </div>
      </div>

      ${!isNew ? `
        <div class="form-row" style="margin-top:6px;">
          <label class="form-label">
            Estimativa
            <span class="form-label-hint"><i data-lucide="sigma" style="width:11px;height:11px;vertical-align:-1px;"></i> auto-somada das ${stats.total} tarefa(s)</span>
          </label>
          <div style="background:var(--bg-elevated); border:1px solid var(--border-soft); border-radius:9px; padding:14px 16px; display:flex; align-items:baseline; gap:10px;">
            <span style="font-size:28px; font-weight:800; color:var(--text-primary); font-variant-numeric:tabular-nums; line-height:1; letter-spacing:-0.02em;">${stats.estimateDays}</span>
            <span style="font-size:12.5px; color:var(--text-muted); font-weight:600; text-transform:uppercase; letter-spacing:0.04em;">dias estimados</span>
            <span style="margin-left:auto; font-size:11.5px; color:var(--text-muted);">${stats.done}/${stats.total} concluídas · ${stats.pct}%</span>
          </div>
          <p class="text-muted text-xs" style="margin:6px 0 0;">A estimativa da feature é sempre derivada da soma das estimativas das suas tarefas. Edite as tarefas para alterar este número.</p>
        </div>
      ` : `
        <p class="text-muted text-xs" style="margin:0;">A estimativa será calculada automaticamente conforme você associar tarefas a esta feature.</p>
      `}
    `;

    const footer = `
      ${!isNew ? '<button class="btn btn-danger" id="ftr-delete"><i data-lucide="trash-2"></i>Excluir</button>' : ''}
      <button class="btn btn-ghost" data-close="1">Cancelar</button>
      <button class="btn btn-primary" id="ftr-save"><i data-lucide="${isNew ? 'plus' : 'save'}"></i>${isNew ? 'Criar feature' : 'Salvar'}</button>
    `;

    showModal(isNew ? 'Nova feature' : `Editar — ${escapeHtml(data.name)}`, body, {
      footerHtml: footer,
      onMount: (modal) => {
        modal.querySelectorAll('#ftr-colors .color-swatch').forEach((el) => el.addEventListener('click', () => {
          modal.querySelectorAll('#ftr-colors .color-swatch').forEach((x) => x.classList.toggle('active', x === el));
        }));
        modal.querySelector('#ftr-save').addEventListener('click', () => {
          const name = modal.querySelector('#ftr-name').value.trim();
          if (!name) return toast('Informe o nome', 'error');
          const updated = {
            ...data,
            name,
            description: modal.querySelector('#ftr-desc').value.trim(),
            color: modal.querySelector('#ftr-colors .color-swatch.active')?.dataset.color || data.color,
          };
          if (isNew) state.features.push(updated);
          else Object.assign(getFeature(data.id), updated);
          persistState();
          closeModal();
          toast(isNew ? 'Feature criada' : 'Feature atualizada', 'success');
          render();
        });
        if (!isNew) {
          modal.querySelector('#ftr-delete').addEventListener('click', () => {
            closeModal();
            const dependent = state.tasks.filter((t) => t.featureId === data.id).length;
            confirmDialog('Excluir feature?', `Tem certeza?${dependent ? ` ${dependent} tarefa(s) ficarão sem feature.` : ''}`, () => {
              state.features = state.features.filter((x) => x.id !== data.id);
              state.tasks.forEach((t) => { if (t.featureId === data.id) t.featureId = ''; });
              persistState();
              toast('Removida', 'success');
              render();
            });
          });
        }
      },
    });
  }

  // ============================================================================
  // IMPORT / EXPORT
  // ============================================================================

  function exportData() {
    const data = {
      exportedAt: new Date().toISOString(),
      version: '1.1.0',
      settings: state.settings,
      tasks: state.tasks,
      developers: state.developers,
      features: state.features,
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `roadmap-planner-${dayjs().format('YYYY-MM-DD-HHmm')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('JSON exportado', 'success');
  }

  function importData(file) {
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const data = JSON.parse(e.target.result);

        // Legacy migration on import.
        if (data.groups && !data.features) data.features = data.groups;
        if (Array.isArray(data.tasks)) {
          data.tasks.forEach((t) => {
            if (t.groupId !== undefined && t.featureId === undefined) {
              t.featureId = t.groupId;
              delete t.groupId;
            }
          });
        }

        if (data.settings) state.settings = { ...DEFAULT_SETTINGS, ...data.settings };
        if (Array.isArray(data.tasks)) state.tasks = data.tasks;
        if (Array.isArray(data.developers)) state.developers = data.developers;
        if (Array.isArray(data.features)) state.features = data.features;
        validateState();
        applyTheme(state.settings.theme || 'dark');

        if (Storage.isConnected) {
          await Storage.writeAll();
          toast('Dados importados e gravados em disco', 'success');
        } else {
          toast('Dados importados — conecte uma pasta para salvar', 'warning', 4500);
        }
        render();
      } catch (err) {
        toast('Arquivo JSON inválido', 'error');
      }
    };
    reader.readAsText(file);
  }

  // ============================================================================
  // AZURE DEVOPS IMPORT
  // ============================================================================
  // Imports Features (and their child User Stories / Tasks) from Azure DevOps
  // via the REST API. Two-step UX:
  //   1) Connection + filter modal (PAT, org, project, optional team, filters).
  //   2) Selection modal with checkboxes per feature/story, defaulted to ON.
  // PAT is never persisted — only the non-sensitive config is cached in
  // localStorage so the user doesn't retype org/project on every import.
  // ============================================================================

  const AZURE_CONFIG_KEY = 'roadmap-planner-azure-config';

  const AzureDevOps = {
    loadConfig() {
      try { return JSON.parse(localStorage.getItem(AZURE_CONFIG_KEY)) || {}; }
      catch { return {}; }
    },

    saveConfig(cfg) {
      // PAT is intentionally stripped before persisting.
      const { pat, ...safe } = cfg;
      try { localStorage.setItem(AZURE_CONFIG_KEY, JSON.stringify(safe)); } catch {}
    },

    authHeader(pat) {
      return 'Basic ' + btoa(':' + pat);
    },

    normalizeOrg(input) {
      return String(input || '')
        .trim()
        .replace(/^https?:\/\//, '')
        .replace(/\/+$/, '')
        .replace(/^dev\.azure\.com\//, '')
        .replace(/\.visualstudio\.com$/, '');
    },

    teamScopedUrl(cfg) {
      const org = this.normalizeOrg(cfg.organization);
      const proj = encodeURIComponent(cfg.project);
      const base = `https://dev.azure.com/${org}/${proj}`;
      return cfg.team ? `${base}/${encodeURIComponent(cfg.team)}` : base;
    },

    orgUrl(cfg) {
      return `https://dev.azure.com/${this.normalizeOrg(cfg.organization)}`;
    },

    escapeWiql(s) {
      return String(s).replace(/'/g, "''");
    },

    buildWiql({ project, area, iteration, tag, state, types }) {
      const where = [`[System.TeamProject] = '${this.escapeWiql(project)}'`];
      if (types && types.length) {
        const list = types.map((t) => `'${this.escapeWiql(t)}'`).join(', ');
        where.push(`[System.WorkItemType] IN (${list})`);
      }
      if (state) where.push(`[System.State] = '${this.escapeWiql(state)}'`);
      if (area) where.push(`[System.AreaPath] UNDER '${this.escapeWiql(area)}'`);
      if (iteration) where.push(`[System.IterationPath] UNDER '${this.escapeWiql(iteration)}'`);
      if (tag) where.push(`[System.Tags] CONTAINS '${this.escapeWiql(tag)}'`);
      return `SELECT [System.Id] FROM workitems WHERE ${where.join(' AND ')} ORDER BY [System.Id]`;
    },

    async fetchJson(url, options) {
      let res;
      try {
        res = await fetch(url, options);
      } catch (e) {
        // Most common cause from a browser: CORS or DNS / network failure.
        throw new Error('Falha de rede ou CORS — verifique organização e PAT.');
      }
      const text = await res.text();
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { const j = JSON.parse(text); if (j.message) msg = j.message; } catch {}
        if (res.status === 401 || res.status === 203) msg = 'PAT inválido ou sem permissão (escopo Work Items - Read).';
        if (res.status === 404) msg = 'Organização ou projeto não encontrado.';
        throw new Error(msg);
      }
      try { return JSON.parse(text); }
      catch { throw new Error('Resposta inválida do Azure DevOps.'); }
    },

    async queryFeatureIds(cfg) {
      const wiql = this.buildWiql({
        project: cfg.project,
        area: cfg.area,
        iteration: cfg.iteration,
        tag: cfg.tag,
        state: cfg.state,
        types: ['Feature'],
      });
      const url = `${this.teamScopedUrl(cfg)}/_apis/wit/wiql?api-version=7.0`;
      const data = await this.fetchJson(url, {
        method: 'POST',
        headers: {
          'Authorization': this.authHeader(cfg.pat),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query: wiql }),
      });
      return (data.workItems || []).map((w) => w.id);
    },

    async getWorkItemsBatch(cfg, ids, withRelations) {
      if (!ids.length) return [];
      const out = [];
      const url = `${this.orgUrl(cfg)}/_apis/wit/workitemsbatch?api-version=7.0`;
      const fields = [
        'System.Id', 'System.Title', 'System.WorkItemType', 'System.State',
        'System.Tags', 'System.AreaPath', 'System.IterationPath',
        'System.Description', 'System.AssignedTo', 'Microsoft.VSTS.Scheduling.Effort',
        'Microsoft.VSTS.Scheduling.OriginalEstimate',
      ];
      // The batch endpoint caps at 200 ids per call.
      for (let i = 0; i < ids.length; i += 200) {
        const slice = ids.slice(i, i + 200);
        const body = { ids: slice, fields };
        if (withRelations) { body.$expand = 'relations'; delete body.fields; }
        const data = await this.fetchJson(url, {
          method: 'POST',
          headers: {
            'Authorization': this.authHeader(cfg.pat),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        });
        out.push(...(data.value || []));
      }
      return out;
    },

    extractChildIds(item) {
      if (!item.relations) return [];
      const out = [];
      for (const r of item.relations) {
        if (r.rel !== 'System.LinkTypes.Hierarchy-Forward') continue;
        const m = String(r.url || '').match(/\/(\d+)$/);
        if (m) out.push(Number(m[1]));
      }
      return out;
    },

    // Orchestrates: WIQL → features with relations → batch fetch children.
    async fetchFeaturesAndChildren(cfg) {
      const ids = await this.queryFeatureIds(cfg);
      if (!ids.length) return { features: [], childrenByFeature: {} };
      const features = await this.getWorkItemsBatch(cfg, ids, true);

      const allChildIds = new Set();
      const childIdsByFeature = {};
      for (const f of features) {
        const cids = this.extractChildIds(f);
        childIdsByFeature[f.id] = cids;
        cids.forEach((id) => allChildIds.add(id));
      }

      const children = allChildIds.size
        ? await this.getWorkItemsBatch(cfg, Array.from(allChildIds), false)
        : [];
      const byId = {};
      children.forEach((c) => { byId[c.id] = c; });

      const childrenByFeature = {};
      for (const f of features) {
        childrenByFeature[f.id] = (childIdsByFeature[f.id] || [])
          .map((id) => byId[id])
          .filter(Boolean);
      }
      return { features, childrenByFeature };
    },
  };

  // Maps an Azure DevOps state to one of our local statuses (best-effort).
  function mapAzureState(s) {
    const v = String(s || '').toLowerCase();
    if (['done', 'closed', 'completed', 'resolved'].includes(v)) return 'Finalizado';
    if (['active', 'in progress', 'doing', 'committed'].includes(v)) return 'Em andamento';
    if (['blocked', 'on hold'].includes(v)) return 'Bloqueado';
    if (['testing', 'in review', 'review', 'ready for test'].includes(v)) return 'Em teste';
    return 'Pendente';
  }

  // Azure DevOps returns rich-text descriptions as HTML — flatten to plain text.
  function stripHtml(html) {
    if (!html) return '';
    const div = document.createElement('div');
    div.innerHTML = html;
    return (div.textContent || '').replace(/\s+\n/g, '\n').trim();
  }

  function openAzureImportModal() {
    const cfg = AzureDevOps.loadConfig();

    const body = `
      <p class="text-muted text-xs" style="margin:0 0 16px;">
        Importa Features (e suas User Stories/Tasks filhas) do Azure DevOps via REST API.
        O PAT é usado apenas em memória — não é salvo em disco nem no navegador.
      </p>
      <div class="form-row">
        <label class="form-label">
          Personal Access Token (PAT) <span class="form-label-hint">obrigatório · escopo: Work Items (Read)</span>
        </label>
        <input class="form-input" id="az-pat" type="password" autocomplete="off" placeholder="Cole aqui seu PAT do Azure DevOps">
        <p class="text-muted text-xs" style="margin:6px 0 0;">
          Criar em: User Settings → Personal Access Tokens → New Token → Scopes: <strong>Work Items (Read)</strong>.
        </p>
      </div>
      <div class="form-grid">
        <div class="form-row">
          <label class="form-label">Organização <span class="form-label-hint">obrigatório</span></label>
          <input class="form-input" id="az-org" type="text" value="${escapeHtml(cfg.organization || '')}" placeholder="ex.: contoso">
        </div>
        <div class="form-row">
          <label class="form-label">Projeto <span class="form-label-hint">obrigatório</span></label>
          <input class="form-input" id="az-project" type="text" value="${escapeHtml(cfg.project || '')}" placeholder="ex.: MyProject">
        </div>
      </div>
      <div class="form-row">
        <label class="form-label">Board / Time <span class="form-label-hint">opcional</span></label>
        <input class="form-input" id="az-team" type="text" value="${escapeHtml(cfg.team || '')}" placeholder="Nome do time (deixe vazio para o projeto inteiro)">
      </div>

      <div class="card-title" style="font-size:13px; margin:18px 0 10px; color:var(--text-secondary); text-transform:uppercase; letter-spacing:0.04em;">Filtros</div>

      <div class="form-grid">
        <div class="form-row">
          <label class="form-label">State / Status</label>
          <input class="form-input" id="az-state" type="text" value="${escapeHtml(cfg.state || '')}" placeholder="ex.: Done, Closed, Active">
        </div>
        <div class="form-row">
          <label class="form-label">Tag</label>
          <input class="form-input" id="az-tag" type="text" value="${escapeHtml(cfg.tag || '')}" placeholder="ex.: 2026-Q2">
        </div>
      </div>
      <div class="form-grid">
        <div class="form-row">
          <label class="form-label">Area Path</label>
          <input class="form-input" id="az-area" type="text" value="${escapeHtml(cfg.area || '')}" placeholder="ex.: MyProject\\Team A">
        </div>
        <div class="form-row">
          <label class="form-label">Iteration Path</label>
          <input class="form-input" id="az-iteration" type="text" value="${escapeHtml(cfg.iteration || '')}" placeholder="ex.: MyProject\\Sprint 25">
        </div>
      </div>
      <p class="text-muted text-xs" style="margin:0;">
        Filtros são opcionais e combinados com AND. Area/Iteration usam o operador <code>UNDER</code> (incluem sub-pastas).
        Tag usa <code>CONTAINS</code> (combina parcialmente).
      </p>
    `;

    const footer = `
      <button class="btn btn-ghost" data-close="1">Cancelar</button>
      <button class="btn btn-primary" id="az-search"><i data-lucide="search"></i>Buscar Features</button>
    `;

    showModal('Importar do Azure DevOps', body, {
      size: 'lg',
      footerHtml: footer,
      onMount: (modal) => {
        modal.querySelector('#az-pat').focus();
        const searchBtn = modal.querySelector('#az-search');

        const doSearch = async () => {
          const next = {
            pat: modal.querySelector('#az-pat').value.trim(),
            organization: modal.querySelector('#az-org').value.trim(),
            project: modal.querySelector('#az-project').value.trim(),
            team: modal.querySelector('#az-team').value.trim(),
            state: modal.querySelector('#az-state').value.trim(),
            tag: modal.querySelector('#az-tag').value.trim(),
            area: modal.querySelector('#az-area').value.trim(),
            iteration: modal.querySelector('#az-iteration').value.trim(),
          };
          if (!next.pat) return toast('Informe o PAT', 'error');
          if (!next.organization) return toast('Informe a organização', 'error');
          if (!next.project) return toast('Informe o projeto', 'error');

          AzureDevOps.saveConfig(next);

          const original = searchBtn.innerHTML;
          searchBtn.disabled = true;
          searchBtn.innerHTML = '<i data-lucide="loader"></i>Buscando...';
          refreshIcons();

          try {
            const result = await AzureDevOps.fetchFeaturesAndChildren(next);
            if (!result.features.length) {
              toast('Nenhuma feature encontrada com os filtros informados.', 'warning', 4500);
              searchBtn.disabled = false;
              searchBtn.innerHTML = original;
              refreshIcons();
              return;
            }
            closeModal();
            openAzureSelectionModal(result, next);
          } catch (e) {
            searchBtn.disabled = false;
            searchBtn.innerHTML = original;
            refreshIcons();
            toast('Erro: ' + e.message, 'error', 6000);
          }
        };

        searchBtn.addEventListener('click', doSearch);
        modal.querySelectorAll('input').forEach((inp) => {
          inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); doSearch(); }
          });
        });
      },
    });
  }

  function openAzureSelectionModal({ features, childrenByFeature }, cfg) {
    // Per-feature toggle and per-child toggle, all defaulted to checked.
    const sel = {};
    for (const f of features) {
      sel[f.id] = { checked: true, children: {} };
      (childrenByFeature[f.id] || []).forEach((c) => { sel[f.id].children[c.id] = true; });
    }

    const totals = () => {
      let f = 0, s = 0;
      for (const v of Object.values(sel)) {
        if (v.checked) {
          f++;
          for (const on of Object.values(v.children)) if (on) s++;
        }
      }
      return { f, s };
    };

    const renderFeatureRow = (f) => {
      const children = childrenByFeature[f.id] || [];
      const stateLbl = f.fields['System.State'] || '';
      const tagsLbl = f.fields['System.Tags'] || '';
      const iterLbl = (f.fields['System.IterationPath'] || '').split('\\').pop();
      return `
        <div class="az-feature-item" data-feature-id="${f.id}" style="border:1px solid var(--border-soft); border-radius:10px; margin-bottom:10px; overflow:hidden; background:var(--bg-surface);">
          <div style="display:flex; align-items:center; gap:10px; padding:10px 12px;">
            <input type="checkbox" class="az-feature-cb" data-feature-id="${f.id}" ${sel[f.id].checked ? 'checked' : ''} style="accent-color:var(--accent); width:16px; height:16px; flex-shrink:0;">
            <div style="flex:1; min-width:0;">
              <div style="display:flex; align-items:center; gap:8px; font-weight:600; color:var(--text-primary); font-size:13px;">
                <span class="task-id">${f.id}</span>
                <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(f.fields['System.Title'] || '')}</span>
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:6px 10px; margin-top:4px; font-size:11px; color:var(--text-muted);">
                <span>State: <strong style="color:var(--text-secondary);">${escapeHtml(stateLbl)}</strong></span>
                ${iterLbl ? `<span>Iter: <strong style="color:var(--text-secondary);">${escapeHtml(iterLbl)}</strong></span>` : ''}
                ${tagsLbl ? `<span>Tags: <strong style="color:var(--text-secondary);">${escapeHtml(tagsLbl)}</strong></span>` : ''}
                <span>${children.length} item(ns) filho(s)</span>
              </div>
            </div>
            ${children.length ? `
              <button type="button" class="task-action az-toggle" data-feature-id="${f.id}" title="Expandir filhos" style="flex-shrink:0;">
                <i data-lucide="chevron-down"></i>
              </button>
            ` : ''}
          </div>
          ${children.length ? `
            <div class="az-children" data-feature-id="${f.id}" style="display:none; border-top:1px solid var(--border-soft); padding:6px; background:var(--bg-elevated);">
              ${children.map((c) => `
                <label class="dep-option" style="padding-left:36px;">
                  <input type="checkbox" class="az-child-cb" data-feature-id="${f.id}" data-child-id="${c.id}" ${sel[f.id].children[c.id] ? 'checked' : ''}>
                  <span class="task-id">${c.id}</span>
                  <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(c.fields['System.Title'] || '')}</span>
                  <span style="font-size:11px; color:var(--text-muted);">${escapeHtml(c.fields['System.WorkItemType'] || '')} · ${escapeHtml(c.fields['System.State'] || '')}</span>
                </label>
              `).join('')}
            </div>
          ` : ''}
        </div>
      `;
    };

    const init = totals();
    const bodyHtml = `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 14px; background:var(--bg-elevated); border:1px solid var(--border-soft); border-radius:10px; margin-bottom:14px;">
        <div style="font-size:13px; color:var(--text-secondary);">
          <strong id="az-sum-f" style="color:var(--text-primary);">${init.f}</strong> de ${features.length} feature(s) ·
          <strong id="az-sum-s" style="color:var(--text-primary);">${init.s}</strong> item(ns) filho(s)
        </div>
        <div class="flex-row gap-2">
          <button class="btn btn-ghost btn-sm" id="az-all" type="button"><i data-lucide="check-square"></i>Tudo</button>
          <button class="btn btn-ghost btn-sm" id="az-none" type="button"><i data-lucide="square"></i>Nada</button>
        </div>
      </div>
      <div id="az-list" style="max-height:55vh; overflow-y:auto; padding-right:4px;">
        ${features.map(renderFeatureRow).join('')}
      </div>
    `;

    const footer = `
      <button class="btn btn-ghost" id="az-back" type="button"><i data-lucide="arrow-left"></i>Voltar</button>
      <button class="btn btn-ghost" data-close="1">Cancelar</button>
      <button class="btn btn-primary" id="az-confirm"><i data-lucide="download"></i>Importar selecionadas</button>
    `;

    showModal(`Selecionar features — ${features.length} encontrada(s)`, bodyHtml, {
      size: 'lg',
      footerHtml: footer,
      onMount: (modal) => {
        const updateSum = () => {
          const t = totals();
          modal.querySelector('#az-sum-f').textContent = t.f;
          modal.querySelector('#az-sum-s').textContent = t.s;
        };

        modal.querySelectorAll('.az-toggle').forEach((btn) => {
          btn.addEventListener('click', () => {
            const fid = btn.dataset.featureId;
            const list = modal.querySelector(`.az-children[data-feature-id="${fid}"]`);
            if (!list) return;
            const open = list.style.display !== 'none';
            list.style.display = open ? 'none' : 'block';
            btn.innerHTML = `<i data-lucide="${open ? 'chevron-down' : 'chevron-up'}"></i>`;
            refreshIcons();
          });
        });

        modal.querySelectorAll('.az-feature-cb').forEach((cb) => {
          cb.addEventListener('change', () => {
            sel[cb.dataset.featureId].checked = cb.checked;
            updateSum();
          });
        });

        modal.querySelectorAll('.az-child-cb').forEach((cb) => {
          cb.addEventListener('change', () => {
            sel[cb.dataset.featureId].children[cb.dataset.childId] = cb.checked;
            updateSum();
          });
        });

        modal.querySelector('#az-all').addEventListener('click', () => {
          for (const v of Object.values(sel)) {
            v.checked = true;
            Object.keys(v.children).forEach((k) => { v.children[k] = true; });
          }
          modal.querySelectorAll('.az-feature-cb, .az-child-cb').forEach((cb) => (cb.checked = true));
          updateSum();
        });

        modal.querySelector('#az-none').addEventListener('click', () => {
          for (const v of Object.values(sel)) {
            v.checked = false;
            Object.keys(v.children).forEach((k) => { v.children[k] = false; });
          }
          modal.querySelectorAll('.az-feature-cb, .az-child-cb').forEach((cb) => (cb.checked = false));
          updateSum();
        });

        modal.querySelector('#az-back').addEventListener('click', () => {
          closeModal();
          openAzureImportModal();
        });

        modal.querySelector('#az-confirm').addEventListener('click', () => {
          const t = totals();
          if (!t.f) return toast('Nenhuma feature selecionada', 'warning');
          const stats = importAzureSelection(features, childrenByFeature, sel);
          closeModal();
          const parts = [`${stats.featuresImported} feature(s)`, `${stats.tasksImported} tarefa(s)`];
          if (stats.featuresSkipped || stats.tasksSkipped) {
            parts.push(`${stats.featuresSkipped + stats.tasksSkipped} duplicada(s) ignorada(s)`);
          }
          toast('Importado: ' + parts.join(' · '), 'success', 4500);
          render();
        });
      },
    });
  }

  // Persists selected features/children into local state. Existing items are
  // detected by the "[<azureId>] " prefix that we add on import and reused
  // (children are linked to the existing feature without overwriting it).
  function importAzureSelection(features, childrenByFeature, sel) {
    let featuresImported = 0, tasksImported = 0, featuresSkipped = 0, tasksSkipped = 0;

    for (const f of features) {
      const s = sel[f.id];
      if (!s || !s.checked) continue;

      const prefix = `[${f.id}]`;
      let featureRecord = state.features.find((x) => x.name.startsWith(prefix));
      if (featureRecord) {
        featuresSkipped++;
      } else {
        featureRecord = {
          id: uid('f'),
          name: `${prefix} ${f.fields['System.Title'] || ''}`.trim(),
          color: GROUP_COLORS[Math.floor(Math.random() * GROUP_COLORS.length)],
          description: stripHtml(f.fields['System.Description'] || ''),
        };
        state.features.push(featureRecord);
        featuresImported++;
      }

      const children = childrenByFeature[f.id] || [];
      for (const c of children) {
        if (!s.children[c.id]) continue;
        const cPrefix = `[${c.id}]`;
        if (state.tasks.find((t) => t.title.startsWith(cPrefix))) {
          tasksSkipped++;
          continue;
        }
        const effort = c.fields['Microsoft.VSTS.Scheduling.Effort']
          || c.fields['Microsoft.VSTS.Scheduling.OriginalEstimate']
          || 1;
        state.tasks.push({
          id: uid('t'),
          title: `${cPrefix} ${c.fields['System.Title'] || ''}`.trim(),
          description: stripHtml(c.fields['System.Description'] || ''),
          estimateDays: Math.max(0.5, Number(effort) || 1),
          executionOrder: state.tasks.length + 1,
          status: mapAzureState(c.fields['System.State']),
          foundationTask: false,
          parallelDevelopers: 1,
          dependencies: [],
          featureId: featureRecord.id,
          startDate: null,
          endDate: null,
          priority: 'Média',
          criticalTask: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          assignedDeveloperIds: [],
        });
        tasksImported++;
      }
    }

    validateState();
    persistState();
    return { featuresImported, tasksImported, featuresSkipped, tasksSkipped };
  }

  // ============================================================================
  // APP SELF-UPDATE (from GitHub)
  // ============================================================================
  // Downloads the latest version of the app from the public GitHub repo and
  // writes the files into a user-picked folder via the File System Access API.
  // The folder handle is cached in the same IndexedDB store under a different
  // key so the user only picks the folder once.
  // Excludes: database/ (user data), .claude/ (local agent config), .git/.
  // ============================================================================

  const Updater = {
    REPO: 'meciasbueno/roadmap-planner',
    BRANCH: 'main',
    HANDLE_KEY: 'app-folder',
    handle: null,

    async _openIDB() {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open('roadmap-planner-handles', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('handles');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },

    async _idbGet() {
      try {
        const db = await this._openIDB();
        return await new Promise((resolve) => {
          const tx = db.transaction('handles', 'readonly');
          const req = tx.objectStore('handles').get(this.HANDLE_KEY);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        });
      } catch { return null; }
    },

    async _idbPut(handle) {
      try {
        const db = await this._openIDB();
        return await new Promise((resolve) => {
          const tx = db.transaction('handles', 'readwrite');
          tx.objectStore('handles').put(handle, this.HANDLE_KEY);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        });
      } catch { return false; }
    },

    async _verifyPermission(handle, withGesture) {
      const opts = { mode: 'readwrite' };
      if ((await handle.queryPermission(opts)) === 'granted') return true;
      if (withGesture && (await handle.requestPermission(opts)) === 'granted') return true;
      return false;
    },

    async resume() {
      const handle = await this._idbGet();
      if (!handle) return null;
      if (await this._verifyPermission(handle, false)) {
        this.handle = handle;
        return handle;
      }
      return null;
    },

    async pickFolder() {
      if (typeof window.showDirectoryPicker !== 'function') {
        throw new Error('Navegador não suporta File System Access API. Use Chrome ou Edge.');
      }
      const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'roadmap-planner-app' });
      if (!(await this._verifyPermission(handle, true))) {
        throw new Error('Permissão negada para gravar na pasta.');
      }
      this.handle = handle;
      await this._idbPut(handle);
      return handle;
    },

    // Sanity check — confirms the chosen folder actually contains the app so
    // the user doesn't accidentally write app files into Downloads/Documents.
    async verifyAppFolder(handle) {
      try {
        await handle.getFileHandle('index.html');
        await handle.getFileHandle('app.js');
        return true;
      } catch { return false; }
    },

    shouldSkip(path) {
      return path.startsWith('database/')
        || path.startsWith('.claude/')
        || path.startsWith('.git/');
    },

    async fetchLatestCommit() {
      const url = `https://api.github.com/repos/${this.REPO}/commits/${this.BRANCH}`;
      const res = await fetch(url, { headers: { 'Accept': 'application/vnd.github+json' } });
      if (!res.ok) throw new Error('Falha ao consultar GitHub (HTTP ' + res.status + ')');
      return await res.json();
    },

    async fetchFileTree() {
      const url = `https://api.github.com/repos/${this.REPO}/git/trees/${this.BRANCH}?recursive=1`;
      const res = await fetch(url, { headers: { 'Accept': 'application/vnd.github+json' } });
      if (!res.ok) throw new Error('Falha ao listar arquivos (HTTP ' + res.status + ')');
      const data = await res.json();
      if (data.truncated) console.warn('GitHub tree truncated — repo too large for single API call');
      return (data.tree || []).filter((t) => t.type === 'blob');
    },

    async downloadFile(path) {
      const url = `https://raw.githubusercontent.com/${this.REPO}/${this.BRANCH}/${path}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Falha ao baixar ${path} (HTTP ${res.status})`);
      return await res.blob();
    },

    async _getDirHandle(root, segments) {
      let h = root;
      for (const seg of segments) {
        h = await h.getDirectoryHandle(seg, { create: true });
      }
      return h;
    },

    async writeFile(path, blob) {
      const parts = path.split('/');
      const fileName = parts.pop();
      const dir = await this._getDirHandle(this.handle, parts);
      const fh = await dir.getFileHandle(fileName, { create: true });
      const writable = await fh.createWritable();
      await writable.write(blob);
      await writable.close();
    },

    async updateAll(onProgress) {
      if (!this.handle) throw new Error('Pasta da aplicação não selecionada.');
      const all = await this.fetchFileTree();
      const files = all.filter((f) => !this.shouldSkip(f.path));
      let i = 0;
      for (const f of files) {
        if (onProgress) onProgress({ current: i, total: files.length, path: f.path });
        const blob = await this.downloadFile(f.path);
        await this.writeFile(f.path, blob);
        i++;
      }
      if (onProgress) onProgress({ current: files.length, total: files.length, path: '' });
      return { count: files.length };
    },
  };

  function openAppUpdateModal() {
    const body = `
      <p style="font-size:13px; color:var(--text-secondary); margin:0 0 12px; line-height:1.55;">
        Esta ação baixa a última versão do app do repositório
        <code style="background:var(--bg-overlay); padding:2px 7px; border-radius:5px; font-size:12px;">${escapeHtml(Updater.REPO)}</code>
        no branch <strong>${escapeHtml(Updater.BRANCH)}</strong> e <strong>sobrescreve</strong> os arquivos da aplicação na pasta escolhida.
      </p>
      <ul style="font-size:12.5px; color:var(--text-secondary); margin:0 0 16px; padding-left:18px; line-height:1.7;">
        <li>Aponte a pasta <strong>da aplicação</strong> (onde estão <code>index.html</code> e <code>app.js</code>) — não a pasta de dados.</li>
        <li>A pasta <code>database/</code> (seus dados) <strong>não</strong> é tocada.</li>
        <li>Após concluir, recarregue a página para usar a nova versão.</li>
      </ul>
      <div id="upd-info" style="background:var(--bg-elevated); border:1px solid var(--border-soft); border-radius:10px; padding:12px 14px; margin-bottom:12px; font-size:12px; color:var(--text-muted);">
        Consultando GitHub...
      </div>
      <div id="upd-progress" style="display:none;">
        <div style="display:flex; justify-content:space-between; font-size:12px; color:var(--text-muted); margin-bottom:6px;">
          <span id="upd-status">Preparando...</span>
          <span id="upd-count">0 / 0</span>
        </div>
        <div class="progress-bar"><div class="progress-bar-fill" id="upd-bar" style="width:0%; background:var(--accent);"></div></div>
        <div id="upd-current" style="font-size:11.5px; color:var(--text-muted); margin-top:8px; font-family:'JetBrains Mono', monospace; min-height:14px; word-break:break-all;"></div>
      </div>
    `;

    const footer = `
      <button class="btn btn-ghost" data-close="1">Cancelar</button>
      <button class="btn btn-primary" id="upd-start">
        <i data-lucide="download"></i>Escolher pasta e atualizar
      </button>
    `;

    showModal('Atualizar aplicação', body, {
      size: 'lg',
      footerHtml: footer,
      onMount: async (modal) => {
        const info = modal.querySelector('#upd-info');

        try {
          const c = await Updater.fetchLatestCommit();
          const sha = (c.sha || '').slice(0, 7);
          const msg = ((c.commit && c.commit.message) || '').split('\n')[0];
          const author = (c.commit && c.commit.author && c.commit.author.name) || '';
          const date = c.commit && c.commit.author && c.commit.author.date;
          info.innerHTML = `
            <div style="font-weight:600; color:var(--text-primary); margin-bottom:4px;">Último commit: <code>${escapeHtml(sha)}</code></div>
            <div>${escapeHtml(msg)}</div>
            <div style="margin-top:4px; font-size:11px;">${escapeHtml(author)} · ${date ? dayjs(date).format('DD/MM/YYYY HH:mm') : ''}</div>
          `;
        } catch (e) {
          info.innerHTML = `<span style="color:#fb7185;">Não foi possível consultar o GitHub: ${escapeHtml(e.message)}</span>`;
        }

        const startBtn = modal.querySelector('#upd-start');
        startBtn.addEventListener('click', async () => {
          startBtn.disabled = true;
          try {
            let handle = await Updater.resume();
            if (!handle) handle = await Updater.pickFolder();
            else if (!(await Updater._verifyPermission(handle, true))) handle = await Updater.pickFolder();

            const looksRight = await Updater.verifyAppFolder(handle);
            if (!looksRight) {
              const ok = window.confirm(
                'A pasta escolhida não parece conter o app (index.html / app.js não encontrados).\n\nDeseja continuar mesmo assim?'
              );
              if (!ok) { startBtn.disabled = false; return; }
            }

            modal.querySelector('#upd-progress').style.display = '';
            const bar = modal.querySelector('#upd-bar');
            const cnt = modal.querySelector('#upd-count');
            const cur = modal.querySelector('#upd-current');
            const sta = modal.querySelector('#upd-status');
            sta.textContent = 'Baixando arquivos...';

            const result = await Updater.updateAll(({ current, total, path }) => {
              const pct = total ? Math.round((current / total) * 100) : 0;
              bar.style.width = pct + '%';
              cnt.textContent = `${current} / ${total}`;
              cur.textContent = path || 'Concluído';
            });

            sta.textContent = 'Atualização concluída';
            cur.textContent = `${result.count} arquivo(s) atualizado(s).`;
            startBtn.disabled = false;
            startBtn.innerHTML = '<i data-lucide="refresh-cw"></i>Recarregar agora';
            startBtn.onclick = () => location.reload();
            refreshIcons();
            toast(`App atualizado: ${result.count} arquivo(s)`, 'success', 4500);
          } catch (e) {
            startBtn.disabled = false;
            startBtn.innerHTML = '<i data-lucide="download"></i>Tentar novamente';
            refreshIcons();
            if (e.name !== 'AbortError') toast('Erro: ' + e.message, 'error', 6000);
          }
        });
      },
    });
  }

  // ============================================================================
  // INIT
  // ============================================================================

  async function init() {
    // One-time cleanup: drop the legacy localStorage cache from earlier versions.
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}

    validateState();
    // Apply a provisional theme before disk read to avoid a flash of the wrong color.
    applyTheme(state.settings.theme || DEFAULT_SETTINGS.theme);

    // Try to restore disk connection (silent if permission still granted).
    await Storage.init();
    if (Storage.isConnected) {
      const disk = await Storage.readAll();
      if (disk) applyDiskData(disk);
    }
    // Re-apply theme after disk load so the persisted preference takes effect.
    applyTheme(state.settings.theme || DEFAULT_SETTINGS.theme);

    // Storage state changes → repaint topbar indicator and re-evaluate gate.
    Storage.on(() => {
      updateStorageIndicator();
    });

    // attach sidebar nav
    document.querySelectorAll('#main-nav .nav-item, .sidebar .nav-item').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        navigate(el.dataset.route);
      });
    });

    // hash routing
    const hashRoute = (location.hash || '').replace(/^#/, '');
    if (hashRoute && ROUTES[hashRoute]) state.route = hashRoute;
    window.addEventListener('hashchange', () => {
      const r = (location.hash || '').replace(/^#/, '');
      if (ROUTES[r] && r !== state.route) navigate(r);
    });

    // theme toggle
    document.getElementById('theme-toggle').addEventListener('click', () => {
      const next = state.settings.theme === 'dark' ? 'light' : 'dark';
      state.settings.theme = next;
      applyTheme(next);
      persistState();
    });

    // global search
    const search = document.getElementById('global-search');
    if (search) {
      search.addEventListener('input', (e) => {
        state.filters.search = e.target.value;
        if (state.route === 'tasks') renderTasks();
      });
    }

    // import/export
    document.getElementById('export-btn').addEventListener('click', exportData);
    document.getElementById('import-btn').addEventListener('click', () => document.getElementById('import-file').click());
    document.getElementById('import-file').addEventListener('change', (e) => {
      const f = e.target.files[0];
      if (f) importData(f);
      e.target.value = '';
    });

    // storage button
    const storageBtn = document.getElementById('storage-btn');
    if (storageBtn) storageBtn.addEventListener('click', onStorageButtonClick);

    // azure devops importer
    const azureBtn = document.getElementById('azure-import-btn');
    if (azureBtn) azureBtn.addEventListener('click', openAzureImportModal);

    // app self-update
    const updateBtn = document.getElementById('app-update-btn');
    if (updateBtn) updateBtn.addEventListener('click', openAppUpdateModal);

    render();
    refreshIcons();
    updateStorageIndicator();
  }

  // Replace state with data loaded from disk.
  function applyDiskData(disk) {
    if (disk.settings && Object.keys(disk.settings).length) {
      state.settings = { ...DEFAULT_SETTINGS, ...disk.settings };
    }
    if (Array.isArray(disk.features)) state.features = disk.features;
    if (Array.isArray(disk.developers)) state.developers = disk.developers;
    if (Array.isArray(disk.tasks)) state.tasks = disk.tasks;
    validateState();
  }

  async function onChangeFolder() {
    if (!Storage.supported()) {
      toast('Use Chrome ou Edge para alterar a pasta de dados.', 'warning', 4500);
      return;
    }
    confirmDialog(
      'Alterar pasta de dados?',
      'Você vai escolher uma nova pasta. Se ela já contiver arquivos JSON do Roadmap, os dados em memória serão substituídos pelo conteúdo dela. Se estiver vazia, os dados atuais serão salvos na nova pasta. A pasta antiga permanece intacta no disco.',
      async () => {
        const prevName = Storage.folderName;
        const ok = await Storage.pickFolder();
        if (!ok) return;
        const disk = await Storage.readAll();
        const hasData = !!disk && (
          (disk.settings && Object.keys(disk.settings).length) ||
          (Array.isArray(disk.features) && disk.features.length) ||
          (Array.isArray(disk.developers) && disk.developers.length) ||
          (Array.isArray(disk.tasks) && disk.tasks.length)
        );
        if (hasData) {
          applyDiskData(disk);
          toast(`Pasta alterada para ${Storage.folderName}/ — dados carregados do disco`, 'success', 4500);
        } else {
          await Storage.writeAll();
          toast(`Pasta alterada para ${Storage.folderName}/ — dados atuais salvos na nova pasta`, 'success', 4500);
        }
        render();
      },
      { confirmLabel: 'Escolher pasta', danger: false }
    );
  }

  async function onStorageButtonClick() {
    if (!Storage.supported()) {
      toast('Use Chrome ou Edge para persistir em disco.', 'warning', 4500);
      return;
    }
    if (Storage.isConnected) {
      // Save now (manual sync)
      const ok = await Storage.writeAll();
      if (ok) toast(`Salvo em ${Storage.folderName}/`, 'success');
      return;
    }
    if (Storage.handle) {
      // Stale handle — try to re-grant permission.
      const ok = await Storage.reconnect();
      if (ok) {
        const disk = await Storage.readAll();
        if (disk) applyDiskData(disk);
        toast(`Reconectado: ${Storage.folderName}/`, 'success');
        render();
        return;
      }
    }
    // Fresh connect flow.
    const connected = await Storage.pickFolder();
    if (!connected) return;
    const disk = await Storage.readAll();
    if (disk) applyDiskData(disk);
    toast(`Conectado a ${Storage.folderName}/`, 'success');
    render();
  }

  function updateStorageIndicator() {
    const btn = document.getElementById('storage-btn');
    if (!btn) return;
    const label = document.getElementById('storage-label');
    let icon, text, cls;
    if (!Storage.supported()) {
      icon = 'hard-drive-off'; text = 'Memória'; cls = 'btn-ghost';
      btn.title = 'Persistência em disco indisponível neste navegador';
    } else if (Storage.isConnected) {
      if (Storage.syncStatus === 'saving') { icon = 'loader'; text = 'Salvando...'; cls = 'btn-ghost'; }
      else if (Storage.syncStatus === 'error') { icon = 'hard-drive-upload'; text = 'Erro'; cls = 'btn-danger'; }
      else { icon = 'hard-drive-download'; text = Storage.folderName + '/'; cls = 'btn-ghost'; }
      btn.title = `Conectado a ${Storage.folderName}/ · clique para salvar agora`;
    } else if (Storage.handle) {
      icon = 'hard-drive'; text = 'Reconectar'; cls = 'btn-ghost';
      btn.title = `Permissão expirada para ${Storage.folderName}/ · clique para reconectar`;
    } else {
      icon = 'hard-drive'; text = 'Conectar pasta'; cls = 'btn-ghost';
      btn.title = 'Conectar uma pasta para persistir os dados em arquivos JSON';
    }
    btn.className = `btn ${cls}`;
    btn.innerHTML = `<i data-lucide="${icon}"></i><span id="storage-label">${text}</span>`;
    refreshIcons();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
