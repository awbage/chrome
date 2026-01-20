// Check if script is already loaded
if (window.tooltipExtensionLoaded) {
    console.log('Content script already loaded');
  } else {
    window.tooltipExtensionLoaded = true;
    
    let isSelecting = false;
    let currentHoveredElement = null;
  
    let bottomPanel = null;

    const SUPABASE_URL = 'https://okvtotrptpeyayououex.supabase.co';
    const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9rdnRvdHJwdHBleWF5b3VvdWV4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU3OTcwMzEsImV4cCI6MjA4MTM3MzAzMX0.xCXIlbxOIU2AGsJQF755hbWVOtQNdiDWhhKNwyJs4b4';

    function generateId() {
      return Math.random().toString(36).slice(2, 10);
    }

    function normalizeConfig(raw) {
      if (Array.isArray(raw)) return raw;
      if (raw && typeof raw === 'object' && Array.isArray(raw.pages)) return raw.pages;
      if (raw && typeof raw === 'object' && Array.isArray(raw.tooltips)) {
        var placements = ['top', 'right', 'bottom', 'left'];
        var list = (raw.tooltips || []).map(function (t) {
          return {
            id: t.id || generateId(),
            selector: t.selector || '',
            content: t.content || t.text || '',
            placement: placements.indexOf(t.placement) >= 0 ? t.placement : 'top'
          };
        });
        return [{ id: generateId(), path: '/', tooltips: list }];
      }
      return [];
    }

    function findMatchingPage(pages, pathname) {
      return pages.find(function (p) {
        if (!p || !p.path || !Array.isArray(p.tooltips)) return false;
        return pathname === p.path || (p.path !== '/' && pathname.startsWith(p.path + '/'));
      }) || null;
    }

    function fetchProjectConfig(projectId) {
      return fetch(SUPABASE_URL + '/rest/v1/projects?id=eq.' + projectId + '&select=config', {
        method: 'GET',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: 'Bearer ' + SUPABASE_ANON_KEY,
          'Content-Type': 'application/json'
        }
      }).then(function (r) { if (!r.ok) throw new Error('fetch'); return r.json(); })
        .then(function (data) {
          if (!data || !data[0]) return null;
          return data[0].hasOwnProperty('config') ? data[0].config : null;
        });
    }

    function patchProjectConfig(projectId, config) {
      return fetch(SUPABASE_URL + '/rest/v1/projects?id=eq.' + projectId, {
        method: 'PATCH',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: 'Bearer ' + SUPABASE_ANON_KEY,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal'
        },
        body: JSON.stringify({ config: config })
      });
    }

    // Listen for messages from popup
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message.action === 'showPanel') {
        showBottomPanel();
        sendResponse({ success: true });
      } else if (message.action === 'startSelection') {
        startElementSelection();
        sendResponse({ success: true });
      } else if (message.action === 'stopSelection') {
        stopElementSelection();
        sendResponse({ success: true });
      } else if (message.action === 'hidePanel') {
        hideBottomPanel();
        sendResponse({ success: true });
      }
      return true;
    });
  
    function startElementSelection() {
      isSelecting = true;
      document.body.style.cursor = 'crosshair';
      
      // Add event listeners with capture phase to intercept early
      document.addEventListener('mousemove', handleMouseMove, { capture: true, passive: true });
      document.addEventListener('click', handleClick, { capture: true, passive: false });
      document.addEventListener('keydown', handleKeyDown, { capture: true, passive: false });
      
      console.log('Element selection started, listeners added');
    }
  
    function stopElementSelection() {
      isSelecting = false;
      document.body.style.cursor = '';
      
      // Remove highlight
      if (currentHoveredElement) {
        removeHighlight(currentHoveredElement);
        currentHoveredElement = null;
      }
      
      // Remove event listeners
      document.removeEventListener('mousemove', handleMouseMove, { capture: true });
      document.removeEventListener('click', handleClick, { capture: true });
      document.removeEventListener('keydown', handleKeyDown, { capture: true });
      
      console.log('Element selection stopped');
    }
  
    function handleMouseMove(e) {
      if (!isSelecting) return;
      
      const element = e.target;
      
      // Ignore our helper elements
      if (element.classList.contains('tooltip-highlight') || 
          element.classList.contains('tooltip-highlight-label')) return;
      
      // Remove highlight from previous element
      if (currentHoveredElement && currentHoveredElement !== element) {
        removeHighlight(currentHoveredElement);
      }
      
      // Highlight current element
      currentHoveredElement = element;
      addHighlight(element);
    }
  
    function handleClick(e) {
      if (!isSelecting) {
        console.log('Not in selection mode, ignoring click');
        return;
      }
      
      console.log('Click intercepted in selection mode');
      
      let element = e.target;
      
      // Label has pointer-events: none, so clicks should pass through it
      // But just in case, if click somehow hit the label, find the actual element
      if (element.classList.contains('tooltip-highlight-label')) {
        // Find the element that this label belongs to
        const highlightedElement = document.querySelector('.tooltip-highlight:not(.tooltip-highlight-label)');
        if (highlightedElement) {
          element = highlightedElement;
          console.log('Click was on label, using highlighted element instead');
        } else {
          console.log('Click on label but no highlighted element found, ignoring');
          return;
        }
      }
      
      // If element has tooltip-highlight class, it's the actual element we want to select
      // Remove the class temporarily to get clean selector
      const hadHighlight = element.classList.contains('tooltip-highlight');
      if (hadHighlight) {
        element.classList.remove('tooltip-highlight');
      }
      
      // Prevent default action and stop propagation FIRST
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      e.cancelBubble = true;
      
      console.log('Prevented default, generating selector for:', element);
      
      // Generate selector
      const selectorInfo = generateSmartSelector(element);
      console.log('Generated selector:', selectorInfo);
      
      // Restore highlight class if it was there
      if (hadHighlight) {
        element.classList.add('tooltip-highlight');
      }
      
      // Stop selection
      stopElementSelection();
      
      const elementData = {
        selector: selectorInfo.selector,
        reliability: selectorInfo.reliability,
        strategies: selectorInfo.strategies || [],
        elementInfo: {
          tagName: element.tagName,
          id: element.id,
          classes: Array.from(element.classList).filter(c => c !== 'tooltip-highlight'),
          text: element.textContent.trim().substring(0, 50)
        }
      };
      
      console.log('Element selected, updating panel:', elementData);
      
      // Update bottom panel with selected element
      updatePanelWithElement(elementData);
      
      return false;
    }
  
    function handleKeyDown(e) {
      if (!isSelecting) return;
      
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        stopElementSelection();
        updatePanelToInitial();
        chrome.runtime.sendMessage({ action: 'selectionCancelled' }).catch(err => {
          console.error('Error sending cancellation message:', err);
        });
      }
    }
  
    function addHighlight(element) {
      element.classList.add('tooltip-highlight');
      
      // Add label
      const label = document.createElement('div');
      label.className = 'tooltip-highlight-label';
      label.textContent = 'Click to select';
      label.style.cssText = `
        position: absolute !important;
        background: #667eea !important;
        color: white !important;
        padding: 4px 10px !important;
        border-radius: 6px !important;
        font-size: 12px !important;
        font-weight: 600 !important;
        white-space: nowrap !important;
        pointer-events: none !important;
        z-index: 999999 !important;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2) !important;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
      `;
      
      const rect = element.getBoundingClientRect();
      label.style.left = `${rect.left + window.scrollX}px`;
      label.style.top = `${rect.top + window.scrollY - 30}px`;
      
      document.body.appendChild(label);
      element._highlightLabel = label;
    }
  
    function removeHighlight(element) {
      element.classList.remove('tooltip-highlight');
      
      if (element._highlightLabel) {
        element._highlightLabel.remove();
        delete element._highlightLabel;
      }
    }
  
    // Generate SMART selector with reliability rating
    // Priority: data-* (element + ancestors) > ID > aria/title > stable classes > ancestor data-* + path > dynamic classes
    function generateSmartSelector(element) {
      const strategies = [];
      const tag = element.tagName.toLowerCase();
      
      // STRATEGY 1: data-* on element (highest priority)
      const preferredDataAttrs = ['data-testid', 'data-qa', 'data-cy', 'data-id', 'data-element', 'data-tid'];
      for (const attr of element.attributes) {
        if (!attr.name.startsWith('data-') || !attr.value) continue;
        const sel = `[${attr.name}="${escapeAttr(attr.value)}"]`;
        const score = preferredDataAttrs.includes(attr.name) ? 102 : 100;
        if (isUnique(sel)) {
          strategies.push({ selector: sel, reliability: '🟢 High (data-attribute)', score });
          continue;
        }
        // If [data-x="y"] matches several, try tag[data-x="y"]
        const selTag = `${tag}[${attr.name}="${escapeAttr(attr.value)}"]`;
        if (isUnique(selTag)) {
          strategies.push({ selector: selTag, reliability: '🟢 High (data-attribute + tag)', score: 98 });
        }
      }
      
      // STRATEGY 2: Unique ID (without dynamic patterns)
      if (element.id && !isDynamicId(element.id)) {
        const selector = `#${CSS.escape(element.id)}`;
        if (isUnique(selector)) {
          strategies.push({ selector, reliability: '🟢 High (ID)', score: 95 });
        }
      }
      
      // STRATEGY 3: aria-label, title, name, placeholder, alt
      const stableAttrs = ['aria-label', 'title', 'name', 'placeholder', 'alt'];
      for (const attr of stableAttrs) {
        const value = element.getAttribute(attr);
        if (value) {
          const selector = `[${attr}="${escapeAttr(value)}"]`;
          if (isUnique(selector)) {
            strategies.push({ selector, reliability: '🟢 High (ARIA/attribute)', score: 90 });
          }
        }
      }
      
      // STRATEGY 4: Stable classes (without hashes/numbers)
      if (element.className && typeof element.className === 'string') {
        const stableClasses = element.className.trim().split(/\s+/).filter(c => c && !isDynamicClass(c));
        if (stableClasses.length > 0) {
          const selector = tag + '.' + stableClasses.map(c => CSS.escape(c)).join('.');
          if (isUnique(selector)) {
            strategies.push({ selector, reliability: '🟡 Medium (stable classes)', score: 80 });
          }
        }
      }
      
      // STRATEGY 5: Text (always offer when element has text, so user can choose)
      const text = element.textContent.trim();
      if (text.length > 0 && text.length <= 50 && !text.includes('\n')) {
        const all = Array.from(document.querySelectorAll('*'));
        const match = all.filter(el => el.textContent.trim() === text && el.offsetParent != null);
        if (match.length === 1) {
          strategies.push({ selector: text, reliability: '🟡 Medium (unique text)', score: 75 });
        } else if (match.length > 1) {
          // Если match по тексту больше чем 1 - это LOW, потому что вероятность неправильной отрисовки очень высока
          strategies.push({ selector: text, reliability: '🔴 Low (text, matches ' + match.length + ')', score: 35 });
        }
      }
      
      // STRATEGY 6: Parent with data-* + nth-child
      const parent = element.parentElement;
      if (parent) {
        for (const attr of parent.attributes) {
          if (attr.name.startsWith('data-') && attr.value) {
            const siblings = Array.from(parent.children);
            const idx = siblings.indexOf(element) + 1;
            const selector = `[${attr.name}="${escapeAttr(attr.value)}"] > ${tag}:nth-child(${idx})`;
            if (isUnique(selector)) {
              strategies.push({ selector, reliability: '🟡 Medium (parent data-* + position)', score: 70 });
            }
          }
        }
      }
      
      // STRATEGY 7: data-* on ANY ancestor + path to element (avoids "Low (dynamic classes)" when ancestor has data-*)
      let node = element.parentElement;
      let levels = 0;
      const maxAncestorLevels = 12;
      while (node && node !== document.body && levels < maxAncestorLevels) {
        for (const attr of node.attributes) {
          if (!attr.name.startsWith('data-') || !attr.value) continue;
          let ancSel = `[${attr.name}="${escapeAttr(attr.value)}"]`;
          if (!isUnique(ancSel)) {
            ancSel = node.tagName.toLowerCase() + `[${attr.name}="${escapeAttr(attr.value)}"]`;
            if (!isUnique(ancSel)) continue;
          }
          const path = getPathFromTo(node, element);
          if (path && isUnique(`${ancSel} > ${path}`)) {
            strategies.push({ selector: `${ancSel} > ${path}`, reliability: '🟡 Medium (ancestor data-* + path)', score: 72 });
            break;
          }
          if (isUnique(`${ancSel} ${tag}`)) {
            strategies.push({ selector: `${ancSel} ${tag}`, reliability: '🟡 Medium (ancestor data-* + tag)', score: 71 });
            break;
          }
        }
        node = node.parentElement;
        levels++;
      }
      
      // STRATEGY 8: Ancestor with data-* + our classes (better than bare dynamic classes)
      if (element.className && typeof element.className === 'string') {
        const classes = element.className.trim().split(/\s+/).filter(c => c);
        if (classes.length > 0) {
          const classSel = tag + '.' + classes.map(c => CSS.escape(c)).join('.');
          node = element.parentElement;
          levels = 0;
          while (node && node !== document.body && levels < maxAncestorLevels) {
            for (const attr of node.attributes) {
              if (!attr.name.startsWith('data-') || !attr.value) continue;
              const ancSel = `[${attr.name}="${escapeAttr(attr.value)}"]`;
              if (!isUnique(ancSel)) continue;
              const scoped = `${ancSel} ${classSel}`;
              if (isUnique(scoped)) {
                strategies.push({ selector: scoped, reliability: '🟡 Medium (data-* scope + classes)', score: 58 });
                break;
              }
            }
            node = node.parentElement;
            levels++;
          }
        }
      }
      
      // FALLBACK 1: Use any classes (dynamic) — только если ничего лучше не нашли
      if (strategies.length === 0 && element.className && typeof element.className === 'string') {
        const classes = element.className.trim().split(/\s+/).filter(c => c);
        if (classes.length > 0) {
          const selector = tag + '.' + classes.map(c => CSS.escape(c)).join('.');
          strategies.push({ selector, reliability: '🔴 Low (dynamic classes)', score: 40 });
        }
      }
      
      // FALLBACK 2: nth-child from body
      if (strategies.length === 0) {
        strategies.push({ selector: getFullPath(element), reliability: '🔴 Low (DOM position)', score: 30 });
      }
      
      strategies.sort((a, b) => b.score - a.score);
      let list = strategies.slice(0, 5);
      const dyn = strategies.find(s => /dynamic classes/i.test(s.reliability));
      const txt = strategies.find(s => /unique text|\(text, matches/i.test(s.reliability));
      if (dyn && !list.some(s => /dynamic classes/i.test(s.reliability))) list.push(dyn);
      if (txt && !list.some(s => /unique text|\(text, matches/i.test(s.reliability))) list.push(txt);
      list = list.slice(0, 6);
      const best = list[0] || { selector: tag, reliability: '🔴 Low', score: 10 };
      return { strategies: list, selector: best.selector, reliability: best.reliability };
    }
    
    function getUnstableClassWarning(reliability) {
      if (!/dynamic classes|scope \+ classes/i.test(reliability)) return null;
      return 'Dynamic classes may change when the site is rebuilt. Prefer data-* or unique text when possible.';
    }
    
    function escapeAttr(val) {
      if (typeof val !== 'string') return val;
      return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    }
    
    function getPathFromTo(ancestor, element) {
      const path = [];
      let cur = element;
      while (cur && cur !== ancestor) {
        const p = cur.parentElement;
        if (!p) return null;
        const sibs = Array.from(p.children);
        const i = sibs.indexOf(cur) + 1;
        path.unshift(`${cur.tagName.toLowerCase()}:nth-child(${i})`);
        cur = p;
      }
      return cur === ancestor && path.length ? path.join(' > ') : null;
    }
  
    function isUnique(selector) {
      try {
        return document.querySelectorAll(selector).length === 1;
      } catch {
        return false;
      }
    }
  
    function isDynamicId(id) {
      // Check patterns of dynamic IDs
      return /^[a-f0-9]{8,}$/i.test(id) || // hashes
             /-\d{3,}$/.test(id) || // numbers at the end
             /^(mui|css|jss)-/.test(id); // UI libraries
    }
  
    function isDynamicClass(className) {
      if (!className || typeof className !== 'string') return false;
      // Always dynamic: jsx-*, sc-* (styled-components), css-* (e.g. emotion, MUI)
      if (className.startsWith('jsx-')) return true;
      if (className.startsWith('sc-')) return true;
      if (className.startsWith('css-')) return true;
      // Hash-like: prefix 2–4 letters + suffix with digit (e.g. em-1a2b, xy-9k2). Excludes btn-primary, whitespace-nowrap.
      if (/^[a-z]{2,4}-[A-Za-z0-9]{4,}$/.test(className) && /[0-9]/.test(className)) return true;
      // Other known patterns
      return /^[a-z]+-[a-f0-9]{6,}$/i.test(className) ||   // x-abc1234
             /^[A-Z][a-z]+-[a-z]+-\d+$/.test(className) || // MuiButton-root-123
             /^_[a-f0-9]+$/.test(className);               // _abc123
    }
  
    function getFullPath(element) {
      const path = [];
      let current = element;
      
      while (current && current !== document.body) {
        const parent = current.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children);
          const index = siblings.indexOf(current) + 1;
          path.unshift(`${current.tagName.toLowerCase()}:nth-child(${index})`);
        }
        current = parent;
      }
      
      return path.join(' > ');
    }

    function refreshPanelInitial() {
      var body = bottomPanel && bottomPanel.querySelector('#tooltipPanelBody');
      if (!body) return;
      var pathname = window.location.pathname || '/';
      var esc = function (s) { return ('' + (s == null ? '' : s)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };

      chrome.storage.local.get(['project'], function (res) {
        var project = res && res.project;
        if (!project || !project.id) {
          body.innerHTML = '<div class="tooltip-panel-notlogged">Log in via the extension popup to manage tooltips.</div>';
          return;
        }
        body.innerHTML = '<div class="tooltip-panel-loading">Loading…</div>';
        function doRender(cfg) {
          var pages = normalizeConfig(cfg != null ? cfg : []);
          var matchingPage = findMatchingPage(pages, pathname);
          var tooltips = (matchingPage && Array.isArray(matchingPage.tooltips)) ? matchingPage.tooltips : [];
          var listHtml = '';
          if (tooltips.length) {
            listHtml = '<div class="tooltip-existing-section">' +
              '<div class="tooltip-existing-title" id="tooltipExistingTitle">' +
              '<span>Page: ' + esc(pathname) + ' &mdash; ' + tooltips.length + ' tooltip(s)</span>' +
              '<span class="tooltip-toggle-arrow" id="tooltipToggleArrow">▼</span>' +
              '</div>' +
              '<div class="tooltip-existing-list" id="tooltipExistingList">' +
              tooltips.map(function (t) {
                var sel = (t.selector || '').slice(0, 45);
                if ((t.selector || '').length > 45) sel += '\u2026';
                var cnt = (t.content || '').slice(0, 50);
                if ((t.content || '').length > 50) cnt += '\u2026';
                return '<div class="tooltip-existing-item" data-tooltip-id="' + esc(t.id) + '">' +
                  '<span class="tooltip-existing-selector" title="' + esc(t.selector || '') + '">' + esc(sel) + '</span>' +
                  '<span class="tooltip-existing-content" title="' + esc(t.content || '') + '">' + esc(cnt) + '</span>' +
                  '<span class="tooltip-existing-placement">' + esc((t.placement || 'top')) + '</span>' +
                  '<button type="button" class="tooltip-edit-btn">Edit</button>' +
                  '<button type="button" class="tooltip-delete-btn">Delete</button>' +
                  '</div>';
              }).join('') +
              '</div></div>';
          } else {
            listHtml = '<div class="tooltip-existing-section">' +
              '<div class="tooltip-existing-title">Page: ' + esc(pathname) + '</div>' +
              '<p class="tooltip-panel-hint" style="margin:0;">No tooltips for this page. Add the page in the dashboard to link tooltips here.</p>' +
              '</div>';
          }
          body.innerHTML = listHtml +
            '<div class="tooltip-panel-initial">' +
            '<button class="tooltip-btn-primary" id="tooltipPanelAddBtn">➕ Add Tooltip</button>' +
            '<p class="tooltip-panel-hint">Click the button to start selecting elements</p>' +
            '</div>';
          var addBtn = body.querySelector('#tooltipPanelAddBtn');
          if (addBtn) addBtn.addEventListener('click', function () { startElementSelection(); updatePanelToSelecting(); });

          // Toggle tooltip list
          var toggleArrow = body.querySelector('#tooltipToggleArrow');
          var tooltipList = body.querySelector('#tooltipExistingList');
          var existingTitle = body.querySelector('#tooltipExistingTitle');
          if (toggleArrow && tooltipList && existingTitle) {
            existingTitle.style.cursor = 'pointer';
            existingTitle.addEventListener('click', function () {
              tooltipList.classList.toggle('tooltip-list-expanded');
              toggleArrow.textContent = tooltipList.classList.contains('tooltip-list-expanded') ? '▲' : '▼';
            });
          }

          body.querySelectorAll('.tooltip-edit-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var item = btn.closest('.tooltip-existing-item');
              var tid = item && item.getAttribute('data-tooltip-id');
              var t = tooltips.filter(function (x) { return String(x.id || '') === String(tid || ''); })[0];
              if (!t) return;
              
              // Highlight selected item
              body.querySelectorAll('.tooltip-existing-item').forEach(function (el) {
                el.classList.remove('tooltip-item-selected');
              });
              item.classList.add('tooltip-item-selected');
              
              // Open edit sidebar
              openEditSidebar(t, tid);
            });
          });

          body.querySelectorAll('.tooltip-delete-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var item = btn.closest('.tooltip-existing-item');
              var tid = item && item.getAttribute('data-tooltip-id');
              if (!tid || !confirm('Delete this tooltip?')) return;
              chrome.storage.local.get(['project'], function (r2) {
                var proj = r2 && r2.project;
                if (!proj) return;
                fetchProjectConfig(proj.id).then(function (c) {
                  var pgs = normalizeConfig(c != null ? c : []);
                  var mp = findMatchingPage(pgs, pathname);
                  if (!mp || !Array.isArray(mp.tooltips)) return;
                  mp.tooltips = mp.tooltips.filter(function (x) { return String(x.id || '') !== String(tid || ''); });
                  patchProjectConfig(proj.id, pgs).then(function () { refreshPanelInitial(); }).catch(function () { refreshPanelInitial(); });
                }).catch(function () { refreshPanelInitial(); });
              });
            });
          });
        }
        fetchProjectConfig(project.id).then(function (f) { doRender(f); }).catch(function () { doRender(project.config); });
      });
    }

    // Bottom panel functions
    function showBottomPanel() {
      if (bottomPanel) {
        bottomPanel.style.display = 'flex';
        bottomPanel.style.visibility = 'visible';
        refreshPanelInitial();
        return;
      }

      bottomPanel = document.createElement('div');
      bottomPanel.id = 'tooltip-bottom-panel';
      bottomPanel.innerHTML = `
        <div class="tooltip-panel-content">
          <div class="tooltip-panel-header">
            <h3>✨ Tooltip Manager</h3>
            <button type="button" class="tooltip-panel-close" id="tooltipPanelClose" title="Close">×</button>
          </div>
          <div class="tooltip-panel-body-wrapper">
            <div class="tooltip-panel-body" id="tooltipPanelBody">
              <div class="tooltip-panel-loading">Loading…</div>
            </div>
            <div class="tooltip-panel-edit-sidebar" id="tooltipPanelEditSidebar">
              <div class="tooltip-edit-sidebar-content" id="tooltipEditSidebarContent"></div>
            </div>
          </div>
        </div>
      `;

      // Add styles
      const style = document.createElement('style');
      style.id = 'tooltip-panel-styles';
      style.textContent = `
        #tooltip-bottom-panel {
          position: fixed !important;
          bottom: 0 !important;
          left: 0 !important;
          right: 0 !important;
          width: 100vw !important;
          min-width: 100% !important;
          z-index: 2147483647 !important;
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
          pointer-events: auto !important;
          display: flex !important;
        }
        #tooltip-bottom-panel .tooltip-panel-content {
          background: rgba(30, 41, 59, 0.85) !important;
          backdrop-filter: blur(10px) !important;
          -webkit-backdrop-filter: blur(10px) !important;
          border-top: 1px solid rgba(148, 163, 184, 0.2) !important;
          box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.15) !important;
          width: 100% !important;
          max-width: 100% !important;
          min-width: 100% !important;
          box-sizing: border-box !important;
        }
        #tooltip-bottom-panel .tooltip-panel-header {
          display: flex !important;
          justify-content: space-between !important;
          align-items: center !important;
          padding: 10px 16px !important;
          border-bottom: 1px solid rgba(148, 163, 184, 0.2) !important;
        }
        #tooltip-bottom-panel .tooltip-panel-header h3 {
          margin: 0 !important;
          font-size: 15px !important;
          font-weight: 600 !important;
          color: #f1f5f9 !important;
        }
        #tooltip-bottom-panel .tooltip-panel-close {
          background: #475569 !important;
          border: none !important;
          color: #ffffff !important;
          width: 36px !important;
          height: 36px !important;
          min-width: 36px !important;
          min-height: 36px !important;
          border-radius: 8px !important;
          cursor: pointer !important;
          font-size: 22px !important;
          line-height: 1 !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          transition: background 0.2s, color 0.2s !important;
          pointer-events: auto !important;
          padding: 0 !important;
        }
        #tooltip-bottom-panel .tooltip-panel-close:hover {
          background: #64748b !important;
          color: #ffffff !important;
        }
        #tooltip-bottom-panel .tooltip-panel-body-wrapper {
          display: flex !important;
          max-height: 60vh !important;
        }
        #tooltip-bottom-panel .tooltip-panel-body {
          flex: 1 !important;
          padding: 16px !important;
          overflow-y: auto !important;
          min-width: 0 !important;
          max-height: 60vh !important;
        }
        #tooltip-bottom-panel .tooltip-panel-edit-sidebar {
          width: 0 !important;
          overflow: hidden !important;
          transition: width 0.3s ease !important;
          border-left: 1px solid rgba(148, 163, 184, 0.2) !important;
          background: rgba(15, 23, 42, 0.85) !important;
          backdrop-filter: blur(10px) !important;
          -webkit-backdrop-filter: blur(10px) !important;
        }
        #tooltip-bottom-panel .tooltip-panel-edit-sidebar.active {
          width: 400px !important;
        }
        #tooltip-bottom-panel .tooltip-edit-sidebar-content {
          padding: 20px !important;
          width: 400px !important;
          box-sizing: border-box !important;
          display: flex !important;
          flex-direction: column !important;
          height: 100% !important;
          max-height: 60vh !important;
        }
        #tooltip-bottom-panel .tooltip-panel-initial {
          text-align: center !important;
          padding: 8px 0 !important;
        }
        #tooltip-bottom-panel .tooltip-btn-primary {
          background: #4f46e5 !important;
          color: #ffffff !important;
          border: none !important;
          padding: 10px 20px !important;
          border-radius: 6px !important;
          font-weight: 600 !important;
          font-size: 13px !important;
          cursor: pointer !important;
          transition: all 0.2s !important;
          margin-bottom: 8px !important;
        }
        #tooltip-bottom-panel .tooltip-btn-primary:hover {
          background: #6366f1 !important;
          transform: translateY(-1px) !important;
          box-shadow: 0 4px 12px rgba(79, 70, 229, 0.4) !important;
        }
        #tooltip-bottom-panel .tooltip-panel-hint {
          color: #cbd5e1 !important;
          font-size: 13px !important;
          margin: 0 !important;
        }
        #tooltip-bottom-panel .tooltip-form-group {
          margin-bottom: 16px !important;
        }
        #tooltip-bottom-panel .tooltip-form-group label {
          display: block !important;
          color: #e2e8f0 !important;
          font-size: 12px !important;
          font-weight: 600 !important;
          margin-bottom: 6px !important;
        }
        #tooltip-bottom-panel .tooltip-selector-display {
          font-size: 11px !important;
          padding: 8px !important;
          background: rgba(0, 0, 0, 0.35) !important;
          border-radius: 6px !important;
          word-break: break-all !important;
          font-family: 'Courier New', monospace !important;
          color: #e2e8f0 !important;
          margin-bottom: 4px !important;
        }
        #tooltip-bottom-panel .tooltip-reliability {
          font-size: 11px !important;
          color: #94a3b8 !important;
        }
        #tooltip-bottom-panel .tooltip-form-group input,
        #tooltip-bottom-panel .tooltip-form-group textarea,
        #tooltip-bottom-panel .tooltip-form-group select {
          width: 100% !important;
          padding: 10px !important;
          border: 1px solid #475569 !important;
          border-radius: 8px !important;
          font-size: 13px !important;
          font-family: inherit !important;
          background: #1e293b !important;
          color: #f1f5f9 !important;
          box-sizing: border-box !important;
        }
        #tooltip-bottom-panel .tooltip-form-group input::placeholder,
        #tooltip-bottom-panel .tooltip-form-group textarea::placeholder {
          color: #64748b !important;
        }
        #tooltip-bottom-panel .tooltip-form-group textarea {
          resize: vertical !important;
          min-height: 80px !important;
        }
        #tooltip-bottom-panel .tooltip-form-buttons {
          display: flex !important;
          gap: 8px !important;
          margin-top: 12px !important;
        }
        #tooltip-bottom-panel .tooltip-btn-secondary,
        #tooltip-bottom-panel .tooltip-btn-success {
          flex: 1 !important;
          padding: 12px !important;
          border: none !important;
          border-radius: 8px !important;
          font-weight: 600 !important;
          font-size: 14px !important;
          cursor: pointer !important;
          transition: all 0.2s !important;
          color: #ffffff !important;
        }
        #tooltip-bottom-panel .tooltip-btn-secondary {
          background: #475569 !important;
          color: #ffffff !important;
        }
        #tooltip-bottom-panel .tooltip-btn-secondary:hover {
          background: #64748b !important;
          color: #ffffff !important;
        }
        #tooltip-bottom-panel .tooltip-btn-success {
          background: #059669 !important;
          color: #ffffff !important;
        }
        #tooltip-bottom-panel .tooltip-btn-success:hover {
          background: #047857 !important;
          color: #ffffff !important;
        }
        #tooltip-bottom-panel .tooltip-strategy-list {
          margin: 8px 0 !important;
        }
        #tooltip-bottom-panel .tooltip-strategy-item {
          display: block !important;
          width: 100% !important;
          text-align: left !important;
          cursor: pointer !important;
          padding: 8px 10px !important;
          border-radius: 6px !important;
          border: 2px solid transparent !important;
          color: #e2e8f0 !important;
          font-weight: 400 !important;
          margin-bottom: 4px !important;
          background: rgba(0, 0, 0, 0.2) !important;
          transition: border-color 0.15s, background 0.15s !important;
        }
        #tooltip-bottom-panel .tooltip-strategy-item:hover {
          background: rgba(0, 0, 0, 0.3) !important;
        }
        #tooltip-bottom-panel .tooltip-strategy-item.selected {
          border-color: #4f46e5 !important;
          background: rgba(79, 70, 229, 0.2) !important;
        }
        #tooltip-bottom-panel .tooltip-strategy-item .sel-preview {
          font-size: 10px !important;
          color: #94a3b8 !important;
          font-family: 'Courier New', monospace !important;
          word-break: break-all !important;
          margin-top: 2px !important;
        }
        #tooltip-bottom-panel .tooltip-warning {
          background: rgba(245, 158, 11, 0.15) !important;
          border: 1px solid rgba(245, 158, 11, 0.4) !important;
          border-radius: 6px !important;
          padding: 10px !important;
          font-size: 11px !important;
          color: #fcd34d !important;
          margin-top: 10px !important;
          line-height: 1.4 !important;
        }
        #tooltip-bottom-panel .tooltip-panel-loading { color: #94a3b8; text-align: center; padding: 20px; }
        #tooltip-bottom-panel .tooltip-panel-notlogged { color: #fcd34d; text-align: center; padding: 16px; font-size: 13px; }
        #tooltip-bottom-panel .tooltip-existing-section { margin-bottom: 12px !important; }
        #tooltip-bottom-panel .tooltip-existing-title {
          color: #e2e8f0 !important;
          font-size: 13px !important;
          font-weight: 600 !important;
          margin-bottom: 8px !important;
          display: flex !important;
          justify-content: space-between !important;
          align-items: center !important;
          padding: 8px 12px !important;
          background: rgba(0, 0, 0, 0.2) !important;
          border-radius: 6px !important;
          transition: background 0.2s !important;
        }
        #tooltip-bottom-panel .tooltip-existing-title:hover {
          background: rgba(0, 0, 0, 0.3) !important;
        }
        #tooltip-bottom-panel .tooltip-toggle-arrow {
          font-size: 12px !important;
          color: #94a3b8 !important;
          transition: transform 0.3s ease, color 0.2s !important;
          user-select: none !important;
        }
        #tooltip-bottom-panel .tooltip-existing-title:hover .tooltip-toggle-arrow {
          color: #e2e8f0 !important;
        }
        #tooltip-bottom-panel .tooltip-existing-list {
          display: flex !important;
          flex-direction: column !important;
          gap: 6px !important;
          max-height: 0 !important;
          overflow: hidden !important;
          transition: max-height 0.4s ease, padding 0.4s ease, margin 0.4s ease !important;
          padding: 0 !important;
          margin: 0 !important;
        }
        #tooltip-bottom-panel .tooltip-existing-list.tooltip-list-expanded {
          max-height: 400px !important;
          padding: 8px 0 !important;
          margin-top: 8px !important;
          overflow-y: auto !important;
        }
        #tooltip-bottom-panel .tooltip-existing-item {
          display: flex !important;
          flex-wrap: wrap !important;
          align-items: center !important;
          gap: 8px !important;
          padding: 8px 10px !important;
          background: rgba(0, 0, 0, 0.2) !important;
          border-radius: 6px !important;
          font-size: 12px !important;
          transition: background 0.2s, border-color 0.2s !important;
          border: 2px solid transparent !important;
        }
        #tooltip-bottom-panel .tooltip-existing-item.tooltip-item-selected {
          background: rgba(79, 70, 229, 0.2) !important;
          border-color: rgba(79, 70, 229, 0.5) !important;
        }
        #tooltip-bottom-panel .tooltip-existing-selector { color: #a5b4fc !important; font-family: monospace !important; max-width: 180px !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; }
        #tooltip-bottom-panel .tooltip-existing-content { color: #cbd5e1 !important; max-width: 200px !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; }
        #tooltip-bottom-panel .tooltip-existing-placement { color: #94a3b8 !important; font-size: 11px !important; }
        #tooltip-bottom-panel .tooltip-edit-btn, #tooltip-bottom-panel .tooltip-delete-btn { padding: 4px 10px !important; font-size: 11px !important; border: none !important; border-radius: 6px !important; cursor: pointer !important; }
        #tooltip-bottom-panel .tooltip-edit-btn { background: #4f46e5 !important; color: #fff !important; }
        #tooltip-bottom-panel .tooltip-delete-btn { background: #7f1d1d !important; color: #fecaca !important; }
        #tooltip-bottom-panel .tooltip-edit-sidebar-content h4 {
          color: #f1f5f9 !important;
          font-size: 18px !important;
          font-weight: 600 !important;
          margin: 0 0 24px 0 !important;
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
        }
        #tooltip-bottom-panel .tooltip-edit-sidebar-close {
          background: transparent !important;
          border: none !important;
          color: #94a3b8 !important;
          font-size: 24px !important;
          cursor: pointer !important;
          width: 32px !important;
          height: 32px !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          border-radius: 6px !important;
          transition: all 0.2s !important;
          padding: 0 !important;
          line-height: 1 !important;
        }
        #tooltip-bottom-panel .tooltip-edit-sidebar-close:hover {
          background: rgba(148, 163, 184, 0.2) !important;
          color: #f1f5f9 !important;
        }
        #tooltip-bottom-panel .tooltip-edit-form {
          display: flex !important;
          flex-direction: column !important;
          gap: 20px !important;
          flex: 1 !important;
        }
        #tooltip-bottom-panel .tooltip-edit-form-group {
          display: flex !important;
          flex-direction: column !important;
          gap: 8px !important;
        }
        #tooltip-bottom-panel .tooltip-edit-form-group label {
          color: #e2e8f0 !important;
          font-size: 13px !important;
          font-weight: 600 !important;
          text-transform: uppercase !important;
          letter-spacing: 0.5px !important;
        }
        #tooltip-bottom-panel .tooltip-edit-form-group input,
        #tooltip-bottom-panel .tooltip-edit-form-group textarea,
        #tooltip-bottom-panel .tooltip-edit-form-group select {
          padding: 12px 14px !important;
          border: 2px solid #334155 !important;
          border-radius: 8px !important;
          background: #1e293b !important;
          color: #f1f5f9 !important;
          font-size: 14px !important;
          font-family: inherit !important;
          transition: all 0.2s !important;
          box-sizing: border-box !important;
          width: 100% !important;
        }
        #tooltip-bottom-panel .tooltip-edit-form-group input:focus,
        #tooltip-bottom-panel .tooltip-edit-form-group textarea:focus,
        #tooltip-bottom-panel .tooltip-edit-form-group select:focus {
          outline: none !important;
          border-color: #4f46e5 !important;
          box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.1) !important;
        }
        #tooltip-bottom-panel .tooltip-edit-form-group textarea {
          resize: vertical !important;
          min-height: 120px !important;
          font-family: inherit !important;
          line-height: 1.5 !important;
        }
        #tooltip-bottom-panel .tooltip-edit-form-group select {
          cursor: pointer !important;
        }
        #tooltip-bottom-panel .tooltip-edit-form-actions {
          display: flex !important;
          gap: 12px !important;
          margin-top: auto !important;
          padding-top: 24px !important;
          border-top: 1px solid rgba(148, 163, 184, 0.2) !important;
        }
        #tooltip-bottom-panel .tooltip-edit-btn-save,
        #tooltip-bottom-panel .tooltip-edit-btn-cancel {
          flex: 1 !important;
          padding: 14px 24px !important;
          border: none !important;
          border-radius: 8px !important;
          font-weight: 600 !important;
          font-size: 14px !important;
          cursor: pointer !important;
          transition: all 0.2s !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
        }
        #tooltip-bottom-panel .tooltip-edit-btn-save {
          background: #059669 !important;
          color: #ffffff !important;
          box-shadow: 0 2px 8px rgba(5, 150, 105, 0.3) !important;
        }
        #tooltip-bottom-panel .tooltip-edit-btn-save:hover {
          background: #047857 !important;
          transform: translateY(-1px) !important;
          box-shadow: 0 4px 12px rgba(5, 150, 105, 0.4) !important;
        }
        #tooltip-bottom-panel .tooltip-edit-btn-save:active {
          transform: translateY(0) !important;
        }
        #tooltip-bottom-panel .tooltip-edit-btn-cancel {
          background: #475569 !important;
          color: #ffffff !important;
        }
        #tooltip-bottom-panel .tooltip-edit-btn-cancel:hover {
          background: #64748b !important;
          transform: translateY(-1px) !important;
        }
        #tooltip-bottom-panel .tooltip-edit-btn-cancel:active {
          transform: translateY(0) !important;
        }
      `;
      document.head.appendChild(style);

      document.body.appendChild(bottomPanel);

      // Close button: delegation on panel + mousedown (reliable on any site)
      bottomPanel.addEventListener('mousedown', (e) => {
        if (e.target.closest('.tooltip-panel-close')) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          hideBottomPanel();
          stopElementSelection();
        }
      }, true);

      bottomPanel.addEventListener('click', (e) => {
        if (e.target.closest('.tooltip-panel-close')) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
        }
      }, true);

      refreshPanelInitial();
    }

    function hideBottomPanel() {
      if (bottomPanel && bottomPanel.parentNode) {
        bottomPanel.style.display = 'none';
        bottomPanel.style.visibility = 'hidden';
        closeEditSidebar();
      }
    }

    function updatePanelToSelecting() {
      if (!bottomPanel) return;
      
      const body = bottomPanel.querySelector('#tooltipPanelBody');
      body.innerHTML = `
        <div class="tooltip-panel-selecting">
          <p style="color: white; text-align: center; margin: 0;">
            🎯 Hover over an element and click to select it
          </p>
          <p class="tooltip-panel-hint" style="text-align: center; margin-top: 8px;">
            Press ESC to cancel
          </p>
        </div>
      `;
    }

    function updatePanelWithElement(data) {
      if (!bottomPanel) showBottomPanel();
      
      const strategies = data.strategies && data.strategies.length ? data.strategies : [{ selector: data.selector, reliability: data.reliability }];
      const showList = strategies.length >= 1;
      const esc = (s) => ('' + (s || '')).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      
      let selectedStrategy = strategies[0];
      const warn = getUnstableClassWarning(selectedStrategy.reliability);
      
      const choiceHtml = showList
        ? `<label>Selector:</label>
           <div class="tooltip-strategy-list" id="tooltipStrategyList">
             ${strategies.map((s, i) => `
             <div class="tooltip-strategy-item${i === 0 ? ' selected' : ''}" data-index="${i}" role="button" tabindex="0">
               <span class="sel-reliability">${esc(s.reliability)}</span>
               <div class="sel-preview">${esc(s.selector)}</div>
             </div>
             `).join('')}
           </div>`
        : '';

      const body = bottomPanel.querySelector('#tooltipPanelBody');
      body.innerHTML = `
        <div class="tooltip-panel-form">
          <div class="tooltip-form-group">
            <label>Selected Element:</label>
            ${choiceHtml}
            <div class="tooltip-warning" id="tooltipUnstableWarning" style="${warn ? '' : 'display:none'}">${esc(warn || '')}</div>
          </div>
          <div class="tooltip-form-group">
            <label for="tooltipPanelContent">Content:</label>
            <textarea id="tooltipPanelContent" placeholder="Enter tooltip content"></textarea>
          </div>
          <div class="tooltip-form-group">
            <label for="tooltipPanelPlacement">Placement:</label>
            <select id="tooltipPanelPlacement">
              <option value="top">top</option>
              <option value="right">right</option>
              <option value="bottom">bottom</option>
              <option value="left">left</option>
            </select>
          </div>
          <div class="tooltip-form-buttons">
            <button class="tooltip-btn-secondary" id="tooltipPanelCancel">Cancel</button>
            <button class="tooltip-btn-success" id="tooltipPanelSave">💾 Save</button>
          </div>
        </div>
      `;

      const warningEl = body.querySelector('#tooltipUnstableWarning');

      if (showList) {
        body.querySelectorAll('.tooltip-strategy-item').forEach((item) => {
          item.addEventListener('click', () => {
            const i = parseInt(item.getAttribute('data-index'), 10);
            selectedStrategy = strategies[i];
            const w = getUnstableClassWarning(selectedStrategy.reliability);
            warningEl.textContent = w || '';
            warningEl.style.display = w ? '' : 'none';
            body.querySelectorAll('.tooltip-strategy-item').forEach((el) => el.classList.remove('selected'));
            item.classList.add('selected');
          });
        });
      }

      const cancelBtn = body.querySelector('#tooltipPanelCancel');
      cancelBtn.addEventListener('click', () => {
        stopElementSelection();
        closeEditSidebar();
        updatePanelToInitial();
      });

      const saveBtn = body.querySelector('#tooltipPanelSave');
      saveBtn.addEventListener('click', () => {
        const content = (body.querySelector('#tooltipPanelContent') && body.querySelector('#tooltipPanelContent').value || '').trim();
        const placementEl = body.querySelector('#tooltipPanelPlacement');
        const placement = (placementEl && placementEl.value && ['top','right','bottom','left'].indexOf(placementEl.value) >= 0) ? placementEl.value : 'top';
        if (!content) { alert('Please enter tooltip content'); return; }

        chrome.storage.local.get(['project'], function (r) {
          var project = r && r.project;
          if (!project || !project.id) { alert('Not logged in. Please log in via the extension popup.'); return; }
          var pathname = window.location.pathname || '/';
          fetchProjectConfig(project.id).then(function (cfg) {
            var pages = normalizeConfig(cfg != null ? cfg : []);
            var mp = findMatchingPage(pages, pathname);
            if (!mp) {
              var newPage = { id: generateId(), path: pathname, tooltips: [] };
              pages = pages.concat([newPage]);
              mp = newPage;
            }
            var newT = { id: generateId(), selector: selectedStrategy.selector, content: content, placement: placement };
            mp.tooltips = (mp.tooltips || []).concat([newT]);
            patchProjectConfig(project.id, pages).then(function () {
              saveBtn.textContent = '✅ Saved!';
              setTimeout(updatePanelToInitial, 1000);
            }).catch(function () { alert('Failed to save. Try again.'); });
          }).catch(function () { alert('Failed to load config. Try again.'); });
        });
      });

      setTimeout(function () { var el = body.querySelector('#tooltipPanelContent'); if (el) el.focus(); }, 100);
    }

    function updatePanelToInitial() {
      if (!bottomPanel) return;
      closeEditSidebar();
      refreshPanelInitial();
    }

    function openEditSidebar(tooltip, tooltipId) {
      const sidebar = bottomPanel && bottomPanel.querySelector('#tooltipPanelEditSidebar');
      const sidebarContent = bottomPanel && bottomPanel.querySelector('#tooltipEditSidebarContent');
      if (!sidebar || !sidebarContent) return;

      var esc = function (s) { return ('' + (s == null ? '' : s)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
      var escContent = function (s) { return ('' + (s == null ? '' : s)).replace(/</g, '&lt;').replace(/>/g, '&gt;'); };

      sidebarContent.innerHTML = '<h4>Edit Tooltip<button type="button" class="tooltip-edit-sidebar-close" id="tooltipEditSidebarClose">×</button></h4>' +
        '<form class="tooltip-edit-form" id="tooltipEditForm">' +
        '<div class="tooltip-edit-form-group">' +
        '<label>Selector</label>' +
        '<input type="text" class="tooltip-edit-selector" value="' + esc(tooltip.selector || '') + '" placeholder="CSS selector or text">' +
        '</div>' +
        '<div class="tooltip-edit-form-group">' +
        '<label>Content</label>' +
        '<textarea class="tooltip-edit-content" placeholder="Tooltip content">' + escContent(tooltip.content || '') + '</textarea>' +
        '</div>' +
        '<div class="tooltip-edit-form-group">' +
        '<label>Placement</label>' +
        '<select class="tooltip-edit-placement">' +
        ['top','right','bottom','left'].map(function (p) { return '<option value="' + p + '"' + ((tooltip.placement || 'top') === p ? ' selected' : '') + '>' + p + '</option>'; }).join('') +
        '</select>' +
        '</div>' +
        '<div class="tooltip-edit-form-actions">' +
        '<button type="button" class="tooltip-edit-btn-cancel" id="tooltipEditCancel">Cancel</button>' +
        '<button type="button" class="tooltip-edit-btn-save" id="tooltipEditSave">💾 Save</button>' +
        '</div>' +
        '</form>';

      sidebar.classList.add('active');

      // Close button
      const closeBtn = sidebarContent.querySelector('#tooltipEditSidebarClose');
      if (closeBtn) {
        closeBtn.addEventListener('click', function () {
          closeEditSidebar();
        });
      }

      // Cancel button
      const cancelBtn = sidebarContent.querySelector('#tooltipEditCancel');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', function () {
          closeEditSidebar();
        });
      }

      // Save button
      const saveBtn = sidebarContent.querySelector('#tooltipEditSave');
      if (saveBtn) {
        saveBtn.addEventListener('click', function () {
          var sel = (sidebarContent.querySelector('.tooltip-edit-selector') || {}).value || '';
          var cnt = (sidebarContent.querySelector('.tooltip-edit-content') || {}).value || '';
          var pl = (sidebarContent.querySelector('.tooltip-edit-placement') || {}).value || 'top';
          var pathname = window.location.pathname || '/';
          
          if (!cnt.trim()) {
            alert('Please enter tooltip content');
            return;
          }

          chrome.storage.local.get(['project'], function (r2) {
            var proj = r2 && r2.project;
            if (!proj) {
              alert('Not logged in. Please log in via the extension popup.');
              return;
            }
            fetchProjectConfig(proj.id).then(function (c) {
              var pgs = normalizeConfig(c != null ? c : []);
              var mp = findMatchingPage(pgs, pathname);
              if (!mp || !Array.isArray(mp.tooltips)) return;
              var idx = mp.tooltips.findIndex(function (x) { return String(x.id || '') === String(tooltipId || ''); });
              if (idx < 0) return;
              mp.tooltips = mp.tooltips.slice();
              mp.tooltips[idx] = { id: mp.tooltips[idx].id, selector: sel, content: cnt, placement: pl };
              patchProjectConfig(proj.id, pgs).then(function () {
                saveBtn.textContent = '✅ Saved!';
                setTimeout(function () {
                  closeEditSidebar();
                  refreshPanelInitial();
                }, 800);
              }).catch(function () {
                alert('Failed to save. Try again.');
              });
            }).catch(function () {
              alert('Failed to load config. Try again.');
            });
          });
        });
      }

      // Focus on content field
      setTimeout(function () {
        const contentField = sidebarContent.querySelector('.tooltip-edit-content');
        if (contentField) contentField.focus();
      }, 100);
    }

    function closeEditSidebar() {
      const sidebar = bottomPanel && bottomPanel.querySelector('#tooltipPanelEditSidebar');
      if (sidebar) {
        sidebar.classList.remove('active');
      }
      // Remove selection highlight
      if (bottomPanel) {
        const body = bottomPanel.querySelector('#tooltipPanelBody');
        if (body) {
          body.querySelectorAll('.tooltip-existing-item').forEach(function (el) {
            el.classList.remove('tooltip-item-selected');
          });
        }
      }
    }
  }