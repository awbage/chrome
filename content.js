// Check if script is already loaded
if (window.tooltipExtensionLoaded) {
    console.log('Content script already loaded');
  } else {
    window.tooltipExtensionLoaded = true;
    
    let isSelecting = false;
    let currentHoveredElement = null;
  
    // Inline editor (small window near clicked element)
    let inlineEditor = null;
  
    // Bottom panel (legacy, still available for listing/editing if needed)
    let bottomPanel = null;

    const SUPABASE_URL = 'https://okvtotrptpeyayououex.supabase.co';
    const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9rdnRvdHJwdHBleWF5b3VvdWV4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU3OTcwMzEsImV4cCI6MjA4MTM3MzAzMX0.xCXIlbxOIU2AGsJQF755hbWVOtQNdiDWhhKNwyJs4b4';

    function generateId() {
      return Math.random().toString(36).slice(2, 10);
    }

    function normalizeConfig(raw) {
      function normalizePages(pages) {
        return (pages || []).map(function (p) {
          if (!p || typeof p !== 'object') return p;
          var tooltips = Array.isArray(p.tooltips) ? p.tooltips : [];
          var banners = Array.isArray(p.banners) ? p.banners : [];
          // Preserve other fields (id/path/etc) while guaranteeing arrays exist
          var out = Object.assign({}, p);
          out.tooltips = tooltips;
          out.banners = banners;
          return out;
        });
      }

      if (Array.isArray(raw)) return normalizePages(raw);
      if (raw && typeof raw === 'object' && Array.isArray(raw.pages)) return normalizePages(raw.pages);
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
        return [{ id: generateId(), path: '/', tooltips: list, banners: [] }];
      }
      return [];
    }

    function findMatchingPage(pages, pathname) {
      return pages.find(function (p) {
        if (!p || !p.path) return false;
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
  
      // Close any existing inline editor when starting a new selection
      closeInlineEditor();
      
      // Add event listeners with capture phase to intercept early
      document.addEventListener('mousemove', handleMouseMove, { capture: true, passive: true });
      document.addEventListener('click', handleClick, { capture: true, passive: false });
      document.addEventListener('keydown', handleKeyDown, { capture: true, passive: false });
      // Also add to window for better ESC handling
      window.addEventListener('keydown', handleKeyDown, { capture: true, passive: false });
      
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
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      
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
      
      // Stop selection (but keep highlight for context, we will manage it from inline editor)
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
      
      console.log('Element selected, opening inline editor:', elementData);
      
      // Open small inline editor near the clicked element
      openInlineEditor(element, elementData);
      
      return false;
    }
  
    function handleKeyDown(e) {
      if (!isSelecting) return;
      
      if (e.key === 'Escape' || e.keyCode === 27) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        
        // Stop selection mode first
        stopElementSelection();
        
        // Ensure panel is visible and show initial state
        if (bottomPanel) {
          bottomPanel.style.display = 'flex';
          bottomPanel.style.visibility = 'visible';
        }
        updatePanelToInitial();
        
        // Notify popup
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

    // ===== Live preview tooltip (simple, without Popper) =====
    let livePreviewTooltip = null;

    function removeLivePreviewTooltip() {
      if (livePreviewTooltip && livePreviewTooltip.parentNode) {
        livePreviewTooltip.parentNode.removeChild(livePreviewTooltip);
      }
      livePreviewTooltip = null;
    }

    function ensurePreviewTooltipElement(theme) {
      theme = theme || 'dark';
      
      if (livePreviewTooltip) {
        // Update theme if tooltip already exists
        applyPreviewTheme(livePreviewTooltip, theme);
        return livePreviewTooltip;
      }

      const tooltip = document.createElement('div');
      // Use same structure & classes as SDK
      tooltip.className = 'modern-tooltip';
      tooltip.setAttribute('data-theme', theme);
      Object.assign(tooltip.style, {
        position: 'absolute',
        zIndex: '2147483647',
        pointerEvents: 'none',
        display: 'none',
        overflow: 'visible'
      });

      const content = document.createElement('div');
      content.className = 'tooltip-content';
      tooltip.appendChild(content);

      const arrow = document.createElement('div');
      // Separate class so we don't depend on SDK arrow ::before rules
      arrow.className = 'tooltip-preview-arrow';
      tooltip.appendChild(arrow);

      // Apply theme styles
      applyPreviewTheme(tooltip, theme);

      document.body.appendChild(tooltip);
      livePreviewTooltip = tooltip;
      return tooltip;
    }

    function applyPreviewTheme(tooltip, theme) {
      if (!tooltip) return;
      
      theme = theme || 'dark';
      tooltip.setAttribute('data-theme', theme);
      
      const content = tooltip.querySelector('.tooltip-content');
      const arrow = tooltip.querySelector('.tooltip-preview-arrow');
      
      if (theme === 'light') {
        // Light theme styles
        Object.assign(tooltip.style, {
          background: 'transparent',
          borderRadius: '16px',
          boxShadow: '0 24px 60px rgba(0,0,0,0.15)'
        });
        Object.assign(content.style, {
          padding: '14px 18px',
          background: 'radial-gradient(circle at 0% 0%, rgba(99, 102, 241, 0.08), transparent 40%), radial-gradient(circle at 100% 0%, rgba(139, 92, 246, 0.12), transparent 45%), radial-gradient(circle at 50% 120%, rgba(236, 72, 153, 0.10), transparent 50%), rgba(255, 255, 255, 0.98)',
          backdropFilter: 'blur(26px)',
          WebkitBackdropFilter: 'blur(26px)',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.15), 0 0 0 1px rgba(203, 213, 225, 0.5)',
          color: '#111827',
          fontFamily: 'system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
          fontSize: '13px',
          lineHeight: '1.55',
          borderRadius: '16px'
        });
        // Apply dark colors to formatted text in light theme
        const strongElements = content.querySelectorAll('strong');
        strongElements.forEach(el => {
          el.style.color = '#020617';
          el.style.fontWeight = '600';
        });
        const emElements = content.querySelectorAll('em');
        emElements.forEach(el => {
          el.style.color = '#111827';
          el.style.fontStyle = 'italic';
        });
        const hElements = content.querySelectorAll('h1, h2, h3');
        hElements.forEach(el => {
          el.style.color = '#020617';
        });
        if (arrow) {
          Object.assign(arrow.style, {
            position: 'absolute',
            width: '10px',
            height: '10px',
            background: 'rgba(255, 255, 255, 0.98)',
            boxShadow: '0 0 0 1px rgba(203, 213, 225, 0.5)',
            borderRadius: '0'
          });
        }
      } else {
        // Dark theme styles (default)
        Object.assign(tooltip.style, {
          background: 'transparent',
          borderRadius: '16px',
          boxShadow: '0 24px 60px rgba(15,23,42,0.6)'
        });
        Object.assign(content.style, {
          padding: '14px 18px',
          background: 'radial-gradient(circle at 0% 0%, rgba(56, 189, 248, 0.12), transparent 40%), radial-gradient(circle at 100% 0%, rgba(129, 140, 248, 0.20), transparent 45%), radial-gradient(circle at 50% 120%, rgba(236, 72, 153, 0.16), transparent 50%), rgba(15, 23, 42, 0.95)',
          backdropFilter: 'blur(26px)',
          WebkitBackdropFilter: 'blur(26px)',
          boxShadow: '0 24px 60px rgba(15, 23, 42, 0.6), 0 0 0 1px rgba(148, 163, 184, 0.24)',
          color: '#e5e7eb',
          fontFamily: 'system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
          fontSize: '13px',
          lineHeight: '1.55',
          borderRadius: '16px'
        });
        // Reset formatted text colors for dark theme
        const strongElements = content.querySelectorAll('strong');
        strongElements.forEach(el => {
          el.style.color = '#f9fafb';
          el.style.fontWeight = '600';
        });
        const emElements = content.querySelectorAll('em');
        emElements.forEach(el => {
          el.style.color = '#a5b4fc';
          el.style.fontStyle = 'italic';
        });
        const hElements = content.querySelectorAll('h1, h2, h3');
        hElements.forEach(el => {
          el.style.color = '#f9fafb';
        });
        if (arrow) {
          Object.assign(arrow.style, {
            position: 'absolute',
            width: '10px',
            height: '10px',
            background: 'rgba(15, 23, 42, 0.95)',
            boxShadow: 'none',
            borderRadius: '0'
          });
        }
      }
    }

    function updatePreviewTooltipContent(text) {
      if (!livePreviewTooltip) return;
      const content = livePreviewTooltip.querySelector('.tooltip-content');
      if (!content) return;
      // Use same parsing logic as SDK
      let html = (text || '')
        // Headers (must be before bold/italic to avoid conflicts)
        .replace(/^### (.+)$/gm, '<h3 style="font-size: 15px; font-weight: 600; margin: 0 0 8px 0; color: inherit;">$1</h3>')
        .replace(/^## (.+)$/gm, '<h2 style="font-size: 17px; font-weight: 600; margin: 0 0 8px 0; color: inherit;">$1</h2>')
        .replace(/^# (.+)$/gm, '<h1 style="font-size: 19px; font-weight: 600; margin: 0 0 8px 0; color: inherit;">$1</h1>')
        // Line breaks
        .replace(/\n/g, '<br>')
        // Bold
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/__(.+?)__/g, '<strong>$1</strong>')
        // Italic
        .replace(/\*(.+?)\*/g, '<em>$1</em>')
        .replace(/_(.+?)_/g, '<em>$1</em>');
      content.innerHTML = html || '<span style="opacity:0.7;">Preview will appear here…</span>';
      // Reapply theme to ensure formatted text has correct colors
      const theme = livePreviewTooltip.getAttribute('data-theme') || 'dark';
      applyPreviewTheme(livePreviewTooltip, theme);
    }

    function positionPreviewTooltip(targetElement, placement) {
      if (!livePreviewTooltip || !targetElement) return;
      const rect = targetElement.getBoundingClientRect();
      const scrollX = window.scrollX || window.pageXOffset || 0;
      const scrollY = window.scrollY || window.pageYOffset || 0;

      // Temporarily show to measure size
      livePreviewTooltip.style.visibility = 'hidden';
      livePreviewTooltip.style.display = 'block';
      const tooltipRect = livePreviewTooltip.getBoundingClientRect();

      const offset = 8;
      let top = 0;
      let left = 0;
      const p = placement || 'top';

      if (p === 'bottom') {
        top = rect.bottom + offset + scrollY;
        left = rect.left + scrollX + (rect.width - tooltipRect.width) / 2;
      } else if (p === 'left') {
        top = rect.top + scrollY + (rect.height - tooltipRect.height) / 2;
        left = rect.left + scrollX - tooltipRect.width - offset;
      } else if (p === 'right') {
        top = rect.top + scrollY + (rect.height - tooltipRect.height) / 2;
        left = rect.right + scrollX + offset;
      } else {
        // default: top
        top = rect.top + scrollY - tooltipRect.height - offset;
        left = rect.left + scrollX + (rect.width - tooltipRect.width) / 2;
      }

      // Simple viewport clamping
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight || document.documentElement.clientHeight;
      const padding = 4;
      if (left < scrollX + padding) left = scrollX + padding;
      if (left + tooltipRect.width > scrollX + vw - padding) {
        left = scrollX + vw - padding - tooltipRect.width;
      }
      if (top < scrollY + padding) top = rect.bottom + offset + scrollY;
      if (top + tooltipRect.height > scrollY + vh - padding) {
        top = scrollY + vh - padding - tooltipRect.height;
      }

      livePreviewTooltip.style.left = left + 'px';
      livePreviewTooltip.style.top = top + 'px';
      livePreviewTooltip.style.visibility = 'visible';
      livePreviewTooltip.classList.add('tooltip-visible');

      // Position arrow relative to tooltip (centered on the attached side).
      // Стрелка частично уходит "под" пузырь за счёт z-index, поэтому верхняя половина не видна.
      const arrowEl = livePreviewTooltip.querySelector('.tooltip-preview-arrow');
      if (arrowEl) {
        const halfSize = 5; // половина высоты/ширины квадрата
        arrowEl.style.zIndex = '-1';
        arrowEl.style.transform = 'rotate(45deg)';
        if (p === 'bottom') {
          // пузырь над элементом, стрелка снизу
          arrowEl.style.top = -halfSize + 'px';
          arrowEl.style.bottom = '';
          arrowEl.style.left = '50%';
          arrowEl.style.right = '';
          arrowEl.style.transform = 'translateX(-50%) rotate(45deg)';
        } else if (p === 'left') {
          arrowEl.style.left = '';
          arrowEl.style.right = -halfSize + 'px';
          arrowEl.style.top = '50%';
          arrowEl.style.bottom = '';
          arrowEl.style.transform = 'translateY(-50%) rotate(45deg)';
        } else if (p === 'right') {
          arrowEl.style.right = '';
          arrowEl.style.left = -halfSize + 'px';
          arrowEl.style.top = '50%';
          arrowEl.style.bottom = '';
          arrowEl.style.transform = 'translateY(-50%) rotate(45deg)';
        } else {
          // default: top
          arrowEl.style.bottom = -halfSize + 'px';
          arrowEl.style.top = '';
          arrowEl.style.left = '50%';
          arrowEl.style.right = '';
          arrowEl.style.transform = 'translateX(-50%) rotate(45deg)';
        }
      }
    }

    function updateLivePreview(targetElement, text, placement, theme) {
      if (!targetElement) return;
      ensurePreviewTooltipElement(theme || 'dark');
      updatePreviewTooltipContent(text);
      positionPreviewTooltip(targetElement, placement);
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
          var page = matchingPage || { path: pathname, tooltips: [], banners: [] };
          var tooltips = (page && Array.isArray(page.tooltips)) ? page.tooltips : [];
          var banners = (page && Array.isArray(page.banners)) ? page.banners : [];

          // Render all array fields from config (tooltips, banners, and future arrays)
          var allCollections = [];
          try {
            Object.keys(page || {}).forEach(function (k) {
              if (Array.isArray(page[k])) {
                allCollections.push({ key: k, items: page[k] });
              }
            });
          } catch (e) {}

          // Stable order: known first, then the rest
          var preferred = ['tooltips', 'banners'];
          allCollections.sort(function (a, b) {
            var ia = preferred.indexOf(a.key);
            var ib = preferred.indexOf(b.key);
            if (ia === -1 && ib === -1) return (a.key < b.key ? -1 : 1);
            if (ia === -1) return 1;
            if (ib === -1) return -1;
            return ia - ib;
          });

          var listHtml = allCollections.map(function (col) {
            var key = col.key;
            var items = col.items || [];
            var label = key === 'tooltips' ? 'tooltip(s)' : (key === 'banners' ? 'banner(s)' : (key + '(s)'));
            var sectionId = 'cfgSection_' + key;
            var listId = 'cfgList_' + key;
            var arrowId = 'cfgArrow_' + key;
            var titleId = 'cfgTitle_' + key;

            var inner = '';
            if (key === 'tooltips') {
              inner = items.map(function (t) {
                var sel = (t.selector || '').slice(0, 45);
                if ((t.selector || '').length > 45) sel += '\u2026';
                var cnt = (t.content || '').slice(0, 50);
                if ((t.content || '').length > 50) cnt += '\u2026';
                return (
                  '<div class="tooltip-existing-item" data-item-type="tooltips" data-item-id="' + esc(t.id) + '">' +
                    '<div class="tooltip-existing-main">' +
                      '<span class="tooltip-existing-selector" title="' + esc(t.selector || '') + '">' + esc(sel) + '</span>' +
                      '<span class="tooltip-existing-content" title="' + esc(t.content || '') + '">' + esc(cnt) + '</span>' +
                    '</div>' +
                    '<div class="tooltip-existing-right">' +
                      '<span class="tooltip-existing-placement">' + esc((t.placement || 'top')) + '</span>' +
                      '<button type="button" class="tooltip-edit-btn">Edit</button>' +
                      '<button type="button" class="tooltip-delete-btn">Delete</button>' +
                    '</div>' +
                  '</div>'
                );
              }).join('');
            } else if (key === 'banners') {
              inner = items.map(function (b) {
                var ttl = (b.title || '').slice(0, 45);
                if ((b.title || '').length > 45) ttl += '\u2026';
                var msg = (b.message || '').slice(0, 50);
                if ((b.message || '').length > 50) msg += '\u2026';
                return (
                  '<div class="tooltip-existing-item" data-item-type="banners" data-item-id="' + esc(b.id) + '">' +
                    '<div class="tooltip-existing-main">' +
                      '<span class="tooltip-existing-selector" title="' + esc(b.title || '') + '">' + esc(ttl || 'Untitled') + '</span>' +
                      '<span class="tooltip-existing-content" title="' + esc(b.message || '') + '">' + esc(msg) + '</span>' +
                    '</div>' +
                    '<div class="tooltip-existing-right">' +
                      '<span class="tooltip-existing-placement">' + esc((b.theme || 'dark')) + '</span>' +
                      '<button type="button" class="tooltip-edit-btn" data-item-type="banners">Edit</button>' +
                      '<button type="button" class="tooltip-delete-btn" data-item-type="banners">Delete</button>' +
                    '</div>' +
                  '</div>'
                );
              }).join('');
            } else {
              // Future: show basic list preview without edit yet
              inner = items.map(function (x) {
                var txt = '';
                try { txt = JSON.stringify(x); } catch (e) { txt = String(x); }
                if (txt.length > 90) txt = txt.slice(0, 90) + '\u2026';
                return (
                  '<div class="tooltip-existing-item" data-item-type="' + esc(key) + '">' +
                    '<div class="tooltip-existing-main">' +
                      '<span class="tooltip-existing-selector">' + esc(key) + '</span>' +
                      '<span class="tooltip-existing-content" title="' + esc(txt) + '">' + esc(txt) + '</span>' +
                    '</div>' +
                    '<div class="tooltip-existing-right">' +
                      '<span class="tooltip-existing-placement">—</span>' +
                    '</div>' +
                  '</div>'
                );
              }).join('');
            }

            return (
              '<div class="tooltip-existing-section" id="' + esc(sectionId) + '">' +
                '<div class="tooltip-existing-title' + (items.length ? '' : ' tooltip-existing-title-empty') + '" id="' + esc(titleId) + '" data-list-id="' + esc(listId) + '" data-arrow-id="' + esc(arrowId) + '">' +
                  '<span class="tooltip-count-label">' + items.length + ' ' + esc(label) + '</span>' +
                  (items.length ? '<span class="tooltip-toggle-arrow" id="' + esc(arrowId) + '">▼</span>' : '') +
                '</div>' +
                (items.length ? '<div class="tooltip-existing-list" id="' + esc(listId) + '">' + inner + '</div>' : '') +
              '</div>'
            );
          }).join('');

          if (!listHtml) {
            listHtml =
              '<div class="tooltip-existing-section">' +
                '<div class="tooltip-existing-title tooltip-existing-title-empty">' +
                  '<span class="tooltip-count-label">No items yet</span>' +
                '</div>' +
              '</div>';
          }
          body.innerHTML = listHtml +
            '<div class="tooltip-panel-initial">' +
            '<div class="tooltip-add-dropdown-wrapper">' +
            '<button class="tooltip-btn-primary" id="tooltipPanelAddBtn">➕ Add</button>' +
            '<div class="tooltip-add-dropdown" id="tooltipAddDropdown">' +
            '<button class="tooltip-dropdown-item" data-action="tooltip">Add Tooltip</button>' +
            '<button class="tooltip-dropdown-item" data-action="banner">Add Banner</button>' +
            '<button class="tooltip-dropdown-item" data-action="onboarding">Add Onboarding Flow</button>' +
            '</div>' +
            '</div>' +
            '<p class="tooltip-panel-hint" style="display:none;"></p>' +
            '</div>';
          var addBtn = body.querySelector('#tooltipPanelAddBtn');
          var dropdownWrapper = body.querySelector('.tooltip-add-dropdown-wrapper');
          var dropdown = body.querySelector('#tooltipAddDropdown');
          var dropdownItems = body.querySelectorAll('.tooltip-dropdown-item');
          
          // Toggle dropdown on button click
          if (addBtn && dropdownWrapper) {
            addBtn.addEventListener('click', function(e) {
              e.stopPropagation();
              dropdownWrapper.classList.toggle('dropdown-open');
            });
            
            // Close dropdown when clicking outside
            document.addEventListener('click', function(e) {
              if (!dropdownWrapper.contains(e.target)) {
                dropdownWrapper.classList.remove('dropdown-open');
              }
            });
          }
          
          // Handle dropdown item clicks
          dropdownItems.forEach(function(item) {
            item.addEventListener('click', function(e) {
              e.stopPropagation();
              var action = item.getAttribute('data-action');
              dropdownWrapper.classList.remove('dropdown-open');
              
              if (action === 'tooltip') {
                startElementSelection();
                updatePanelToSelecting();
              } else if (action === 'banner') {
                openBannerCreatePanel(addBtn || dropdownWrapper);
              } else if (action === 'onboarding') {
                // TODO: Implement onboarding flow creation
                console.log('Add Onboarding Flow clicked');
              }
            });
          });

          // Toggle any section list (tooltips, banners, future arrays)
          body.querySelectorAll('.tooltip-existing-title').forEach(function (titleEl) {
            var listId = titleEl.getAttribute('data-list-id');
            var arrowId = titleEl.getAttribute('data-arrow-id');
            if (!listId || !arrowId) return;
            var listEl = body.querySelector('#' + CSS.escape(listId));
            var arrowEl = body.querySelector('#' + CSS.escape(arrowId));
            if (!listEl || !arrowEl) return;
            titleEl.style.cursor = 'pointer';
            titleEl.addEventListener('click', function () {
              listEl.classList.toggle('tooltip-list-expanded');
              arrowEl.textContent = listEl.classList.contains('tooltip-list-expanded') ? '▲' : '▼';
            });
          });

          body.querySelectorAll('.tooltip-edit-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var item = btn.closest('.tooltip-existing-item');
              var tid = item && (item.getAttribute('data-item-id') || item.getAttribute('data-tooltip-id'));
              var itemType = (btn.getAttribute('data-item-type') || (item && item.getAttribute('data-item-type')) || 'tooltips');
              if (itemType === 'banners') {
                var b = banners.filter(function (x) { return String(x.id || '') === String(tid || ''); })[0];
                if (!b) return;
                body.querySelectorAll('.tooltip-existing-item').forEach(function (el) { el.classList.remove('tooltip-item-selected'); });
                if (item) item.classList.add('tooltip-item-selected');
                openBannerEditPanel(b, tid, item);
                return;
              }
              var t = tooltips.filter(function (x) { return String(x.id || '') === String(tid || ''); })[0];
              if (!t) return;
              
              // Highlight selected item
              body.querySelectorAll('.tooltip-existing-item').forEach(function (el) {
                el.classList.remove('tooltip-item-selected');
              });
              if (item) item.classList.add('tooltip-item-selected');
              
              // Open floating edit window to the right of the list/item
              openEditSidebar(t, tid, item);
            });
          });

          body.querySelectorAll('.tooltip-delete-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var item = btn.closest('.tooltip-existing-item');
              var tid = item && (item.getAttribute('data-item-id') || item.getAttribute('data-tooltip-id'));
              var itemType = (btn.getAttribute('data-item-type') || (item && item.getAttribute('data-item-type')) || 'tooltips');
              if (itemType === 'banners') {
                if (!tid || !confirm('Delete this banner?')) return;
                chrome.storage.local.get(['project'], function (r2) {
                  var proj = r2 && r2.project;
                  if (!proj) return;
                  fetchProjectConfig(proj.id).then(function (c) {
                    var pgs = normalizeConfig(c != null ? c : []);
                    var mp = findMatchingPage(pgs, pathname);
                    if (!mp || !Array.isArray(mp.banners)) return;
                    mp.banners = mp.banners.filter(function (x) { return String(x.id || '') !== String(tid || ''); });
                    patchProjectConfig(proj.id, pgs).then(function () { refreshPanelInitial(); }).catch(function () { refreshPanelInitial(); });
                  }).catch(function () { refreshPanelInitial(); });
                });
                return;
              }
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
          bottom: 16px !important;
          left: 0 !important;
          right: 0 !important;
          width: 100vw !important;
          min-width: 100% !important;
          z-index: 2147483647 !important;
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
          pointer-events: auto !important;
          display: flex !important;
          justify-content: center !important; /* центрируем внутренний блок */
        }
        #tooltip-bottom-panel .tooltip-panel-content {
          background: transparent !important;
          box-shadow: none !important;
          border: none !important;
          width: auto !important;
          max-width: min(560px, 94vw) !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
          padding: 0 !important;
          display: flex !important;
          flex-direction: column !important;
          align-items: center !important;
        }
        #tooltip-bottom-panel .tooltip-panel-header {
          display: none !important;
        }
        #tooltip-bottom-panel .tooltip-panel-body-wrapper {
          display: flex !important;
          height: auto !important;
          justify-content: center !important; /* центрируем содержимое по горизонтали */
        }
        #tooltip-bottom-panel .tooltip-panel-body {
          flex: 0 0 auto !important;
          padding: 0 !important;
          overflow: visible !important;
          min-width: 0 !important;
          height: auto !important;
          display: flex !important;
          flex-direction: row !important;
          align-items: center !important;
          justify-content: center !important;
          gap: 12px !important;
        }
        #tooltip-bottom-panel .tooltip-panel-edit-sidebar {
          display: none !important;           /* скрываем старый сайдбар редактирования */
          width: 0 !important;
          overflow: hidden !important;
          border: none !important;
        }
        #tooltip-bottom-panel .tooltip-panel-edit-sidebar.active {
          transform: translateX(0) !important;
          opacity: 1 !important;
        }
        #tooltip-bottom-panel .tooltip-edit-sidebar-content {
          padding: 16px !important;
          width: 320px !important;
          box-sizing: border-box !important;
          display: flex !important;
          flex-direction: column !important;
          height: auto !important;
          max-height: 220px !important;
        }
        #tooltip-bottom-panel .tooltip-panel-initial {
          text-align: center !important;
          padding: 0 !important;
          width: auto !important;
          display: flex !important;
          justify-content: center !important;
        }
        #tooltip-bottom-panel .tooltip-btn-primary {
          background: #111827 !important;
          color: #ffffff !important;
          border: none !important;
          padding: 10px 22px !important;
          border-radius: 999px !important;
          font-weight: 600 !important;
          font-size: 13px !important;
          cursor: pointer !important;
          transition: all 0.15s ease-out !important;
          margin-bottom: 8px !important;
          box-shadow: 0 4px 10px rgba(15, 23, 42, 0.3) !important;
        }
        #tooltip-bottom-panel .tooltip-btn-primary:hover {
          background: #020617 !important;
          transform: translateY(-1px) !important;
          box-shadow: 0 6px 16px rgba(15, 23, 42, 0.4) !important;
        }
        #tooltip-bottom-panel .tooltip-add-dropdown-wrapper {
          position: relative !important;
          display: inline-block !important;
        }
        #tooltip-bottom-panel .tooltip-add-dropdown {
          position: absolute !important;
          bottom: calc(100% + 8px) !important;
          left: 0 !important;
          background: #111827 !important;
          border-radius: 8px !important;
          box-shadow: 0 10px 30px rgba(15, 23, 42, 0.35) !important;
          min-width: 180px !important;
          opacity: 0 !important;
          visibility: hidden !important;
          transform: translateY(4px) !important;
          transition: opacity 0.2s ease-out, transform 0.2s ease-out, visibility 0.2s ease-out !important;
          z-index: 2147483646 !important;
          overflow: hidden !important;
          border: 1px solid rgba(148, 163, 184, 0.25) !important;
        }
        #tooltip-bottom-panel .tooltip-add-dropdown-wrapper.dropdown-open .tooltip-add-dropdown {
          opacity: 1 !important;
          visibility: visible !important;
          transform: translateY(0) !important;
        }
        #tooltip-bottom-panel .tooltip-dropdown-item {
          display: block !important;
          width: 100% !important;
          padding: 10px 16px !important;
          background: transparent !important;
          border: none !important;
          color: #ffffff !important;
          font-size: 13px !important;
          font-weight: 600 !important;
          text-align: left !important;
          cursor: pointer !important;
          transition: background 0.15s ease !important;
          margin: 0 !important;
          border-radius: 0 !important;
          box-shadow: none !important;
        }
        #tooltip-bottom-panel .tooltip-dropdown-item:hover {
          background: #020617 !important;
          transform: none !important;
        }
        #tooltip-bottom-panel .tooltip-dropdown-item:active {
          background: #0b1220 !important;
        }
        #tooltip-bottom-panel .tooltip-dropdown-item:first-child {
          border-radius: 8px 8px 0 0 !important;
        }
        #tooltip-bottom-panel .tooltip-dropdown-item:last-child {
          border-radius: 0 0 8px 8px !important;
        }
        #tooltip-bottom-panel .tooltip-dropdown-item:only-child {
          border-radius: 8px !important;
        }
        #tooltip-bottom-panel .tooltip-panel-hint {
          color: #475569 !important;
          font-size: 13px !important;
          margin: 0 !important;
        }
        /* Banner preview (top of page) */
        .tooltip-banner-preview {
          position: fixed !important;
          top: 0 !important;
          left: 0 !important;
          right: 0 !important;
          z-index: 2147483647 !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          padding: 12px 16px !important;
          background: rgba(17, 24, 39, 0.92) !important;
          backdrop-filter: blur(10px) !important;
          -webkit-backdrop-filter: blur(10px) !important;
          color: #ffffff !important;
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
          box-shadow: 0 12px 30px rgba(15, 23, 42, 0.35) !important;
          border-bottom: 1px solid rgba(148, 163, 184, 0.25) !important;
          transform: translateY(-110%) !important;
          transition: transform 0.18s ease-out !important;
          pointer-events: none !important;
        }
        .tooltip-banner-preview[data-theme="light"] {
          background: rgba(255, 255, 255, 0.92) !important;
          color: #0f172a !important;
          border-bottom: 1px solid rgba(15, 23, 42, 0.10) !important;
          box-shadow: 0 12px 30px rgba(15, 23, 42, 0.18) !important;
        }
        .tooltip-banner-preview.active {
          transform: translateY(0) !important;
        }
        .tooltip-banner-preview .tooltip-banner-inner {
          width: min(920px, calc(100vw - 24px)) !important;
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
          gap: 14px !important;
        }
        .tooltip-banner-preview .tooltip-banner-text {
          display: flex !important;
          flex-direction: column !important;
          gap: 2px !important;
          overflow: hidden !important;
        }
        .tooltip-banner-preview .tooltip-banner-title {
          font-size: 13px !important;
          font-weight: 700 !important;
          letter-spacing: 0.2px !important;
          white-space: nowrap !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
        }
        .tooltip-banner-preview .tooltip-banner-message {
          font-size: 12px !important;
          opacity: 0.9 !important;
          white-space: nowrap !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
        }
        .tooltip-banner-preview .tooltip-banner-cta {
          flex: 0 0 auto !important;
          background: #ffffff !important;
          color: #111827 !important;
          border-radius: 999px !important;
          padding: 8px 12px !important;
          font-size: 12px !important;
          font-weight: 700 !important;
          box-shadow: 0 6px 16px rgba(0, 0, 0, 0.2) !important;
        }
        .tooltip-banner-preview[data-theme="light"] .tooltip-banner-message {
          opacity: 0.8 !important;
        }
        .tooltip-banner-preview[data-theme="light"] .tooltip-banner-cta {
          background: #111827 !important;
          color: #ffffff !important;
          box-shadow: 0 6px 16px rgba(15, 23, 42, 0.18) !important;
        }
        #tooltip-bottom-panel .tooltip-form-group {
          margin-bottom: 16px !important;
        }
        #tooltip-bottom-panel .tooltip-form-group label {
          display: block !important;
          color: #0f172a !important;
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
          border: 1px solid #cbd5e1 !important;
          border-radius: 8px !important;
          font-size: 13px !important;
          font-family: inherit !important;
          background: rgba(255, 255, 255, 0.9) !important;
          color: #020617 !important;
          box-sizing: border-box !important;
        }
        #tooltip-bottom-panel .tooltip-form-group input::placeholder,
        #tooltip-bottom-panel .tooltip-form-group textarea::placeholder {
          color: #94a3b8 !important;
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
          background: #e5e7eb !important;
          color: #111827 !important;
        }
        #tooltip-bottom-panel .tooltip-btn-secondary:hover {
          background: #d1d5db !important;
          color: #020617 !important;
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
          color: #0f172a !important;
          font-weight: 400 !important;
          margin-bottom: 4px !important;
          background: rgba(248, 250, 252, 0.9) !important;
          transition: border-color 0.15s, background 0.15s !important;
        }
        #tooltip-bottom-panel .tooltip-strategy-item:hover {
          background: rgba(239, 246, 255, 0.95) !important;
        }
        #tooltip-bottom-panel .tooltip-strategy-item.selected {
          border-color: #4f46e5 !important;
          background: rgba(224, 231, 255, 0.9) !important;
        }
        #tooltip-bottom-panel .tooltip-strategy-item .sel-preview {
          font-size: 10px !important;
          color: #94a3b8 !important;
          font-family: 'Courier New', monospace !important;
          word-break: break-all !important;
          margin-top: 2px !important;
        }
        #tooltip-bottom-panel .tooltip-warning {
          background: rgba(254, 243, 199, 0.8) !important;
          border: 1px solid rgba(245, 158, 11, 0.7) !important;
          border-radius: 6px !important;
          padding: 10px !important;
          font-size: 11px !important;
          color: #92400e !important;
          margin-top: 10px !important;
          line-height: 1.4 !important;
        }
        #tooltip-bottom-panel .tooltip-panel-loading { color: #64748b; text-align: center; padding: 16px; font-size: 13px; }
        #tooltip-bottom-panel .tooltip-panel-notlogged { color: #ea580c; text-align: center; padding: 16px; font-size: 13px; background: rgba(255, 247, 237, 0.9); border-radius: 8px; }
        #tooltip-bottom-panel .tooltip-existing-section {
          margin-bottom: 4px !important;
          position: relative !important; /* якорь для всплывающего списка */
          width: auto !important;
          display: flex !important;
          justify-content: center !important;
        }
        #tooltip-bottom-panel .tooltip-existing-title {
          color: #0f172a !important;
          font-size: 13px !important;
          font-weight: 600 !important;
          margin-bottom: 0 !important;
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          padding: 6px 12px !important;
          background: rgba(248, 250, 252, 0.96) !important;
          border-radius: 999px !important;
          transition: background 0.2s, box-shadow 0.2s, transform 0.1s !important;
          cursor: pointer !important;
          gap: 6px !important;
          box-shadow: 0 4px 10px rgba(15, 23, 42, 0.12) !important;
          border: 1px solid rgba(203, 213, 225, 0.9) !important;
        }
        #tooltip-bottom-panel .tooltip-existing-title:hover {
          background: rgba(239, 246, 255, 0.96) !important;
          transform: translateY(-1px) !important;
          box-shadow: 0 6px 16px rgba(15, 23, 42, 0.16) !important;
        }
        #tooltip-bottom-panel .tooltip-toggle-arrow {
          font-size: 12px !important;
          color: #64748b !important;
          transition: transform 0.25s ease, color 0.2s !important;
          user-select: none !important;
        }
        #tooltip-bottom-panel .tooltip-existing-title:hover .tooltip-toggle-arrow {
          color: #0f172a !important;
        }
        #tooltip-bottom-panel .tooltip-existing-title-empty {
          cursor: default !important;
          box-shadow: none !important;
          opacity: 0.7 !important;
        }
        #tooltip-bottom-panel .tooltip-existing-title-empty:hover {
          transform: none !important;
          box-shadow: none !important;
        }
        #tooltip-bottom-panel .tooltip-existing-list {
          display: flex !important;
          flex-direction: column !important;
          gap: 0 !important;
          position: absolute !important;
          left: 50% !important;
          transform: translateX(-50%) !important;
          bottom: calc(100% + 8px) !important; /* выплывает прямо над кнопкой по центру */
          max-height: 0 !important;
          overflow: hidden !important;
          transition: max-height 0.25s ease, padding 0.25s ease, opacity 0.25s ease !important;
          padding: 0 !important;
          margin: 0 !important;
          opacity: 0 !important;
          pointer-events: none !important;
          background: rgba(248, 250, 252, 0.98) !important;
          box-shadow: 0 10px 30px rgba(15, 23, 42, 0.35) !important;
          border-radius: 10px !important;
          border: 1px solid rgba(203, 213, 225, 0.95) !important;
          z-index: 2147483646 !important;
          min-width: 320px !important;
          max-width: min(520px, 96vw) !important; /* окно заметно шире кнопки */
        }
        #tooltip-bottom-panel .tooltip-existing-list.tooltip-list-expanded {
          max-height: 260px !important;
          padding: 8px 0 !important;
          overflow-y: auto !important;
          opacity: 1 !important;
          pointer-events: auto !important;
        }
        #tooltip-bottom-panel .tooltip-existing-item {
          display: flex !important;
          flex-wrap: nowrap !important;
          align-items: center !important;
          justify-content: space-between !important;
          gap: 10px !important;
          padding: 10px 12px !important;
          background: #ffffff !important;
          font-size: 12px !important;
          transition: background 0.2s, border-color 0.2s !important;
          border-top: 1px solid rgba(226, 232, 240, 0.95) !important;
        }
        #tooltip-bottom-panel .tooltip-existing-main {
          display: flex !important;
          flex-direction: column !important;
          max-width: 260px !important;
          overflow: hidden !important;
        }
        #tooltip-bottom-panel .tooltip-existing-right {
          display: flex !important;
          align-items: center !important;
          gap: 8px !important;
          flex-shrink: 0 !important;
        }
        #tooltip-bottom-panel .tooltip-existing-item.tooltip-item-selected {
          background: rgba(239, 246, 255, 0.9) !important;
          border-color: transparent !important;
        }
        #tooltip-bottom-panel .tooltip-existing-selector {
          color: #111827 !important;
          font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif !important;
          font-weight: 500 !important;
          max-width: 260px !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
          white-space: nowrap !important;
        }
        #tooltip-bottom-panel .tooltip-existing-content {
          color: #4b5563 !important;
          max-width: 260px !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
          white-space: nowrap !important;
          margin-top: 2px !important;
        }
        #tooltip-bottom-panel .tooltip-existing-placement { color: #64748b !important; font-size: 11px !important; }
        #tooltip-bottom-panel .tooltip-edit-btn,
        #tooltip-bottom-panel .tooltip-delete-btn {
          padding: 5px 12px !important;
          font-size: 11px !important;
          border-radius: 999px !important;
          cursor: pointer !important;
          font-weight: 500 !important;
          border: 1px solid transparent !important;
          background: #ffffff !important;
        }
        #tooltip-bottom-panel .tooltip-edit-btn {
          border-color: #d1d5db !important;
          color: #111827 !important;
        }
        #tooltip-bottom-panel .tooltip-edit-btn:hover {
          background: #f3f4f6 !important;
        }
        #tooltip-bottom-panel .tooltip-delete-btn {
          border-color: #fecaca !important;
          background: #fef2f2 !important;
          color: #b91c1c !important;
        }
        #tooltip-bottom-panel .tooltip-delete-btn:hover {
          background: #fee2e2 !important;
        }
        #tooltip-bottom-panel .tooltip-edit-sidebar-content h4 {
          color: #0f172a !important;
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
          color: #9ca3af !important;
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
          background: rgba(226, 232, 240, 0.9) !important;
          color: #020617 !important;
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
          color: #0f172a !important;
          font-size: 13px !important;
          font-weight: 600 !important;
          text-transform: uppercase !important;
          letter-spacing: 0.5px !important;
        }
        #tooltip-bottom-panel .tooltip-edit-form-group input,
        #tooltip-bottom-panel .tooltip-edit-form-group textarea,
        #tooltip-bottom-panel .tooltip-edit-form-group select {
          padding: 12px 14px !important;
          border: 2px solid #e2e8f0 !important;
          border-radius: 8px !important;
          background: rgba(255, 255, 255, 0.9) !important;
          color: #020617 !important;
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
          box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.16) !important;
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
        .tooltip-edit-floating-panel {
          position: fixed !important;
          z-index: 2147483647 !important;
          width: 320px !important;
          max-height: 80vh !important;
          background: #ffffff !important;
          border-radius: 8px !important;
          box-shadow: 0 10px 30px rgba(15, 23, 42, 0.16) !important;
          border: 1px solid rgba(226, 232, 240, 0.9) !important;
          padding: 12px 16px 14px 16px !important;
          box-sizing: border-box !important;
          display: flex !important;
          flex-direction: column !important;
          gap: 10px !important;
          transform: translateX(8px) !important;
          opacity: 0 !important;
          transition: transform 0.18s ease-out, opacity 0.18s ease-out !important;
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
        }
        .tooltip-edit-floating-panel.active {
          transform: translateX(0) !important;
          opacity: 1 !important;
        }
        .tooltip-edit-floating-header {
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
          margin-bottom: 4px !important;
        }
        .tooltip-edit-floating-header span {
          font-size: 13px !important;
          font-weight: 600 !important;
          color: #020617 !important;
        }
        .tooltip-edit-floating-close {
          background: transparent !important;
          border: none !important;
          color: #9ca3af !important;
          font-size: 18px !important;
          cursor: pointer !important;
          width: 24px !important;
          height: 24px !important;
          border-radius: 999px !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          padding: 0 !important;
          transition: background 0.15s ease, color 0.15s ease !important;
        }
        .tooltip-edit-floating-close:hover {
          background: rgba(226, 232, 240, 0.8) !important;
          color: #020617 !important;
        }
        .tooltip-edit-form-group label {
          color: #0f172a !important;
          font-size: 12px !important;
          font-weight: 600 !important;
          margin-bottom: 4px !important;
        }
        .tooltip-edit-floating-panel .tooltip-edit-form-group {
          display: flex !important;
          flex-direction: column !important;
          align-items: stretch !important;
          gap: 4px !important;
        }
        .tooltip-edit-form-group input,
        .tooltip-edit-form-group textarea,
        .tooltip-edit-form-group select {
          padding: 7px 9px !important;
          border-radius: 8px !important;
          border: 1px solid #e2e8f0 !important;
          font-size: 13px !important;
          background: #f9fafb !important;
          color: #020617 !important;
          box-sizing: border-box !important;
          width: 100% !important;
        }
        .tooltip-edit-form-group textarea {
          min-height: 72px !important;
          resize: vertical !important;
        }
        .tooltip-edit-floating-panel .tooltip-theme-selector {
          display: flex !important;
          align-items: center !important;
          gap: 10px !important;
          margin-top: 4px !important;
        }
        .tooltip-edit-floating-panel .tooltip-theme-label {
          font-size: 12px !important;
          color: #0f172a !important;
          font-weight: 500 !important;
        }
        .tooltip-edit-floating-panel .tooltip-theme-toggle {
          position: relative !important;
          display: inline-block !important;
          width: 44px !important;
          height: 22px !important;
          cursor: pointer !important;
        }
        .tooltip-edit-floating-panel .tooltip-theme-toggle input {
          opacity: 0 !important;
          width: 0 !important;
          height: 0 !important;
        }
        .tooltip-edit-floating-panel .tooltip-theme-toggle-slider {
          position: absolute !important;
          top: 0 !important;
          left: 0 !important;
          right: 0 !important;
          bottom: 0 !important;
          background-color: rgba(55, 65, 81, 0.8) !important;
          border-radius: 22px !important;
          transition: 0.3s ease !important;
        }
        .tooltip-edit-floating-panel .tooltip-theme-toggle-slider:before {
          content: '' !important;
          position: absolute !important;
          height: 18px !important;
          width: 18px !important;
          left: 2px !important;
          bottom: 2px !important;
          background-color: white !important;
          border-radius: 50% !important;
          transition: 0.3s ease !important;
          box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2) !important;
        }
        .tooltip-edit-floating-panel .tooltip-theme-toggle input:checked + .tooltip-theme-toggle-slider {
          background-color: rgba(99, 102, 241, 0.8) !important;
        }
        .tooltip-edit-floating-panel .tooltip-theme-toggle input:checked + .tooltip-theme-toggle-slider:before {
          transform: translateX(22px) !important;
        }
        .tooltip-edit-floating-panel .tooltip-format-toolbar {
          display: flex !important;
          gap: 4px !important;
          margin-bottom: 6px !important;
          padding: 4px !important;
          background: rgba(249, 250, 251, 0.8) !important;
          border-radius: 6px !important;
          border: 1px solid rgba(209, 213, 219, 0.5) !important;
        }
        .tooltip-edit-floating-panel .tooltip-format-btn {
          background: transparent !important;
          border: none !important;
          color: #374151 !important;
          cursor: pointer !important;
          padding: 4px 10px !important;
          border-radius: 4px !important;
          font-size: 11px !important;
          font-weight: 500 !important;
          transition: background 0.2s ease !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          min-width: auto !important;
          height: 24px !important;
          white-space: nowrap !important;
        }
        .tooltip-edit-floating-panel .tooltip-format-btn:hover {
          background: rgba(243, 244, 246, 0.8) !important;
        }
        .tooltip-edit-floating-panel .tooltip-format-btn:active {
          background: rgba(99, 102, 241, 0.2) !important;
        }
        .tooltip-edit-floating-panel .tooltip-format-btn strong {
          font-weight: 700 !important;
          color: inherit !important;
        }
        .tooltip-edit-floating-panel .tooltip-format-btn em {
          font-style: italic !important;
          color: inherit !important;
        }
        .tooltip-edit-form-actions {
          display: flex !important;
          justify-content: flex-end !important;
          gap: 8px !important;
          margin-top: 10px !important;
        }
        .tooltip-edit-btn-save,
        .tooltip-edit-btn-cancel {
          padding: 7px 14px !important;
          border-radius: 999px !important;
          font-size: 13px !important;
          font-weight: 500 !important;
          border: 1px solid transparent !important;
          cursor: pointer !important;
        }
        .tooltip-edit-btn-save {
          background: #111827 !important;
          color: #ffffff !important;
          box-shadow: none !important;
        }
        .tooltip-edit-btn-save:hover {
          background: #020617 !important;
        }
        .tooltip-edit-btn-cancel {
          background: transparent !important;
          color: #4b5563 !important;
          border-color: transparent !important;
        }
        .tooltip-edit-btn-cancel:hover {
          background: rgba(243, 244, 246, 0.9) !important;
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
          <p style="color: #ffffff; text-align: center; margin: 0; text-shadow: 0 2px 8px rgba(0, 0, 0, 0.8), 0 0 2px rgba(0, 0, 0, 0.9); font-weight: 600; font-size: 15px;">
            🎯 Hover over an element and click to select it
          </p>
          <p class="tooltip-panel-hint" style="text-align: center; margin-top: 8px; color: #f0f0f0; text-shadow: 0 1px 4px rgba(0, 0, 0, 0.7), 0 0 1px rgba(0, 0, 0, 0.8);">
            Press ESC to cancel
          </p>
        </div>
      `;
    }

    // Open small transparent window near the clicked element instead of big bottom bar
    function openInlineEditor(element, data) {
      // Remove previous inline editor if any
      closeInlineEditor();
  
      const strategies = data.strategies && data.strategies.length ? data.strategies : [{ selector: data.selector, reliability: data.reliability }];
      let selectedStrategy = strategies[0];
      const warn = getUnstableClassWarning(selectedStrategy.reliability);
  
      const esc = (s) => ('' + (s || '')).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  
      inlineEditor = document.createElement('div');
      inlineEditor.className = 'tooltip-inline-editor';
      inlineEditor.setAttribute('data-theme', 'dark'); // Default theme
      inlineEditor.innerHTML = `
        <div class="tooltip-inline-header">
          <span>Tooltip for element</span>
          <button type="button" class="tooltip-inline-close" title="Close">×</button>
        </div>
        <div class="tooltip-inline-body">
          <div class="tooltip-inline-group">
            <label>Selector</label>
            <div class="tooltip-inline-selector" id="tooltipInlineSelector">${esc(selectedStrategy.selector)}</div>
            <div class="tooltip-inline-reliability" id="tooltipInlineReliability">${esc(selectedStrategy.reliability || '')}</div>
          </div>
          <div class="tooltip-inline-group">
            <label for="tooltipInlineContent">Content</label>
            <div class="tooltip-format-toolbar">
              <button type="button" class="tooltip-format-btn" data-format="bold" title="Bold">
                <strong>Bold</strong>
              </button>
              <button type="button" class="tooltip-format-btn" data-format="italic" title="Italic">
                <em>Italic</em>
              </button>
              <button type="button" class="tooltip-format-btn" data-format="heading" title="Heading">
                H1
              </button>
            </div>
            <textarea id="tooltipInlineContent" placeholder="Enter tooltip content"></textarea>
          </div>
          <div class="tooltip-inline-group">
            <label>Theme</label>
            <div class="tooltip-theme-selector">
              <span class="tooltip-theme-label">Dark</span>
              <label class="tooltip-theme-toggle">
                <input type="checkbox" id="tooltipThemeToggle">
                <span class="tooltip-theme-toggle-slider"></span>
              </label>
              <span class="tooltip-theme-label">Light</span>
            </div>
          </div>
          <div class="tooltip-inline-group">
            <label for="tooltipInlinePlacement">Placement</label>
            <select id="tooltipInlinePlacement">
              <option value="top">top</option>
              <option value="right">right</option>
              <option value="bottom">bottom</option>
              <option value="left">left</option>
            </select>
          </div>
          ${warn ? `<div class="tooltip-inline-warning">${esc(warn)}</div>` : ''}
          <div class="tooltip-inline-actions">
            <button type="button" class="tooltip-inline-cancel">Cancel</button>
            <button type="button" class="tooltip-inline-save">💾 Save</button>
          </div>
        </div>
      `;
  
      document.body.appendChild(inlineEditor);
  
      // Basic styles for inline editor (transparent small window)
      if (!document.getElementById('tooltip-inline-editor-styles')) {
        const style = document.createElement('style');
        style.id = 'tooltip-inline-editor-styles';
        style.textContent = `
          .tooltip-inline-editor {
            position: absolute !important;
            z-index: 2147483647 !important;
            min-width: 260px !important;
            max-width: 320px !important;
            background: rgba(15, 23, 42, 0.88) !important;
            backdrop-filter: blur(10px) !important;
            -webkit-backdrop-filter: blur(10px) !important;
            border-radius: 10px !important;
            box-shadow: 0 12px 40px rgba(15, 23, 42, 0.6) !important;
            color: #f9fafb !important;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
            border: 1px solid rgba(148, 163, 184, 0.5) !important;
            overflow: hidden !important;
          }
          .tooltip-inline-header {
            display: flex !important;
            align-items: center !important;
            justify-content: space-between !important;
            padding: 8px 10px !important;
            font-size: 13px !important;
            background: linear-gradient(to right, rgba(79, 70, 229, 0.7), rgba(124, 58, 237, 0.7)) !important;
          }
          .tooltip-inline-header span {
            font-weight: 600 !important;
          }
          .tooltip-inline-close {
            background: transparent !important;
            border: none !important;
            color: #e5e7eb !important;
            cursor: pointer !important;
            font-size: 18px !important;
            line-height: 1 !important;
            padding: 0 !important;
            width: 24px !important;
            height: 24px !important;
            border-radius: 9999px !important;
          }
          .tooltip-inline-close:hover {
            background: rgba(15, 23, 42, 0.4) !important;
          }
          .tooltip-inline-body {
            padding: 10px 12px 12px 12px !important;
          }
          .tooltip-inline-group {
            margin-bottom: 8px !important;
          }
          .tooltip-inline-group label {
            display: block !important;
            font-size: 11px !important;
            font-weight: 600 !important;
            margin-bottom: 4px !important;
            color: #e5e7eb !important;
          }
          .tooltip-inline-selector {
            font-size: 11px !important;
            background: rgba(15, 23, 42, 0.9) !important;
            border-radius: 6px !important;
            padding: 6px 8px !important;
            font-family: 'Courier New', monospace !important;
            word-break: break-all !important;
            border: 1px solid rgba(55, 65, 81, 0.9) !important;
            margin-bottom: 4px !important;
          }
          .tooltip-inline-reliability {
            font-size: 11px !important;
            color: #9ca3af !important;
          }
          .tooltip-inline-group textarea,
          .tooltip-inline-group select {
            width: 100% !important;
            box-sizing: border-box !important;
            border-radius: 6px !important;
            border: 1px solid rgba(55, 65, 81, 0.9) !important;
            background: rgba(15, 23, 42, 0.9) !important;
            color: #f9fafb !important;
            font-size: 12px !important;
            padding: 6px 8px !important;
            font-family: inherit !important;
          }
          .tooltip-format-toolbar {
            display: flex !important;
            gap: 4px !important;
            margin-bottom: 6px !important;
            padding: 4px !important;
            background: rgba(15, 23, 42, 0.5) !important;
            border-radius: 6px !important;
            border: 1px solid rgba(55, 65, 81, 0.5) !important;
          }
          .tooltip-format-btn {
            background: transparent !important;
            border: none !important;
            color: #e5e7eb !important;
            cursor: pointer !important;
            padding: 4px 10px !important;
            border-radius: 4px !important;
            font-size: 11px !important;
            font-weight: 500 !important;
            transition: background 0.2s ease !important;
            display: flex !important;
            align-items: center !important;
            justify-content: center !important;
            min-width: auto !important;
            height: 24px !important;
            white-space: nowrap !important;
          }
          .tooltip-format-btn:hover {
            background: rgba(55, 65, 81, 0.6) !important;
          }
          .tooltip-format-btn:active {
            background: rgba(79, 70, 229, 0.4) !important;
          }
          .tooltip-format-btn strong {
            font-weight: 700 !important;
            color: inherit !important;
          }
          .tooltip-format-btn em {
            font-style: italic !important;
            color: inherit !important;
          }
          /* Light theme styles for format buttons */
          .tooltip-inline-editor[data-theme="light"] .tooltip-format-toolbar {
            background: rgba(249, 250, 251, 0.8) !important;
            border-color: rgba(209, 213, 219, 0.5) !important;
          }
          .tooltip-inline-editor[data-theme="light"] .tooltip-format-btn {
            color: #111827 !important;
          }
          .tooltip-inline-editor[data-theme="light"] .tooltip-format-btn strong {
            color: #020617 !important;
            font-weight: 700 !important;
          }
          .tooltip-inline-editor[data-theme="light"] .tooltip-format-btn em {
            color: #111827 !important;
          }
          .tooltip-inline-editor[data-theme="light"] .tooltip-format-btn:hover {
            background: rgba(243, 244, 246, 0.8) !important;
          }
          .tooltip-inline-editor[data-theme="light"] .tooltip-format-btn:active {
            background: rgba(99, 102, 241, 0.2) !important;
          }
          .tooltip-inline-group textarea {
            resize: vertical !important;
            min-height: 60px !important;
          }
          .tooltip-theme-selector {
            display: flex !important;
            align-items: center !important;
            gap: 10px !important;
            margin-top: 4px !important;
          }
          .tooltip-theme-label {
            font-size: 12px !important;
            color: #e5e7eb !important;
            font-weight: 500 !important;
          }
          .tooltip-theme-toggle {
            position: relative !important;
            display: inline-block !important;
            width: 44px !important;
            height: 22px !important;
            cursor: pointer !important;
          }
          .tooltip-theme-toggle input {
            opacity: 0 !important;
            width: 0 !important;
            height: 0 !important;
          }
          .tooltip-theme-toggle-slider {
            position: absolute !important;
            top: 0 !important;
            left: 0 !important;
            right: 0 !important;
            bottom: 0 !important;
            background-color: rgba(55, 65, 81, 0.8) !important;
            border-radius: 22px !important;
            transition: 0.3s ease !important;
          }
          .tooltip-theme-toggle-slider:before {
            content: '' !important;
            position: absolute !important;
            height: 18px !important;
            width: 18px !important;
            left: 2px !important;
            bottom: 2px !important;
            background-color: white !important;
            border-radius: 50% !important;
            transition: 0.3s ease !important;
            box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2) !important;
          }
          .tooltip-theme-toggle input:checked + .tooltip-theme-toggle-slider {
            background-color: rgba(99, 102, 241, 0.8) !important;
          }
          .tooltip-theme-toggle input:checked + .tooltip-theme-toggle-slider:before {
            transform: translateX(22px) !important;
          }
          .tooltip-inline-warning {
            margin-top: 4px !important;
            background: rgba(245, 158, 11, 0.15) !important;
            border-radius: 6px !important;
            padding: 6px 8px !important;
            font-size: 11px !important;
            color: #fde68a !important;
            border: 1px solid rgba(245, 158, 11, 0.5) !important;
          }
          .tooltip-inline-actions {
            display: flex !important;
            justify-content: flex-end !important;
            gap: 6px !important;
            margin-top: 8px !important;
          }
          .tooltip-inline-actions button {
            border-radius: 6px !important;
            border: none !important;
            font-size: 12px !important;
            padding: 6px 10px !important;
            cursor: pointer !important;
            font-weight: 500 !important;
          }
          .tooltip-inline-cancel {
            background: rgba(31, 41, 55, 0.95) !important;
            color: #e5e7eb !important;
          }
          .tooltip-inline-save {
            background: #10b981 !important;
            color: #ecfdf5 !important;
          }
          .tooltip-inline-save:hover {
            background: #059669 !important;
          }
        `;
        document.head.appendChild(style);
      }
  
      // Position near the element (prefer right/top, with viewport clamping)
      positionInlineEditor(element);
  
      const closeBtn = inlineEditor.querySelector('.tooltip-inline-close');
      const cancelBtn = inlineEditor.querySelector('.tooltip-inline-cancel');
      const saveBtn = inlineEditor.querySelector('.tooltip-inline-save');
      const selectorEl = inlineEditor.querySelector('#tooltipInlineSelector');
      const reliabilityEl = inlineEditor.querySelector('#tooltipInlineReliability');
      const contentEl = inlineEditor.querySelector('#tooltipInlineContent');
      const placementEl = inlineEditor.querySelector('#tooltipInlinePlacement');
      const themeToggle = inlineEditor.querySelector('#tooltipThemeToggle');
      const formatBtns = inlineEditor.querySelectorAll('.tooltip-format-btn');
  
      if (selectorEl) selectorEl.textContent = selectedStrategy.selector;
      if (reliabilityEl) reliabilityEl.textContent = selectedStrategy.reliability || '';
  
      // Format button handlers
      formatBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const format = btn.getAttribute('data-format');
          if (!contentEl) return;
          
          const textarea = contentEl;
          const start = textarea.selectionStart;
          const end = textarea.selectionEnd;
          const selectedText = textarea.value.substring(start, end);
          const beforeText = textarea.value.substring(0, start);
          const afterText = textarea.value.substring(end);
          
          let formattedText = '';
          let newCursorPos = start;
          
          if (format === 'bold') {
            if (selectedText) {
              formattedText = `**${selectedText}**`;
              newCursorPos = start + formattedText.length;
            } else {
              formattedText = '****';
              newCursorPos = start + 2;
            }
          } else if (format === 'italic') {
            if (selectedText) {
              formattedText = `*${selectedText}*`;
              newCursorPos = start + formattedText.length;
            } else {
              formattedText = '**';
              newCursorPos = start + 1;
            }
          } else if (format === 'heading') {
            if (selectedText) {
              formattedText = `# ${selectedText}`;
              newCursorPos = start + formattedText.length;
            } else {
              formattedText = '# ';
              newCursorPos = start + formattedText.length;
            }
          }
          
          textarea.value = beforeText + formattedText + afterText;
          textarea.setSelectionRange(newCursorPos, newCursorPos);
          textarea.focus();
          
          // Trigger input event to update preview
          textarea.dispatchEvent(new Event('input', { bubbles: true }));
        });
      });
  
      const handleLivePreviewUpdate = () => {
        const text = (contentEl && contentEl.value) || '';
        const placementValue = (placementEl && placementEl.value) || 'top';
        const themeValue = (themeToggle && themeToggle.checked) ? 'light' : 'dark';
        updateLivePreview(element, text, placementValue, themeValue);
      };

      // Theme toggle handler
      if (themeToggle) {
        themeToggle.addEventListener('change', function() {
          const newTheme = this.checked ? 'light' : 'dark';
          if (inlineEditor) {
            inlineEditor.setAttribute('data-theme', newTheme);
          }
          handleLivePreviewUpdate();
        });
      }

      // Initial preview (empty state)
      handleLivePreviewUpdate();
  
      const doClose = () => {
        // Stop selection mode if still active
        if (isSelecting) {
          stopElementSelection();
        }
        // Remove highlight from element when closing editor
        removeHighlight(element);
        removeLivePreviewTooltip();
        closeInlineEditor();
        // Ensure panel is visible and restore to initial state with buttons
        if (bottomPanel) {
          bottomPanel.style.display = 'flex';
          bottomPanel.style.visibility = 'visible';
        }
        updatePanelToInitial();
      };
  
      if (closeBtn) closeBtn.addEventListener('click', doClose);
      if (cancelBtn) cancelBtn.addEventListener('click', doClose);
      if (contentEl) contentEl.addEventListener('input', handleLivePreviewUpdate);
      if (placementEl) placementEl.addEventListener('change', handleLivePreviewUpdate);
  
      if (saveBtn) {
        saveBtn.addEventListener('click', () => {
          const content = (contentEl && contentEl.value || '').trim();
          const placement = (placementEl && placementEl.value && ['top','right','bottom','left'].indexOf(placementEl.value) >= 0)
            ? placementEl.value
            : 'top';
          const theme = (themeToggle && themeToggle.checked) ? 'light' : 'dark';
  
          if (!content) {
            alert('Please enter tooltip content');
            if (contentEl) contentEl.focus();
            return;
          }
  
          chrome.storage.local.get(['project'], function (r) {
            const project = r && r.project;
            if (!project || !project.id) {
              alert('Not logged in. Please log in via the extension popup.');
              return;
            }
            const pathname = window.location.pathname || '/';
            fetchProjectConfig(project.id).then(function (cfg) {
              let pages = normalizeConfig(cfg != null ? cfg : []);
              let mp = findMatchingPage(pages, pathname);
              if (!mp) {
                const newPage = { id: generateId(), path: pathname, tooltips: [], banners: [] };
                pages = pages.concat([newPage]);
                mp = newPage;
              }
              const newT = {
                id: generateId(),
                selector: selectedStrategy.selector,
                content: content,
                placement: placement,
                theme: theme
              };
              mp.tooltips = (mp.tooltips || []).concat([newT]);
              patchProjectConfig(project.id, pages).then(function () {
                saveBtn.textContent = '✅ Saved!';
                setTimeout(() => {
                  doClose();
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
  
      // Close on Escape while editor is open
      const escHandler = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          document.removeEventListener('keydown', escHandler, true);
          doClose();
        }
      };
      document.addEventListener('keydown', escHandler, true);
  
      // Focus content textarea
      setTimeout(() => {
        if (contentEl) contentEl.focus();
      }, 50);
    }
  
    function positionInlineEditor(element) {
      if (!inlineEditor) return;
      const rect = element.getBoundingClientRect();
      const editorRect = inlineEditor.getBoundingClientRect();
      const padding = 8;
  
      let top = rect.top + window.scrollY;
      let left = rect.right + window.scrollX + padding;
  
      // If goes out of viewport on the right, place above the element
      const viewportWidth = document.documentElement.clientWidth;
      if (left + editorRect.width > window.scrollX + viewportWidth - padding) {
        left = rect.left + window.scrollX;
        top = rect.top + window.scrollY - editorRect.height - padding;
      }
  
      // If still out of top, clamp to below element
      if (top < window.scrollY + padding) {
        top = rect.bottom + window.scrollY + padding;
      }
  
      inlineEditor.style.left = `${left}px`;
      inlineEditor.style.top = `${top}px`;
    }
  
    function closeInlineEditor() {
      if (inlineEditor && inlineEditor.parentNode) {
        inlineEditor.parentNode.removeChild(inlineEditor);
      }
      inlineEditor = null;
    }

    function updatePanelToInitial() {
      if (!bottomPanel) return;
      closeEditSidebar();
      refreshPanelInitial();
    }

    function openEditSidebar(tooltip, tooltipId, sourceItem) {
      // Close any existing floating editor first
      closeEditSidebar();

      var esc = function (s) { return ('' + (s == null ? '' : s)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
      var escContent = function (s) { return ('' + (s == null ? '' : s)).replace(/</g, '&lt;').replace(/>/g, '&gt;'); };

      var panel = document.createElement('div');
      panel.className = 'tooltip-edit-floating-panel';
      panel.innerHTML =
        '<div class="tooltip-edit-floating-header">' +
          '<span>Edit tooltip</span>' +
          '<button type="button" class="tooltip-edit-floating-close" id="tooltipEditFloatingClose">×</button>' +
        '</div>' +
        '<form class="tooltip-edit-form" id="tooltipEditForm">' +
          '<div class="tooltip-edit-form-group">' +
            '<label>Selector</label>' +
            '<input type="text" class="tooltip-edit-selector" value="' + esc(tooltip.selector || '') + '" placeholder="CSS selector or text">' +
          '</div>' +
          '<div class="tooltip-edit-form-group">' +
            '<label>Content</label>' +
            '<div class="tooltip-format-toolbar">' +
              '<button type="button" class="tooltip-format-btn" data-format="bold" title="Bold"><strong>Bold</strong></button>' +
              '<button type="button" class="tooltip-format-btn" data-format="italic" title="Italic"><em>Italic</em></button>' +
              '<button type="button" class="tooltip-format-btn" data-format="heading" title="Heading">H1</button>' +
            '</div>' +
            '<textarea class="tooltip-edit-content" placeholder="Tooltip content">' + escContent(tooltip.content || '') + '</textarea>' +
          '</div>' +
          '<div class="tooltip-edit-form-group">' +
            '<label>Theme</label>' +
            '<div class="tooltip-theme-selector">' +
              '<span class="tooltip-theme-label">Dark</span>' +
              '<label class="tooltip-theme-toggle">' +
                '<input type="checkbox" class="tooltip-edit-theme" ' + ((tooltip.theme || 'dark') === 'light' ? 'checked' : '') + '>' +
                '<span class="tooltip-theme-toggle-slider"></span>' +
              '</label>' +
              '<span class="tooltip-theme-label">Light</span>' +
            '</div>' +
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

      document.body.appendChild(panel);

      // Position panel to the right of the tooltip list/item
      // Приоритет: конкретная строка → открытый список → заголовок → вся панель
      var anchor =
        sourceItem ||
        document.querySelector('#tooltipExistingList.tooltip-list-expanded') ||
        (bottomPanel && bottomPanel.querySelector('#tooltipExistingTitle')) ||
        bottomPanel;
      if (anchor) {
        var rect = anchor.getBoundingClientRect();
        var panelRect = panel.getBoundingClientRect();
        var gap = 16;
        // Всё, что связано с тултипами, сидит внутри фиксированной нижней панели,
        // поэтому используем координаты вьюпорта БЕЗ scrollY/scrollX.
        var baseLeft = rect.right + gap;
        var baseTop = rect.top - (panelRect.height - rect.height) / 2;

        var viewportWidth = document.documentElement.clientWidth;
        var viewportHeight = window.innerHeight || document.documentElement.clientHeight;

        // Если не влезает справа — показываем слева от списка
        if (baseLeft + panelRect.width > viewportWidth - gap) {
          baseLeft = rect.left - panelRect.width - gap;
        }
        // Кламп по вертикали внутри вьюпорта
        var minTop = gap;
        var maxTop = viewportHeight - gap - panelRect.height;
        if (baseTop < minTop) baseTop = minTop;
        if (baseTop > maxTop) baseTop = maxTop;

        panel.style.left = baseLeft + 'px';
        panel.style.top = baseTop + 'px';
      }

      // Small delay to trigger CSS transition
      requestAnimationFrame(function () {
        panel.classList.add('active');
      });

      // Close button
      var closeBtn = panel.querySelector('#tooltipEditFloatingClose');
      if (closeBtn) {
        closeBtn.addEventListener('click', function () {
          closeEditSidebar();
        });
      }

      // Cancel button
      var cancelBtn = panel.querySelector('#tooltipEditCancel');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', function () {
          closeEditSidebar();
        });
      }

      // Format button handlers for edit sidebar
      var editFormatBtns = panel.querySelectorAll('.tooltip-format-btn');
      var editContentEl = panel.querySelector('.tooltip-edit-content');
      editFormatBtns.forEach(function(btn) {
        btn.addEventListener('click', function(e) {
          e.preventDefault();
          var format = btn.getAttribute('data-format');
          if (!editContentEl) return;
          
          var textarea = editContentEl;
          var start = textarea.selectionStart;
          var end = textarea.selectionEnd;
          var selectedText = textarea.value.substring(start, end);
          var beforeText = textarea.value.substring(0, start);
          var afterText = textarea.value.substring(end);
          
          var formattedText = '';
          var newCursorPos = start;
          
          if (format === 'bold') {
            if (selectedText) {
              formattedText = '**' + selectedText + '**';
              newCursorPos = start + formattedText.length;
            } else {
              formattedText = '****';
              newCursorPos = start + 2;
            }
          } else if (format === 'italic') {
            if (selectedText) {
              formattedText = '*' + selectedText + '*';
              newCursorPos = start + formattedText.length;
            } else {
              formattedText = '**';
              newCursorPos = start + 1;
            }
          } else if (format === 'heading') {
            if (selectedText) {
              formattedText = '# ' + selectedText;
              newCursorPos = start + formattedText.length;
            } else {
              formattedText = '# ';
              newCursorPos = start + formattedText.length;
            }
          }
          
          textarea.value = beforeText + formattedText + afterText;
          textarea.setSelectionRange(newCursorPos, newCursorPos);
          textarea.focus();
        });
      });

      // Save button
      var saveBtn = panel.querySelector('#tooltipEditSave');
      if (saveBtn) {
        saveBtn.addEventListener('click', function () {
          var sel = (panel.querySelector('.tooltip-edit-selector') || {}).value || '';
          var cnt = (panel.querySelector('.tooltip-edit-content') || {}).value || '';
          var pl = (panel.querySelector('.tooltip-edit-placement') || {}).value || 'top';
          var themeToggle = panel.querySelector('.tooltip-edit-theme');
          var theme = (themeToggle && themeToggle.checked) ? 'light' : 'dark';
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
              mp.tooltips[idx] = { id: mp.tooltips[idx].id, selector: sel, content: cnt, placement: pl, theme: theme };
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
        var contentField = panel.querySelector('.tooltip-edit-content');
        if (contentField) contentField.focus();
      }, 100);
    }

    function closeEditSidebar() {
      var floating = document.querySelector('.tooltip-edit-floating-panel');
      if (floating && floating.parentNode) {
        floating.parentNode.removeChild(floating);
      }
      // Remove selection highlight
      if (bottomPanel) {
        var body = bottomPanel.querySelector('#tooltipPanelBody');
        if (body) {
          body.querySelectorAll('.tooltip-existing-item').forEach(function (el) {
            el.classList.remove('tooltip-item-selected');
          });
        }
      }
    }

    // ----------------------------
    // Banner creation (no selector / placement)
    // ----------------------------
    function ensureBannerPreviewElement() {
      var el = document.querySelector('.tooltip-banner-preview');
      if (el) return el;
      el = document.createElement('div');
      el.className = 'tooltip-banner-preview';
      el.innerHTML =
        '<div class="tooltip-banner-inner">' +
          '<div class="tooltip-banner-text">' +
            '<div class="tooltip-banner-title" id="tooltipBannerPreviewTitle">Announcement</div>' +
            '<div class="tooltip-banner-message" id="tooltipBannerPreviewMessage">This is a preview of your banner message.</div>' +
          '</div>' +
          '<div class="tooltip-banner-cta">Got it</div>' +
        '</div>';
      document.body.appendChild(el);
      requestAnimationFrame(function () {
        el.classList.add('active');
      });
      return el;
    }

    function removeBannerPreview() {
      var el = document.querySelector('.tooltip-banner-preview');
      if (!el) return;
      el.classList.remove('active');
      setTimeout(function () {
        if (el && el.parentNode) el.parentNode.removeChild(el);
      }, 220);
    }

    function updateBannerPreview(title, message, theme) {
      var el = ensureBannerPreviewElement();
      theme = theme === 'light' ? 'light' : 'dark';
      el.setAttribute('data-theme', theme);
      var t = el.querySelector('#tooltipBannerPreviewTitle');
      var m = el.querySelector('#tooltipBannerPreviewMessage');
      if (t) t.textContent = (title && title.trim()) ? title.trim() : 'Announcement';
      if (m) m.textContent = (message && message.trim()) ? message.trim() : 'This is a preview of your banner message.';
    }

    function openBannerCreatePanel(anchorEl) {
      // Reuse same floating panel styling; close any existing tooltip editor first
      closeEditSidebar();
      removeBannerPreview();

      var panel = document.createElement('div');
      panel.className = 'tooltip-edit-floating-panel';
      panel.innerHTML =
        '<div class="tooltip-edit-floating-header">' +
          '<span>Add banner</span>' +
          '<button type="button" class="tooltip-edit-floating-close" id="tooltipBannerClose">×</button>' +
        '</div>' +
        '<form class="tooltip-edit-form" id="tooltipBannerForm">' +
          '<div class="tooltip-edit-form-group">' +
            '<label>Title</label>' +
            '<input type="text" class="tooltip-banner-title-input" placeholder="e.g. New feature">' +
          '</div>' +
          '<div class="tooltip-edit-form-group">' +
            '<label>Message</label>' +
            '<textarea class="tooltip-banner-message-input" placeholder="Short message for the banner"></textarea>' +
          '</div>' +
          '<div class="tooltip-edit-form-group">' +
            '<label>Theme</label>' +
            '<div class="tooltip-theme-selector">' +
              '<span class="tooltip-theme-label">Dark</span>' +
              '<label class="tooltip-theme-toggle">' +
                '<input type="checkbox" class="tooltip-banner-theme" id="tooltipBannerThemeToggle">' +
                '<span class="tooltip-theme-toggle-slider"></span>' +
              '</label>' +
              '<span class="tooltip-theme-label">Light</span>' +
            '</div>' +
          '</div>' +
          '<div class="tooltip-edit-form-actions">' +
            '<button type="button" class="tooltip-edit-btn-cancel" id="tooltipBannerCancel">Cancel</button>' +
            '<button type="button" class="tooltip-edit-btn-save" id="tooltipBannerSave">💾 Save</button>' +
          '</div>' +
        '</form>';

      document.body.appendChild(panel);

      // Position near anchor (button/dropdown), similar to edit sidebar placement but simpler
      var anchor = anchorEl || (bottomPanel && bottomPanel.querySelector('#tooltipPanelBody')) || bottomPanel;
      if (anchor) {
        var rect = anchor.getBoundingClientRect();
        var panelRect = panel.getBoundingClientRect();
        var gap = 16;
        var baseLeft = rect.left;
        var baseTop = rect.top - panelRect.height - gap;

        var viewportWidth = document.documentElement.clientWidth;
        var viewportHeight = window.innerHeight || document.documentElement.clientHeight;
        if (baseLeft + panelRect.width > viewportWidth - gap) {
          baseLeft = viewportWidth - gap - panelRect.width;
        }
        if (baseLeft < gap) baseLeft = gap;
        if (baseTop < gap) baseTop = rect.bottom + gap;
        var maxTop = viewportHeight - gap - panelRect.height;
        if (baseTop > maxTop) baseTop = maxTop;

        panel.style.left = baseLeft + 'px';
        panel.style.top = baseTop + 'px';
      }

      requestAnimationFrame(function () {
        panel.classList.add('active');
      });

      // Wire up preview updates
      var titleInput = panel.querySelector('.tooltip-banner-title-input');
      var msgInput = panel.querySelector('.tooltip-banner-message-input');
      var themeToggle = panel.querySelector('#tooltipBannerThemeToggle');
      var sync = function () {
        var theme = (themeToggle && themeToggle.checked) ? 'light' : 'dark';
        updateBannerPreview(titleInput ? titleInput.value : '', msgInput ? msgInput.value : '', theme);
      };
      if (titleInput) titleInput.addEventListener('input', sync);
      if (msgInput) msgInput.addEventListener('input', sync);
      if (themeToggle) themeToggle.addEventListener('change', sync);
      sync();

      // Close / cancel handlers
      var closeBtn = panel.querySelector('#tooltipBannerClose');
      var cancelBtn = panel.querySelector('#tooltipBannerCancel');
      var cleanup = function () {
        removeBannerPreview();
        closeEditSidebar();
      };
      if (closeBtn) closeBtn.addEventListener('click', cleanup);
      if (cancelBtn) cancelBtn.addEventListener('click', cleanup);

      // Save handler (persist to project config)
      var saveBtn = panel.querySelector('#tooltipBannerSave');
      if (saveBtn) {
        saveBtn.addEventListener('click', function () {
          var title = (titleInput && titleInput.value || '').trim();
          var message = (msgInput && msgInput.value || '').trim();
          var theme = (themeToggle && themeToggle.checked) ? 'light' : 'dark';

          if (!title) {
            alert('Please enter banner title');
            if (titleInput) titleInput.focus();
            return;
          }
          if (!message) {
            alert('Please enter banner message');
            if (msgInput) msgInput.focus();
            return;
          }

          chrome.storage.local.get(['project'], function (r) {
            var project = r && r.project;
            if (!project || !project.id) {
              alert('Not logged in. Please log in via the extension popup.');
              return;
            }
            var pathname = window.location.pathname || '/';
            fetchProjectConfig(project.id).then(function (cfg) {
              var pages = normalizeConfig(cfg != null ? cfg : []);
              var mp = findMatchingPage(pages, pathname);
              if (!mp) {
                var newPage = { id: generateId(), path: pathname, tooltips: [], banners: [] };
                pages = pages.concat([newPage]);
                mp = newPage;
              }

              var newB = {
                id: generateId(),
                title: title,
                message: message,
                theme: theme,
                ctaText: 'Got it'
              };
              mp.banners = (mp.banners || []).concat([newB]);

              patchProjectConfig(project.id, pages).then(function () {
                saveBtn.textContent = '✅ Saved!';
                setTimeout(function () {
                  cleanup();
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

      // Focus title field
      setTimeout(function () {
        if (titleInput) titleInput.focus();
      }, 80);
    }

    function openBannerEditPanel(banner, bannerId, anchorEl) {
      // Reuse banner create panel UI but prefill and save as update
      closeEditSidebar();
      removeBannerPreview();

      banner = banner || {};
      var panel = document.createElement('div');
      panel.className = 'tooltip-edit-floating-panel';
      panel.innerHTML =
        '<div class="tooltip-edit-floating-header">' +
          '<span>Edit banner</span>' +
          '<button type="button" class="tooltip-edit-floating-close" id="tooltipBannerEditClose">×</button>' +
        '</div>' +
        '<form class="tooltip-edit-form" id="tooltipBannerEditForm">' +
          '<div class="tooltip-edit-form-group">' +
            '<label>Title</label>' +
            '<input type="text" class="tooltip-banner-title-input" placeholder="e.g. New feature">' +
          '</div>' +
          '<div class="tooltip-edit-form-group">' +
            '<label>Message</label>' +
            '<textarea class="tooltip-banner-message-input" placeholder="Short message for the banner"></textarea>' +
          '</div>' +
          '<div class="tooltip-edit-form-group">' +
            '<label>Theme</label>' +
            '<div class="tooltip-theme-selector">' +
              '<span class="tooltip-theme-label">Dark</span>' +
              '<label class="tooltip-theme-toggle">' +
                '<input type="checkbox" class="tooltip-banner-theme" id="tooltipBannerEditThemeToggle">' +
                '<span class="tooltip-theme-toggle-slider"></span>' +
              '</label>' +
              '<span class="tooltip-theme-label">Light</span>' +
            '</div>' +
          '</div>' +
          '<div class="tooltip-edit-form-actions">' +
            '<button type="button" class="tooltip-edit-btn-cancel" id="tooltipBannerEditCancel">Cancel</button>' +
            '<button type="button" class="tooltip-edit-btn-save" id="tooltipBannerEditSave">💾 Save</button>' +
          '</div>' +
        '</form>';

      document.body.appendChild(panel);

      // Position near anchor
      var anchor = anchorEl || (bottomPanel && bottomPanel.querySelector('#tooltipPanelBody')) || bottomPanel;
      if (anchor) {
        var rect = anchor.getBoundingClientRect();
        var panelRect = panel.getBoundingClientRect();
        var gap = 16;
        var baseLeft = rect.left;
        var baseTop = rect.top - panelRect.height - gap;
        var viewportWidth = document.documentElement.clientWidth;
        var viewportHeight = window.innerHeight || document.documentElement.clientHeight;
        if (baseLeft + panelRect.width > viewportWidth - gap) baseLeft = viewportWidth - gap - panelRect.width;
        if (baseLeft < gap) baseLeft = gap;
        if (baseTop < gap) baseTop = rect.bottom + gap;
        var maxTop = viewportHeight - gap - panelRect.height;
        if (baseTop > maxTop) baseTop = maxTop;
        panel.style.left = baseLeft + 'px';
        panel.style.top = baseTop + 'px';
      }

      requestAnimationFrame(function () { panel.classList.add('active'); });

      var titleInput = panel.querySelector('.tooltip-banner-title-input');
      var msgInput = panel.querySelector('.tooltip-banner-message-input');
      var themeToggle = panel.querySelector('#tooltipBannerEditThemeToggle');

      if (titleInput) titleInput.value = banner.title || '';
      if (msgInput) msgInput.value = banner.message || '';
      if (themeToggle) themeToggle.checked = (banner.theme || 'dark') === 'light';

      var sync = function () {
        var theme = (themeToggle && themeToggle.checked) ? 'light' : 'dark';
        updateBannerPreview(titleInput ? titleInput.value : '', msgInput ? msgInput.value : '', theme);
      };
      if (titleInput) titleInput.addEventListener('input', sync);
      if (msgInput) msgInput.addEventListener('input', sync);
      if (themeToggle) themeToggle.addEventListener('change', sync);
      sync();

      var cleanup = function () {
        removeBannerPreview();
        closeEditSidebar();
      };
      var closeBtn = panel.querySelector('#tooltipBannerEditClose');
      var cancelBtn = panel.querySelector('#tooltipBannerEditCancel');
      if (closeBtn) closeBtn.addEventListener('click', cleanup);
      if (cancelBtn) cancelBtn.addEventListener('click', cleanup);

      var saveBtn = panel.querySelector('#tooltipBannerEditSave');
      if (saveBtn) {
        saveBtn.addEventListener('click', function () {
          var title = (titleInput && titleInput.value || '').trim();
          var message = (msgInput && msgInput.value || '').trim();
          var theme = (themeToggle && themeToggle.checked) ? 'light' : 'dark';

          if (!title) { alert('Please enter banner title'); if (titleInput) titleInput.focus(); return; }
          if (!message) { alert('Please enter banner message'); if (msgInput) msgInput.focus(); return; }

          chrome.storage.local.get(['project'], function (r) {
            var project = r && r.project;
            if (!project || !project.id) { alert('Not logged in. Please log in via the extension popup.'); return; }
            var pathname = window.location.pathname || '/';
            fetchProjectConfig(project.id).then(function (cfg) {
              var pages = normalizeConfig(cfg != null ? cfg : []);
              var mp = findMatchingPage(pages, pathname);
              if (!mp) return;
              if (!Array.isArray(mp.banners)) mp.banners = [];
              var idx = mp.banners.findIndex(function (x) { return String(x.id || '') === String(bannerId || ''); });
              if (idx < 0) return;
              mp.banners = mp.banners.slice();
              mp.banners[idx] = Object.assign({}, mp.banners[idx], { title: title, message: message, theme: theme });
              patchProjectConfig(project.id, pages).then(function () {
                saveBtn.textContent = '✅ Saved!';
                setTimeout(function () {
                  cleanup();
                  refreshPanelInitial();
                }, 800);
              }).catch(function () { alert('Failed to save. Try again.'); });
            }).catch(function () { alert('Failed to load config. Try again.'); });
          });
        });
      }

      setTimeout(function () { if (titleInput) titleInput.focus(); }, 80);
    }
  }