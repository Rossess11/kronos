/**
 * KRONOS - REGISTRO SEMANAL POR MAPAS INTERACTIVOS
 * Permite comprobar físicamente el inventario zona a zona sobre los planos de instalaciones
 * y generar un informe final de conformidad o discrepancias guardado en public.audit_logs.
 */

class WeeklyCheckManager {
  constructor() {
    this.storageKey = 'kronos_weekly_check_draft';
    this.currentWarehouseId = 'alm-principal';
    this.selectedZoneId = null;
    this.searchQuery = '';
    this.startedAt = new Date().toISOString();
    // { [itemKey]: { status: 'ok'|'missing'|'issue', note: string, checkedAt: string, checkedBy: string } }
    this.checks = {};
  }

  init() {
    this.loadDraft();
    this.bindEvents();
    this.render();
  }

  getItemKey(item) {
    if (!item) return '';
    return item.id || item.code || '';
  }

  loadDraft() {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        this.checks = parsed.checks && typeof parsed.checks === 'object' ? parsed.checks : {};
        this.startedAt = parsed.startedAt || this.startedAt;
      }
    } catch (e) {
      console.warn('No se pudo cargar el borrador del registro semanal:', e);
    }
  }

  saveDraft() {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify({
        startedAt: this.startedAt,
        updatedAt: new Date().toISOString(),
        checks: this.checks
      }));
    } catch (e) {
      console.warn('No se pudo guardar el borrador del registro semanal:', e);
    }
  }

  bindEvents() {
    const searchInput = document.getElementById('wc-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.searchQuery = e.target.value.toLowerCase().trim();
        this.renderZoneChecklist();
      });
    }

    const markZoneBtn = document.getElementById('btn-wc-mark-zone-ok');
    if (markZoneBtn) {
      markZoneBtn.addEventListener('click', () => {
        this.markActiveZoneAllOk();
      });
    }

    const resetBtn = document.getElementById('btn-wc-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        this.resetDraft();
      });
    }

    const headerReportBtn = document.getElementById('btn-wc-generate-report');
    if (headerReportBtn) {
      headerReportBtn.addEventListener('click', () => {
        this.finishAndGenerateReport();
      });
    }

    const footerReportBtn = document.getElementById('btn-wc-footer-report');
    if (footerReportBtn) {
      footerReportBtn.addEventListener('click', () => {
        this.finishAndGenerateReport();
      });
    }
  }

  /**
   * Calcula métricas de checklist para una zona concreta.
   */
  getZoneStats(wh, zoneId) {
    const items = window.store ? window.store.getItemsInZone(wh, zoneId) : [];
    let ok = 0;
    let missing = 0;
    let issue = 0;
    let pending = 0;

    items.forEach(item => {
      const entry = this.checks[this.getItemKey(item)];
      const st = entry ? entry.status : 'pending';
      if (st === 'ok') ok++;
      else if (st === 'missing') missing++;
      else if (st === 'issue') issue++;
      else pending++;
    });

    const total = items.length;
    const checked = ok + missing + issue;
    let state = 'empty';
    if (total > 0) {
      if (missing > 0 || issue > 0) state = 'issue';
      else if (ok === total) state = 'ok';
      else if (checked > 0) state = 'partial';
      else state = 'pending';
    }

    return { total, checked, ok, missing, issue, pending, state };
  }

  /**
   * Calcula métricas acumuladas para un almacén recorriendo sus zonas del plano.
   */
  getWarehouseStats(wh) {
    const seen = new Set();
    let total = 0;
    let ok = 0;
    let missing = 0;
    let issue = 0;
    let pending = 0;

    (wh.zones || []).forEach(zone => {
      const items = window.store ? window.store.getItemsInZone(wh, zone.id) : [];
      items.forEach(item => {
        const key = this.getItemKey(item);
        if (!key || seen.has(key)) return;
        seen.add(key);
        total++;

        const entry = this.checks[key];
        const st = entry ? entry.status : 'pending';
        if (st === 'ok') ok++;
        else if (st === 'missing') missing++;
        else if (st === 'issue') issue++;
        else pending++;
      });
    });

    const checked = ok + missing + issue;
    return { total, checked, ok, missing, issue, pending };
  }

  /**
   * Calcula progreso global de la revisión semanal across todos los almacenes y zonas.
   */
  getGlobalStats() {
    const warehouses = (window.store && Array.isArray(window.store.warehouses)) ? window.store.warehouses : [];
    const seen = new Set();
    let total = 0;
    let ok = 0;
    let missing = 0;
    let issue = 0;
    let pending = 0;

    warehouses.forEach(wh => {
      (wh.zones || []).forEach(zone => {
        const items = window.store ? window.store.getItemsInZone(wh, zone.id) : [];
        items.forEach(item => {
          const key = this.getItemKey(item);
          if (!key || seen.has(key)) return;
          seen.add(key);
          total++;

          const entry = this.checks[key];
          const st = entry ? entry.status : 'pending';
          if (st === 'ok') ok++;
          else if (st === 'missing') missing++;
          else if (st === 'issue') issue++;
          else pending++;
        });
      });
    });

    const checked = ok + missing + issue;
    const pct = total > 0 ? Math.round((checked / total) * 100) : 0;
    return { total, checked, ok, missing, issue, pending, pct };
  }

  render() {
    if (!window.store) return;
    this.renderWarehouseTabs();
    this.renderMapAndZones();
    this.updateSummaryCounters();
  }

  renderWarehouseTabs() {
    const container = document.getElementById('wc-wh-tabs-container');
    if (!container || !window.store) return;

    container.innerHTML = '';
    window.store.warehouses.forEach(wh => {
      const stats = this.getWarehouseStats(wh);
      const isActive = wh.id === this.currentWarehouseId || (wh.altIds && wh.altIds.includes(this.currentWarehouseId));

      let progressDotColor = 'var(--sb-text-dim)';
      if (stats.total > 0) {
        if (stats.missing > 0 || stats.issue > 0) progressDotColor = '#f85149';
        else if (stats.checked === stats.total) progressDotColor = 'var(--sb-green)';
        else if (stats.checked > 0) progressDotColor = '#f59e0b';
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sb-btn ${isActive ? 'sb-btn-emerald' : 'sb-btn-subtle'}`;
      btn.style.fontSize = '11.5px';
      btn.dataset.whId = wh.id;
      btn.innerHTML = `
        <span style="width:7px; height:7px; border-radius:50%; background:${progressDotColor}; display:inline-block;"></span>
        <span>${wh.name}</span>
        <span style="opacity:0.75; font-family:var(--sb-font-mono); font-size:10.5px;">${stats.checked}/${stats.total}</span>
      `;
      btn.addEventListener('click', () => {
        this.selectWarehouse(wh.id);
      });
      container.appendChild(btn);
    });
  }

  selectWarehouse(whId) {
    this.currentWarehouseId = whId;
    this.selectedZoneId = null;
    this.searchQuery = '';
    const searchInput = document.getElementById('wc-search-input');
    if (searchInput) searchInput.value = '';
    this.render();
  }

  renderMapAndZones() {
    const wh = window.store.warehouses.find(
      w => w.id === this.currentWarehouseId || (w.altIds && w.altIds.includes(this.currentWarehouseId))
    );
    if (!wh) return;

    const titleElem = document.getElementById('wc-wh-title');
    const mapImg = document.getElementById('wc-map-img');
    const hotspotsLayer = document.getElementById('wc-map-hotspots-layer');
    const pillsContainer = document.getElementById('wc-zones-pills-container');
    const zonesCountPill = document.getElementById('wc-zones-count-pill');

    if (titleElem) titleElem.textContent = wh.name;
    if (mapImg) {
      mapImg.src = wh.mapImage;
      mapImg.alt = wh.name;
    }
    if (zonesCountPill) {
      zonesCountPill.textContent = `${wh.zones ? wh.zones.length : 0} zonas`;
    }

    if (hotspotsLayer) {
      hotspotsLayer.innerHTML = '';
      (wh.zones || []).forEach(zone => {
        const stats = this.getZoneStats(wh, zone.id);
        const hotspot = document.createElement('div');
        hotspot.className = 'sb-map-hotspot';
        hotspot.dataset.zoneId = zone.id;

        if (stats.state === 'ok') hotspot.classList.add('wc-zone-ok');
        else if (stats.state === 'issue') hotspot.classList.add('wc-zone-issue');
        else if (stats.state === 'partial') hotspot.classList.add('wc-zone-partial');
        else if (stats.total > 0) hotspot.classList.add('has-items');

        if (this.selectedZoneId === zone.id) hotspot.classList.add('active');

        hotspot.style.left = `${zone.left}%`;
        hotspot.style.top = `${zone.top}%`;
        hotspot.style.width = `${zone.width}%`;
        hotspot.style.height = `${zone.height}%`;

        let tooltipText = `${zone.name} • Vacía`;
        if (stats.total > 0) {
          tooltipText = `${zone.name} • ${stats.checked}/${stats.total} revisados (${stats.ok} OK, ${stats.missing} faltan, ${stats.issue} incid.)`;
        }

        hotspot.innerHTML = `
          <div class="sb-hotspot-tooltip">${tooltipText}</div>
          ${stats.total > 0 ? `<span class="sb-hotspot-pin">${stats.checked}/${stats.total}</span>` : ''}
        `;

        hotspot.addEventListener('click', (e) => {
          e.stopPropagation();
          this.selectZone(wh.id, zone.id);
        });
        hotspotsLayer.appendChild(hotspot);
      });
    }

    if (pillsContainer) {
      pillsContainer.innerHTML = '';
      (wh.zones || []).forEach(zone => {
        const stats = this.getZoneStats(wh, zone.id);
        const dotColor = stats.state === 'ok' ? 'var(--sb-green)' :
                         stats.state === 'issue' ? '#f85149' :
                         stats.state === 'partial' ? '#f59e0b' :
                         stats.total > 0 ? '#6b7280' : 'var(--sb-text-dim)';

        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `sb-zone-pill-btn${this.selectedZoneId === zone.id ? ' active' : ''}`;
        pill.dataset.zoneId = zone.id;
        pill.title = zone.name;
        pill.innerHTML = `
          <span style="display:inline-block; width:6px; height:6px; border-radius:50%; background:${dotColor};"></span>
          <span>${zone.id}</span>
          <span style="opacity:0.75; font-size:10px;">(${stats.checked}/${stats.total})</span>
        `;
        pill.addEventListener('click', () => {
          this.selectZone(wh.id, zone.id);
        });
        pillsContainer.appendChild(pill);
      });
    }

    if (!this.selectedZoneId && wh.zones && wh.zones.length > 0) {
      const firstPopulated = wh.zones.find(z => window.store.getItemsInZone(wh, z.id).length > 0);
      this.selectedZoneId = firstPopulated ? firstPopulated.id : wh.zones[0].id;
    }

    this.selectZone(wh.id, this.selectedZoneId);
  }

  selectZone(whId, zoneId) {
    const wh = window.store.warehouses.find(w => w.id === whId || (w.altIds && w.altIds.includes(whId)));
    if (!wh || !zoneId) return;

    this.selectedZoneId = zoneId;
    const zoneObj = wh.zones.find(z => z.id === zoneId) || { id: zoneId, name: zoneId, sector: wh.name };

    document.querySelectorAll('#wc-map-hotspots-layer .sb-map-hotspot').forEach(el => {
      el.classList.toggle('active', el.dataset.zoneId === zoneId);
    });
    document.querySelectorAll('#wc-zones-pills-container .sb-zone-pill-btn').forEach(el => {
      el.classList.toggle('active', el.dataset.zoneId === zoneId);
    });

    const sectorTag = document.getElementById('wc-sector-tag');
    const titleElem = document.getElementById('wc-inspector-title');
    if (sectorTag) sectorTag.textContent = zoneObj.sector || wh.name;
    if (titleElem) titleElem.textContent = zoneObj.name;

    this.renderZoneChecklist();
  }

  renderZoneChecklist() {
    const wh = window.store.warehouses.find(
      w => w.id === this.currentWarehouseId || (w.altIds && w.altIds.includes(this.currentWarehouseId))
    );
    const itemsList = document.getElementById('wc-items-container');
    const zoneProgressBadge = document.getElementById('wc-zone-progress-badge');
    const subtitle = document.getElementById('wc-inspector-subtitle');
    if (!wh || !this.selectedZoneId || !itemsList) return;

    const stats = this.getZoneStats(wh, this.selectedZoneId);
    if (zoneProgressBadge) {
      zoneProgressBadge.textContent = `${stats.ok} / ${stats.total} OK`;
      zoneProgressBadge.className = 'sb-badge ' + (
        stats.state === 'ok' ? 'disponible' :
        stats.state === 'issue' ? 'extraviado' :
        stats.state === 'partial' ? 'sacado' : ''
      );
    }
    if (subtitle) {
      subtitle.textContent = stats.total === 0
        ? 'Zona vacía en catálogo'
        : `${stats.checked}/${stats.total} revisados • ${stats.missing} faltan • ${stats.issue} incidencias`;
    }

    let items = window.store.getItemsInZone(wh, this.selectedZoneId);
    if (this.searchQuery) {
      const q = this.searchQuery;
      items = items.filter(it =>
        (it.name && it.name.toLowerCase().includes(q)) ||
        (it.code && it.code.toLowerCase().includes(q)) ||
        (it.category && it.category.toLowerCase().includes(q))
      );
    }

    itemsList.innerHTML = '';
    if (items.length === 0) {
      itemsList.innerHTML = `
        <div style="text-align:center; padding: 2rem 1rem; color:var(--sb-text-dim); font-size:12px; background:var(--sb-bg-canvas); border-radius:4px; border:1px dashed var(--sb-border-subtle);">
          ${this.searchQuery ? 'No hay artículos que coincidan con el filtro en esta zona.' : 'No hay artículos asignados a esta zona en catálogo.'}
        </div>
      `;
      return;
    }

    items.forEach(item => {
      const key = this.getItemKey(item);
      const entry = this.checks[key] || { status: 'pending', note: '' };
      const st = entry.status;

      let sysBadge = '<span class="sb-badge disponible" style="font-size:9.5px;">disponible</span>';
      if (item.status === 'sacado') {
        sysBadge = `<span class="sb-badge sacado" style="font-size:9.5px;">en uso${item.current_borrower ? ' (' + item.current_borrower.split('(')[0].trim() + ')' : ''}</span>`;
      } else if (item.status === 'mantenimiento') {
        sysBadge = '<span class="sb-badge mantenimiento" style="font-size:9.5px;">mantenimiento</span>';
      } else if (item.status === 'extraviado') {
        sysBadge = '<span class="sb-badge extraviado" style="font-size:9.5px;">extraviado</span>';
      }

      const card = document.createElement('div');
      card.className = `sb-wc-item-card${st !== 'pending' ? ' state-' + st : ''}`;

      const showNoteInput = st === 'missing' || st === 'issue' || Boolean(entry.note);

      card.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
          <span style="font-family:var(--sb-font-mono); font-size:11px; color:var(--sb-green); font-weight:600;">${item.code}</span>
          ${sysBadge}
        </div>
        <div style="font-size:12px; font-weight:500; color:var(--sb-text-main); line-height:1.3;">${item.name}</div>
        <div style="font-size:10.5px; color:var(--sb-text-dim);">${item.category || '-'}</div>
        <div class="sb-wc-toggle-group">
          <button type="button" class="sb-wc-btn${st === 'ok' ? ' active-ok' : ''}" data-status="ok" title="Material comprobado en su sitio">
            ✓ En su sitio
          </button>
          <button type="button" class="sb-wc-btn${st === 'missing' ? ' active-missing' : ''}" data-status="missing" title="Material no localizado en esta ubicación">
            ✕ No está
          </button>
          <button type="button" class="sb-wc-btn${st === 'issue' ? ' active-issue' : ''}" data-status="issue" title="Material dañado, incompleto o con incidencia">
            ⚠ Incidencia
          </button>
        </div>
        ${showNoteInput ? `
          <input type="text" class="sb-form-input wc-item-note-input" placeholder="Detalle / observación para el informe..." style="font-size:11px; padding:4px 8px; height:27px;" value="${this.escapeAttr(entry.note || '')}">
        ` : ''}
      `;

      card.querySelectorAll('.sb-wc-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const targetStatus = btn.dataset.status;
          const nextStatus = st === targetStatus ? 'pending' : targetStatus;
          this.setItemCheckStatus(item, nextStatus);
        });
      });

      const noteInput = card.querySelector('.wc-item-note-input');
      if (noteInput) {
        noteInput.addEventListener('input', (e) => {
          this.setItemCheckNote(item, e.target.value);
        });
      }

      itemsList.appendChild(card);
    });
  }

  setItemCheckStatus(item, status) {
    const key = this.getItemKey(item);
    if (!key) return;

    if (status === 'pending') {
      delete this.checks[key];
    } else {
      const prevNote = this.checks[key] ? this.checks[key].note : '';
      const actor = (window.store && window.store.currentUser) ? window.store.currentUser.full_name : 'Profesor';
      this.checks[key] = {
        status,
        note: prevNote || '',
        checkedAt: new Date().toISOString(),
        checkedBy: actor
      };
    }

    this.saveDraft();
    this.renderWarehouseTabs();
    this.refreshHotspotAndPillBadges();
    this.renderZoneChecklist();
    this.updateSummaryCounters();
  }

  setItemCheckNote(item, noteText) {
    const key = this.getItemKey(item);
    if (!key || !this.checks[key]) return;
    this.checks[key].note = noteText;
    this.saveDraft();
  }

  markActiveZoneAllOk() {
    if (!window.store || !this.selectedZoneId) return;
    const wh = window.store.warehouses.find(
      w => w.id === this.currentWarehouseId || (w.altIds && w.altIds.includes(this.currentWarehouseId))
    );
    if (!wh) return;

    const items = window.store.getItemsInZone(wh, this.selectedZoneId);
    if (items.length === 0) {
      if (window.app) window.app.showToast('No hay artículos en esta zona para marcar.', 'warning');
      return;
    }

    const hasExistingDiscrepancy = items.some(it => {
      const e = this.checks[this.getItemKey(it)];
      return e && (e.status === 'missing' || e.status === 'issue');
    });

    if (hasExistingDiscrepancy) {
      if (!confirm('Hay artículos marcados con falta o incidencia en esta zona. ¿Deseas marcarlos todos como "En su sitio" igualmente?')) {
        return;
      }
    }

    const actor = window.store.currentUser ? window.store.currentUser.full_name : 'Profesor';
    const nowIso = new Date().toISOString();

    items.forEach(item => {
      const key = this.getItemKey(item);
      if (!key) return;
      this.checks[key] = {
        status: 'ok',
        note: '',
        checkedAt: nowIso,
        checkedBy: actor
      };
    });

    this.saveDraft();
    this.renderWarehouseTabs();
    this.refreshHotspotAndPillBadges();
    this.renderZoneChecklist();
    this.updateSummaryCounters();
    if (window.app) {
      window.app.showToast(`${items.length} artículo(s) de ${this.selectedZoneId} marcados como En su sitio`, 'success');
    }
  }

  refreshHotspotAndPillBadges() {
    const wh = window.store.warehouses.find(
      w => w.id === this.currentWarehouseId || (w.altIds && w.altIds.includes(this.currentWarehouseId))
    );
    if (!wh) return;

    (wh.zones || []).forEach(zone => {
      const stats = this.getZoneStats(wh, zone.id);
      const hotspot = document.querySelector(`#wc-map-hotspots-layer .sb-map-hotspot[data-zone-id="${CSS.escape(zone.id)}"]`);
      if (hotspot) {
        hotspot.classList.remove('wc-zone-ok', 'wc-zone-partial', 'wc-zone-issue', 'has-items');
        if (stats.state === 'ok') hotspot.classList.add('wc-zone-ok');
        else if (stats.state === 'issue') hotspot.classList.add('wc-zone-issue');
        else if (stats.state === 'partial') hotspot.classList.add('wc-zone-partial');
        else if (stats.total > 0) hotspot.classList.add('has-items');

        const pin = hotspot.querySelector('.sb-hotspot-pin');
        if (pin) pin.textContent = `${stats.checked}/${stats.total}`;

        const tooltip = hotspot.querySelector('.sb-hotspot-tooltip');
        if (tooltip) {
          tooltip.textContent = stats.total > 0
            ? `${zone.name} • ${stats.checked}/${stats.total} revisados (${stats.ok} OK, ${stats.missing} faltan, ${stats.issue} incid.)`
            : `${zone.name} • Vacía`;
        }
      }

      const pill = document.querySelector(`#wc-zones-pills-container .sb-zone-pill-btn[data-zone-id="${CSS.escape(zone.id)}"]`);
      if (pill) {
        const dotColor = stats.state === 'ok' ? 'var(--sb-green)' :
                         stats.state === 'issue' ? '#f85149' :
                         stats.state === 'partial' ? '#f59e0b' :
                         stats.total > 0 ? '#6b7280' : 'var(--sb-text-dim)';
        const spans = pill.querySelectorAll('span');
        if (spans[0]) spans[0].style.background = dotColor;
        if (spans[2]) spans[2].textContent = `(${stats.checked}/${stats.total})`;
      }
    });
  }

  updateSummaryCounters() {
    const g = this.getGlobalStats();
    const badge = document.getElementById('wc-global-progress-badge');
    const barFill = document.getElementById('wc-progress-bar-fill');
    const cOk = document.getElementById('wc-cnt-ok');
    const cMissing = document.getElementById('wc-cnt-missing');
    const cIssue = document.getElementById('wc-cnt-issue');
    const cPending = document.getElementById('wc-cnt-pending');

    if (badge) badge.textContent = `${g.checked} / ${g.total} comprobados (${g.pct}%)`;
    if (barFill) barFill.style.width = `${g.pct}%`;
    if (cOk) cOk.textContent = g.ok;
    if (cMissing) cMissing.textContent = g.missing;
    if (cIssue) cIssue.textContent = g.issue;
    if (cPending) cPending.textContent = g.pending;
  }

  resetDraft() {
    const g = this.getGlobalStats();
    if (g.checked === 0) {
      if (window.app) window.app.showToast('El checklist ya está vacío.', 'warning');
      return;
    }
    if (!confirm('¿Reiniciar toda la comprobación semanal actual? Se borrarán las marcas locales pendientes de informe.')) {
      return;
    }
    this.checks = {};
    this.startedAt = new Date().toISOString();
    this.saveDraft();
    this.render();
    if (window.app) window.app.showToast('Checklist semanal reiniciado', 'success');
  }

  /**
   * Construye la estructura de datos completa para guardar auditoría y generar el informe HTML/PDF.
   */
  buildReportData() {
    const warehouses = (window.store && Array.isArray(window.store.warehouses)) ? window.store.warehouses : [];
    const globalSummary = this.getGlobalStats();

    let overallLabel = 'TODO CONFORME (100% VERIFICADO)';
    let overallStatus = 'ok';
    if (globalSummary.missing > 0 || globalSummary.issue > 0) {
      overallLabel = 'CON DISCREPANCIAS DETECTADAS';
      overallStatus = 'issue';
    } else if (globalSummary.pending > 0) {
      overallLabel = 'REVISIÓN PARCIAL (SIN INCIDENCIAS DETECTADAS)';
      overallStatus = 'partial';
    }

    const discrepancies = [];
    const warehouseBreakdown = [];
    const seenDiscrepancyKeys = new Set();

    warehouses.forEach(wh => {
      const whStats = this.getWarehouseStats(wh);
      const zoneRows = [];

      (wh.zones || []).forEach(zone => {
        const zItems = window.store ? window.store.getItemsInZone(wh, zone.id) : [];
        if (zItems.length === 0) return;

        const zStats = this.getZoneStats(wh, zone.id);
        zoneRows.push({
          zoneId: zone.id,
          zoneName: zone.name,
          sector: zone.sector || '',
          ...zStats
        });

        zItems.forEach(item => {
          const key = this.getItemKey(item);
          const entry = this.checks[key];
          if (!entry || (entry.status !== 'missing' && entry.status !== 'issue')) return;
          if (seenDiscrepancyKeys.has(key)) return;
          seenDiscrepancyKeys.add(key);

          discrepancies.push({
            warehouseName: wh.name,
            zoneId: zone.id,
            zoneName: zone.name,
            code: item.code,
            name: item.name,
            category: item.category || '-',
            systemStatus: item.status || 'disponible',
            currentBorrower: item.current_borrower || null,
            checkStatus: entry.status,
            note: entry.note || ''
          });
        });
      });

      warehouseBreakdown.push({
        id: wh.id,
        name: wh.name,
        ...whStats,
        zones: zoneRows
      });
    });

    return {
      generatedAt: new Date().toISOString(),
      startedAt: this.startedAt,
      overallLabel,
      overallStatus,
      summary: globalSummary,
      discrepancies,
      warehouseBreakdown
    };
  }

  finishAndGenerateReport() {
    if (!window.store) return;
    const report = this.buildReportData();
    if (report.summary.checked === 0) {
      alert('Marca al menos un material o zona antes de finalizar y generar el informe semanal.');
      return;
    }

    const s = report.summary;
    const details = `Estado: ${report.overallLabel}. Comprobados ${s.checked}/${s.total} (${s.pct}%) | En sitio: ${s.ok} | Faltan: ${s.missing} | Incidencias: ${s.issue} | Pendientes: ${s.pending}`;

    if (window.store.requireSupabase()) {
      window.store.addAuditLog(
        'REVISION_SEMANAL',
        'SEMANAL',
        `Registro Semanal (${s.checked}/${s.total})`,
        details,
        null
      );
      if (window.auditManager) window.auditManager.renderLogs();
    }

    this.openWeeklyReportWindow(report);
    if (window.app) {
      window.app.showToast('Registro semanal guardado en auditoría e informe generado', 'success');
    }
  }

  escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  escapeAttr(str) {
    return this.escapeHtml(str).replace(/'/g, '&#39;');
  }

  openWeeklyReportWindow(report) {
    const printWin = window.open('', '_blank');
    if (!printWin) {
      alert('Permite las ventanas emergentes para abrir e imprimir el Informe Semanal en PDF.');
      return;
    }

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const reportCode = `RS-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    const user = (window.store && window.store.currentUser) ? window.store.currentUser : { full_name: 'Usuario', email: '' };
    const s = report.summary;

    const bannerStyle = report.overallStatus === 'ok'
      ? 'background:#ecfdf5; border:2px solid #059669; color:#065f46;'
      : report.overallStatus === 'issue'
        ? 'background:#fef2f2; border:2px solid #dc2626; color:#991b1b;'
        : 'background:#fffbeb; border:2px solid #d97706; color:#92400e;';

    const discrepanciesRows = report.discrepancies.length > 0
      ? report.discrepancies.map(d => {
          const typeLabel = d.checkStatus === 'missing' ? 'NO ESTÁ (FALTA)' : 'INCIDENCIA';
          const typeColor = d.checkStatus === 'missing' ? '#b91c1c' : '#b45309';
          return `
            <tr>
              <td style="padding:6px; border:1px solid #d1d5db; font-family:monospace;">${this.escapeHtml(d.code)}</td>
              <td style="padding:6px; border:1px solid #d1d5db;"><b>${this.escapeHtml(d.name)}</b><br><small style="color:#6b7280;">${this.escapeHtml(d.category)}</small></td>
              <td style="padding:6px; border:1px solid #d1d5db;">${this.escapeHtml(d.warehouseName)}<br><small style="color:#4b5563;">Sección: <b>${this.escapeHtml(d.zoneId)}</b></small></td>
              <td style="padding:6px; border:1px solid #d1d5db; text-transform:uppercase; font-size:10px;">${this.escapeHtml(d.systemStatus)}${d.currentBorrower ? '<br><small>' + this.escapeHtml(d.currentBorrower.split('(')[0]) + '</small>' : ''}</td>
              <td style="padding:6px; border:1px solid #d1d5db; font-weight:700; color:${typeColor};">${typeLabel}</td>
              <td style="padding:6px; border:1px solid #d1d5db;">${this.escapeHtml(d.note || '-')}</td>
            </tr>
          `;
        }).join('')
      : `<tr><td colspan="6" style="padding:12px; border:1px solid #d1d5db; text-align:center; color:#065f46; font-weight:600;">No se han registrado faltas ni incidencias en los materiales comprobados.</td></tr>`;

    const warehouseRows = report.warehouseBreakdown.map(w => `
      <tr>
        <td style="padding:6px; border:1px solid #d1d5db;"><b>${this.escapeHtml(w.name)}</b></td>
        <td style="padding:6px; border:1px solid #d1d5db; text-align:center; font-family:monospace;">${w.total}</td>
        <td style="padding:6px; border:1px solid #d1d5db; text-align:center; font-family:monospace; color:#047857; font-weight:700;">${w.ok}</td>
        <td style="padding:6px; border:1px solid #d1d5db; text-align:center; font-family:monospace; color:#b91c1c; font-weight:700;">${w.missing}</td>
        <td style="padding:6px; border:1px solid #d1d5db; text-align:center; font-family:monospace; color:#b45309; font-weight:700;">${w.issue}</td>
        <td style="padding:6px; border:1px solid #d1d5db; text-align:center; font-family:monospace; color:#4b5563;">${w.pending}</td>
      </tr>
    `).join('');

    printWin.document.write(`
      <!DOCTYPE html>
      <html lang="es">
      <head>
        <meta charset="UTF-8">
        <title>Informe Semanal de Instalaciones - ${reportCode}</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 28px; color: #111827; font-size: 12px; }
          .header { border-bottom: 2px solid #111827; padding-bottom: 10px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: flex-start; }
          .banner { padding: 10px 14px; border-radius: 6px; font-weight: 700; font-size: 13px; margin-bottom: 16px; display:flex; justify-content:space-between; align-items:center; }
          .kpi-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 18px; }
          .kpi-card { border: 1px solid #d1d5db; border-radius: 6px; padding: 8px 10px; text-align: center; background: #f9fafb; }
          .kpi-num { font-size: 18px; font-weight: 700; font-family: monospace; }
          .kpi-lbl { font-size: 10px; color: #6b7280; text-transform: uppercase; margin-top: 2px; }
          h4 { margin: 16px 0 8px 0; font-size: 13px; border-left: 3px solid #111827; padding-left: 8px; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 14px; }
          th { background: #f3f4f6; padding: 7px 6px; border: 1px solid #d1d5db; text-align: left; font-size: 10.5px; text-transform: uppercase; }
          .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 28px; }
          .sig-box { border: 1px solid #d1d5db; height: 75px; padding: 8px; border-radius: 4px; font-size: 10.5px; color: #4b5563; }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <div style="font-size:17px; font-weight:700;">CIFP Hespérides &bull; Control de Almacenes KRONOS</div>
            <div style="color:#4b5563; margin-top:2px;">Informe de Registro Semanal por Instalaciones</div>
          </div>
          <div style="text-align:right; font-size:11px;">
            <div><b>Ref.:</b> ${reportCode}</div>
            <div><b>Fecha:</b> ${now.toLocaleString('es-ES')}</div>
            <div><b>Responsable:</b> ${this.escapeHtml(user.full_name)}</div>
          </div>
        </div>

        <div class="banner" style="${bannerStyle}">
          <span>DICTAMEN: ${this.escapeHtml(report.overallLabel)}</span>
          <span style="font-family:monospace;">Cobertura: ${s.checked} / ${s.total} (${s.pct}%)</span>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-num">${s.total}</div><div class="kpi-lbl">Total Catálogo</div></div>
          <div class="kpi-card"><div class="kpi-num" style="color:#047857;">${s.ok}</div><div class="kpi-lbl">En su sitio</div></div>
          <div class="kpi-card"><div class="kpi-num" style="color:#b91c1c;">${s.missing}</div><div class="kpi-lbl">No localizados</div></div>
          <div class="kpi-card"><div class="kpi-num" style="color:#b45309;">${s.issue}</div><div class="kpi-lbl">Con incidencia</div></div>
          <div class="kpi-card"><div class="kpi-num" style="color:#4b5563;">${s.pending}</div><div class="kpi-lbl">Sin revisar</div></div>
        </div>

        <h4>Resumen por Almacén / Instalación</h4>
        <table>
          <thead>
            <tr>
              <th>Instalación</th>
              <th style="text-align:center;">Total</th>
              <th style="text-align:center;">En su sitio</th>
              <th style="text-align:center;">No están</th>
              <th style="text-align:center;">Incidencias</th>
              <th style="text-align:center;">Pendientes</th>
            </tr>
          </thead>
          <tbody>${warehouseRows}</tbody>
        </table>

        <h4>Detalle de Faltas e Incidencias Detectadas (${report.discrepancies.length})</h4>
        <table>
          <thead>
            <tr>
              <th>Código</th>
              <th>Material</th>
              <th>Ubicación esperada</th>
              <th>Estado sistema</th>
              <th>Resultado revisión</th>
              <th>Observaciones</th>
            </tr>
          </thead>
          <tbody>${discrepanciesRows}</tbody>
        </table>

        <div class="signatures">
          <div class="sig-box">Firma del Profesorado / Responsable de Revisión:</div>
          <div class="sig-box">Vº Bº Coordinación / Jefatura de Departamento:</div>
        </div>
        <script>window.onload = function() { window.print(); };</script>
      </body>
      </html>
    `);
    printWin.document.close();
  }
}

window.weeklyCheckManager = new WeeklyCheckManager();
