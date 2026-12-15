/**
 * KRONOS - HERRAMIENTAS DE EXPORTACIÓN E IMPORTACIÓN DE BASE DE DATOS (SOLO ADMIN)
 * Permite descargar backups completos (JSON), Excel (CSV) o SQL y reimportar datos hacia Supabase.
 */

class DbToolsManager {
  constructor() {
    this.pendingPayload = null;
    this.pendingFileName = '';
    this.isImporting = false;
  }

  init() {
    this.bindEvents();
    this.refreshCounts();
  }

  bindEvents() {
    const btnJson = document.getElementById('btn-db-export-json');
    const btnCsv = document.getElementById('btn-db-export-csv');
    const btnSql = document.getElementById('btn-db-export-sql');
    const fileInput = document.getElementById('db-import-file');
    const btnClear = document.getElementById('btn-db-import-clear');
    const btnRun = document.getElementById('btn-db-import-run');

    if (btnJson) btnJson.addEventListener('click', () => this.exportFullBackupJson());
    if (btnCsv) btnCsv.addEventListener('click', () => this.exportItemsCsv());
    if (btnSql) btnSql.addEventListener('click', () => this.exportItemsSql());

    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) this.handleFileSelection(file);
      });
    }

    if (btnClear) {
      btnClear.addEventListener('click', () => this.clearImportSelection());
    }

    if (btnRun) {
      btnRun.addEventListener('click', () => this.runImport());
    }
  }

  requireAdminOnline() {
    if (!window.authService || !window.authService.isAdmin()) {
      alert('Esta sección es exclusiva para usuarios Administradores.');
      return false;
    }
    if (!window.supabaseService || !window.supabaseService.isOnline()) {
      alert('Es necesario estar conectado a Supabase para exportar o importar datos.');
      return false;
    }
    return true;
  }

  refreshCounts() {
    if (!window.store) return;
    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };
    setTxt('dbtools-count-items', (window.store.items || []).length);
    setTxt('dbtools-count-checkouts', (window.store.checkouts || []).length);
    setTxt('dbtools-count-logs', (window.store.auditLogs || []).length);
    setTxt('dbtools-count-profiles', (window.store.users || []).length);
  }

  async fetchAllTableRows(tableName, orderCol, ascending = true) {
    const client = window.supabaseService.client;
    const pageSize = 1000;
    let rows = [];
    let from = 0;

    while (true) {
      const { data, error } = await client
        .from(tableName)
        .select('*')
        .order(orderCol, { ascending })
        .range(from, from + pageSize - 1);
      if (error) throw error;
      const batch = Array.isArray(data) ? data : [];
      rows = rows.concat(batch);
      if (batch.length < pageSize) break;
      from += pageSize;
    }
    return rows;
  }

  getDateStamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  }

  downloadBlob(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async exportFullBackupJson() {
    if (!this.requireAdminOnline()) return;
    const btn = document.getElementById('btn-db-export-json');
    if (btn) btn.disabled = true;

    try {
      const [items, checkouts, auditLogs, profiles] = await Promise.all([
        this.fetchAllTableRows('items', 'code', true),
        this.fetchAllTableRows('checkouts', 'checkout_time', false),
        this.fetchAllTableRows('audit_logs', 'created_at', false),
        this.fetchAllTableRows('profiles', 'full_name', true)
      ]);

      const safeProfiles = profiles.map(p => ({
        id: p.id,
        auth_id: p.auth_id || null,
        email: p.email,
        full_name: p.full_name,
        role: p.role,
        department: p.department,
        created_at: p.created_at || null
      }));

      const backup = {
        app: 'KRONOS',
        version: '1.0',
        exported_at: new Date().toISOString(),
        exported_by: window.authService.currentUser ? window.authService.currentUser.email : 'admin',
        tables: {
          items,
          checkouts,
          audit_logs: auditLogs,
          profiles: safeProfiles
        }
      };

      const filename = `kronos-backup-${this.getDateStamp()}.json`;
      this.downloadBlob(JSON.stringify(backup, null, 2), filename, 'application/json;charset=utf-8');
      window.store.addAuditLog('EXPORTACION', 'BACKUP-JSON', filename, `Copia de seguridad completa exportada (${items.length} artículos, ${checkouts.length} salidas, ${auditLogs.length} logs)`);
      if (window.app) window.app.showToast(`Backup JSON descargado (${items.length} artículos)`, 'success');
    } catch (err) {
      alert(`Error al exportar copia JSON: ${err.message || err}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  csvEscape(val) {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (str.includes(';') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  async exportItemsCsv() {
    if (!this.requireAdminOnline()) return;
    const btn = document.getElementById('btn-db-export-csv');
    if (btn) btn.disabled = true;

    try {
      const items = await this.fetchAllTableRows('items', 'code', true);
      const headers = [
        'code',
        'serial_number',
        'name',
        'category',
        'warehouse_id',
        'location_shelf',
        'mfg_date',
        'use_date',
        'supplier',
        'status',
        'observations',
        'use_count'
      ];

      const lines = [headers.join(';')];
      items.forEach(it => {
        lines.push(headers.map(h => this.csvEscape(it[h])).join(';'));
      });

      const filename = `kronos-inventario-${this.getDateStamp()}.csv`;
      this.downloadBlob('\uFEFF' + lines.join('\r\n'), filename, 'text/csv;charset=utf-8');
      window.store.addAuditLog('EXPORTACION', 'CSV-EXCEL', filename, `Exportación CSV de inventario (${items.length} artículos)`);
      if (window.app) window.app.showToast(`CSV exportado (${items.length} artículos)`, 'success');
    } catch (err) {
      alert(`Error al exportar CSV: ${err.message || err}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  sqlEscape(val) {
    if (val === null || val === undefined || val === '') return 'NULL';
    return `'${String(val).replace(/'/g, "''")}'`;
  }

  async exportItemsSql() {
    if (!this.requireAdminOnline()) return;
    const btn = document.getElementById('btn-db-export-sql');
    if (btn) btn.disabled = true;

    try {
      const items = await this.fetchAllTableRows('items', 'code', true);
      if (items.length === 0) {
        alert('No hay artículos en public.items para exportar.');
        return;
      }

      const valuesLines = items.map(it =>
        `  (${this.sqlEscape(it.code)}, ${this.sqlEscape(it.serial_number)}, ${this.sqlEscape(it.name)}, ${this.sqlEscape(it.category || 'Incendios e Industrial')}, ${this.sqlEscape(it.warehouse_id || 'alm-principal')}, ${this.sqlEscape(it.location_shelf || 'A.1')}, ${this.sqlEscape(it.mfg_date)}, ${this.sqlEscape(it.use_date)}, ${this.sqlEscape(it.supplier)}, ${this.sqlEscape(it.status || 'disponible')}, ${this.sqlEscape(it.observations)}, ${Number(it.use_count || 0)})`
      );

      const sqlText = `-- KRONOS Snapshot SQL (${new Date().toISOString()})\n-- Total artículos: ${items.length}\n\nINSERT INTO public.items (\n  code, serial_number, name, category, warehouse_id, location_shelf,\n  mfg_date, use_date, supplier, status, observations, use_count\n)\nVALUES\n${valuesLines.join(',\n')}\nON CONFLICT (code) DO UPDATE SET\n  serial_number = EXCLUDED.serial_number,\n  name = EXCLUDED.name,\n  category = EXCLUDED.category,\n  warehouse_id = EXCLUDED.warehouse_id,\n  location_shelf = EXCLUDED.location_shelf,\n  mfg_date = EXCLUDED.mfg_date,\n  use_date = EXCLUDED.use_date,\n  supplier = EXCLUDED.supplier,\n  status = EXCLUDED.status,\n  observations = EXCLUDED.observations,\n  use_count = EXCLUDED.use_count;\n`;

      const filename = `kronos-items-${this.getDateStamp()}.sql`;
      this.downloadBlob(sqlText, filename, 'application/sql;charset=utf-8');
      window.store.addAuditLog('EXPORTACION', 'SQL', filename, `Script SQL exportado (${items.length} artículos)`);
      if (window.app) window.app.showToast(`SQL exportado (${items.length} artículos)`, 'success');
    } catch (err) {
      alert(`Error al exportar SQL: ${err.message || err}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  normalizeDateValue(val) {
    if (!val) return null;
    const s = String(val).trim();
    if (!s) return null;
    if (/^\d{4}$/.test(s)) return `${s}-01-01`;
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const d = new Date(s);
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    return null;
  }

  normalizeItemRecord(raw, idx) {
    const validStatuses = ['disponible', 'sacado', 'extraviado', 'mantenimiento', 'baja'];
    const rawStatus = String(raw.status || 'disponible').trim().toLowerCase();
    const status = validStatuses.includes(rawStatus) ? rawStatus : 'disponible';

    const name = String(raw.name || raw.material || '').trim();
    if (!name) return null;

    const code = String(raw.code || raw.nro_interno || raw.numero_interno || `IMP-${idx + 1}`).trim();
    return {
      code,
      serial_number: raw.serial_number ? String(raw.serial_number).trim() : null,
      name,
      category: String(raw.category || 'Incendios e Industrial').trim(),
      warehouse_id: String(raw.warehouse_id || 'alm-principal').trim(),
      location_shelf: String(raw.location_shelf || 'A.1').trim(),
      mfg_date: this.normalizeDateValue(raw.mfg_date),
      use_date: this.normalizeDateValue(raw.use_date),
      supplier: raw.supplier ? String(raw.supplier).trim() : null,
      status,
      observations: raw.observations ? String(raw.observations).trim() : null,
      use_count: Number.isFinite(Number(raw.use_count)) ? Number(raw.use_count) : 0
    };
  }

  parseCsvText(csvText) {
    const clean = csvText.replace(/^\uFEFF/, '');
    const rows = [];
    let currentRow = [];
    let currentField = '';
    let inQuotes = false;

    // Detectar delimitador en la primera línea (; o ,)
    const firstLine = clean.split(/\r?\n/)[0] || '';
    const semiCount = (firstLine.match(/;/g) || []).length;
    const commaCount = (firstLine.match(/,/g) || []).length;
    const sep = semiCount >= commaCount ? ';' : ',';

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"' && clean[i + 1] === '"') {
          currentField += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          currentField += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === sep) {
          currentRow.push(currentField);
          currentField = '';
        } else if (ch === '\r' || ch === '\n') {
          if (ch === '\r' && clean[i + 1] === '\n') i++;
          currentRow.push(currentField);
          if (currentRow.some(c => c.trim() !== '')) rows.push(currentRow);
          currentRow = [];
          currentField = '';
        } else {
          currentField += ch;
        }
      }
    }
    if (currentField !== '' || currentRow.length > 0) {
      currentRow.push(currentField);
      if (currentRow.some(c => c.trim() !== '')) rows.push(currentRow);
    }

    if (rows.length < 2) {
      throw new Error('El archivo CSV debe tener cabecera y al menos una fila de datos.');
    }

    const headerMap = {
      code: 'code', 'código': 'code', 'codigo': 'code', 'nº interno': 'code', 'nro interno': 'code', 'numero interno': 'code',
      serial_number: 'serial_number', 'nº de serie': 'serial_number', 'numero de serie': 'serial_number', 'serie': 'serial_number',
      name: 'name', 'material': 'name', 'nombre': 'name',
      category: 'category', 'familia': 'category', 'familia profesional': 'category', 'categoria': 'category', 'categoría': 'category',
      warehouse_id: 'warehouse_id', 'almacen': 'warehouse_id', 'almacén': 'warehouse_id',
      location_shelf: 'location_shelf', 'ubicacion': 'location_shelf', 'ubicación': 'location_shelf', 'seccion': 'location_shelf', 'sección': 'location_shelf', 'balda': 'location_shelf',
      mfg_date: 'mfg_date', 'f. fabricacion': 'mfg_date', 'fecha fabricacion': 'mfg_date',
      use_date: 'use_date', 'f. pta uso': 'use_date', 'f. alta': 'use_date',
      supplier: 'supplier', 'origen': 'supplier', 'proveedor': 'supplier',
      status: 'status', 'estado': 'status',
      observations: 'observations', 'observacion': 'observations', 'observación': 'observations', 'observaciones': 'observations',
      use_count: 'use_count', 'usos': 'use_count'
    };

    const rawHeaders = rows[0].map(h => headerMap[h.trim().toLowerCase()] || h.trim().toLowerCase());
    const parsedItems = [];

    for (let r = 1; r < rows.length; r++) {
      const obj = {};
      rawHeaders.forEach((key, colIdx) => {
        obj[key] = rows[r][colIdx] !== undefined ? rows[r][colIdx] : '';
      });
      const norm = this.normalizeItemRecord(obj, r - 1);
      if (norm) parsedItems.push(norm);
    }

    return { items: parsedItems, checkouts: [], audit_logs: [], profiles: [] };
  }

  parseImportContent(fileName, text) {
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.csv')) {
      return this.parseCsvText(text);
    }

    const parsed = JSON.parse(text);
    const tables = parsed && parsed.tables ? parsed.tables : (Array.isArray(parsed) ? { items: parsed } : parsed);
    if (!tables || typeof tables !== 'object') {
      throw new Error('Formato JSON no reconocido. Debe ser un backup de KRONOS o un listado de artículos.');
    }

    const rawItems = Array.isArray(tables.items) ? tables.items : [];
    const items = rawItems.map((it, idx) => this.normalizeItemRecord(it, idx)).filter(Boolean);
    const checkouts = Array.isArray(tables.checkouts) ? tables.checkouts : [];
    const auditLogs = Array.isArray(tables.audit_logs) ? tables.audit_logs : [];
    const profiles = Array.isArray(tables.profiles) ? tables.profiles : [];

    return { items, checkouts, audit_logs: auditLogs, profiles };
  }

  async handleFileSelection(file) {
    const previewEl = document.getElementById('db-import-preview');
    const btnRun = document.getElementById('btn-db-import-run');
    const btnClear = document.getElementById('btn-db-import-clear');

    try {
      const text = await file.text();
      const payload = this.parseImportContent(file.name, text);
      const totalRows = payload.items.length + payload.checkouts.length + payload.audit_logs.length + payload.profiles.length;

      if (totalRows === 0) {
        throw new Error('No se encontraron registros válidos en el archivo seleccionado.');
      }

      this.pendingPayload = payload;
      this.pendingFileName = file.name;

      if (previewEl) {
        previewEl.style.display = 'block';
        previewEl.innerHTML = `
          <div style="font-weight: 600; color: var(--sb-green); margin-bottom: 6px;">Archivo listo para importar: ${file.name}</div>
          <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 4px; color: var(--sb-text-muted);">
            <div>&bull; Artículos (<code>items</code>): <b style="color:var(--sb-text-main);">${payload.items.length}</b></div>
            <div>&bull; Salidas (<code>checkouts</code>): <b style="color:var(--sb-text-main);">${payload.checkouts.length}</b></div>
            <div>&bull; Logs (<code>audit_logs</code>): <b style="color:var(--sb-text-main);">${payload.audit_logs.length}</b></div>
            <div>&bull; Usuarios (<code>profiles</code>): <b style="color:var(--sb-text-main);">${payload.profiles.length}</b></div>
          </div>
        `;
      }

      if (btnRun) btnRun.disabled = false;
      if (btnClear) btnClear.style.display = 'inline-flex';
    } catch (err) {
      this.clearImportSelection();
      alert(`No se pudo leer el archivo "${file.name}": ${err.message}`);
    }
  }

  clearImportSelection() {
    this.pendingPayload = null;
    this.pendingFileName = '';
    const fileInput = document.getElementById('db-import-file');
    const previewEl = document.getElementById('db-import-preview');
    const progressWrap = document.getElementById('db-import-progress-wrap');
    const btnRun = document.getElementById('btn-db-import-run');
    const btnClear = document.getElementById('btn-db-import-clear');

    if (fileInput) fileInput.value = '';
    if (previewEl) {
      previewEl.style.display = 'none';
      previewEl.innerHTML = '';
    }
    if (progressWrap) progressWrap.style.display = 'none';
    if (btnRun) btnRun.disabled = true;
    if (btnClear) btnClear.style.display = 'none';
  }

  async runImport() {
    if (!this.requireAdminOnline() || !this.pendingPayload || this.isImporting) return;

    const modeSelect = document.getElementById('db-import-mode');
    const ignoreDupes = modeSelect && modeSelect.value === 'insert_ignore';
    const { items, checkouts, audit_logs: auditLogs, profiles } = this.pendingPayload;
    const total = items.length + checkouts.length + auditLogs.length + profiles.length;

    if (!confirm(`¿Importar ${total} registro(s) desde "${this.pendingFileName}" a Supabase?`)) return;

    this.isImporting = true;
    const btnRun = document.getElementById('btn-db-import-run');
    const progressWrap = document.getElementById('db-import-progress-wrap');
    const progressLabel = document.getElementById('db-import-progress-label');
    const progressPct = document.getElementById('db-import-progress-pct');
    const progressBar = document.getElementById('db-import-progress-bar');

    if (btnRun) btnRun.disabled = true;
    if (progressWrap) progressWrap.style.display = 'block';

    const client = window.supabaseService.client;
    let processed = 0;
    const updateProgress = (label) => {
      const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 100;
      if (progressLabel) progressLabel.textContent = label;
      if (progressPct) progressPct.textContent = `${pct}%`;
      if (progressBar) progressBar.style.width = `${pct}%`;
    };

    try {
      const batchSize = 200;

      // 1. Profiles
      for (let i = 0; i < profiles.length; i += batchSize) {
        const chunk = profiles.slice(i, i + batchSize).map(p => ({
          id: p.id,
          email: p.email,
          full_name: p.full_name,
          role: p.role || 'profesor',
          department: p.department || 'Emergencias y Protección Civil'
        }));
        updateProgress(`Importando perfiles (${i + 1}-${i + chunk.length})...`);
        const { error } = await client.from('profiles').upsert(chunk, { onConflict: 'email', ignoreDuplicates: ignoreDupes });
        if (error) throw new Error(`profiles: ${error.message}`);
        processed += chunk.length;
      }

      // 2. Items
      for (let i = 0; i < items.length; i += batchSize) {
        const chunk = items.slice(i, i + batchSize);
        updateProgress(`Importando artículos (${i + 1}-${i + chunk.length})...`);
        const { error } = await client.from('items').upsert(chunk, { onConflict: 'code', ignoreDuplicates: ignoreDupes });
        if (error) throw new Error(`items: ${error.message}`);
        processed += chunk.length;
      }

      // 3. Checkouts
      for (let i = 0; i < checkouts.length; i += batchSize) {
        const chunk = checkouts.slice(i, i + batchSize);
        updateProgress(`Importando salidas (${i + 1}-${i + chunk.length})...`);
        const { error } = await client.from('checkouts').upsert(chunk, { onConflict: 'id', ignoreDuplicates: ignoreDupes });
        if (error) throw new Error(`checkouts: ${error.message}`);
        processed += chunk.length;
      }

      // 4. Audit logs
      for (let i = 0; i < auditLogs.length; i += batchSize) {
        const chunk = auditLogs.slice(i, i + batchSize);
        updateProgress(`Importando logs (${i + 1}-${i + chunk.length})...`);
        const { error } = await client.from('audit_logs').upsert(chunk, { onConflict: 'id', ignoreDuplicates: ignoreDupes });
        if (error) throw new Error(`audit_logs: ${error.message}`);
        processed += chunk.length;
      }

      updateProgress('Sincronizando catálogo...');
      await window.store.trySupabaseSync(false);
      window.store.addAuditLog('IMPORTACION', 'BACKUP', this.pendingFileName, `Importación completada (${items.length} artículos, ${checkouts.length} salidas, ${auditLogs.length} logs, ${profiles.length} perfiles)`);

      this.refreshCounts();
      this.clearImportSelection();
      if (window.app) window.app.showToast(`Importación completada (${total} registros)`, 'success');
    } catch (err) {
      alert(`Error durante la importación a Supabase: ${err.message || err}`);
      if (btnRun) btnRun.disabled = false;
    } finally {
      this.isImporting = false;
    }
  }
}

window.dbToolsManager = new DbToolsManager();
