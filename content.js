// Check if script is already loaded
if (window.tooltipExtensionLoaded) {
    console.log('Content script already loaded');
  } else {
    window.tooltipExtensionLoaded = true;
    
    let isSelecting = false;
    let currentHoveredElement = null;
  
    let bottomPanel = null;
    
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
    function generateSmartSelector(element) {
      const strategies = [];
      
      // STRATEGY 1: data-* attributes (HIGH reliability)
      for (const attr of element.attributes) {
        if (attr.name.startsWith('data-') && attr.value) {
          const selector = `[${attr.name}="${attr.value}"]`;
          if (isUnique(selector)) {
            strategies.push({
              selector,
              reliability: '🟢 High (data-attribute)',
              score: 100
            });
          }
        }
      }
      
      // STRATEGY 2: Unique ID (without dynamic patterns)
      if (element.id && !isDynamicId(element.id)) {
        const selector = `#${element.id}`;
        if (isUnique(selector)) {
          strategies.push({
            selector,
            reliability: '🟢 High (ID)',
            score: 95
          });
        }
      }
      
      // STRATEGY 3: Stable classes (without hashes/numbers)
      if (element.className && typeof element.className === 'string') {
        const stableClasses = element.className.trim().split(/\s+/)
          .filter(c => c && !isDynamicClass(c));
        
        if (stableClasses.length > 0) {
          const selector = element.tagName.toLowerCase() + '.' + stableClasses.join('.');
          if (isUnique(selector)) {
            strategies.push({
              selector,
              reliability: '🟡 Medium (stable classes)',
              score: 80
            });
          }
        }
      }
      
      // STRATEGY 4: aria-label, title, name
      const stableAttrs = ['aria-label', 'title', 'name', 'placeholder', 'alt'];
      for (const attr of stableAttrs) {
        const value = element.getAttribute(attr);
        if (value) {
          const selector = `[${attr}="${value}"]`;
          if (isUnique(selector)) {
            strategies.push({
              selector,
              reliability: '🟢 High (ARIA/attribute)',
              score: 90
            });
          }
        }
      }
      
      // STRATEGY 5: Short unique text
      const text = element.textContent.trim();
      if (text.length > 0 && text.length < 30 && !text.includes('\n')) {
        const allElements = Array.from(document.querySelectorAll('*'));
        const matchingElements = allElements.filter(el => 
          el.textContent.trim() === text && el.offsetParent !== null
        );
        if (matchingElements.length === 1) {
          strategies.push({
            selector: text,
            reliability: '🟡 Medium (unique text)',
            score: 75
          });
        }
      }
      
      // STRATEGY 6: Parent with data-* + nth-child
      const parent = element.parentElement;
      if (parent) {
        for (const attr of parent.attributes) {
          if (attr.name.startsWith('data-') && attr.value) {
            const siblings = Array.from(parent.children);
            const index = siblings.indexOf(element) + 1;
            const selector = `[${attr.name}="${attr.value}"] > ${element.tagName.toLowerCase()}:nth-child(${index})`;
            if (isUnique(selector)) {
              strategies.push({
                selector,
                reliability: '🟡 Medium (parent + position)',
                score: 70
              });
            }
          }
        }
      }
      
      // FALLBACK: Use any classes
      if (strategies.length === 0 && element.className && typeof element.className === 'string') {
        const classes = element.className.trim().split(/\s+/).filter(c => c);
        if (classes.length > 0) {
          const selector = element.tagName.toLowerCase() + '.' + classes.join('.');
          strategies.push({
            selector,
            reliability: '🔴 Low (dynamic classes)',
            score: 40
          });
        }
      }
      
      // FALLBACK 2: nth-child from body
      if (strategies.length === 0) {
        const selector = getFullPath(element);
        strategies.push({
          selector,
          reliability: '🔴 Low (DOM position)',
          score: 30
        });
      }
      
      // Choose best strategy
      strategies.sort((a, b) => b.score - a.score);
      
      return strategies[0] || {
        selector: element.tagName.toLowerCase(),
        reliability: '🔴 Low',
        score: 10
      };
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
      // Check patterns of dynamic classes
      return /^[a-z]+-[a-f0-9]{6,}$/i.test(className) || // css-abc123
             /^[A-Z][a-z]+-[a-z]+-\d+$/.test(className) || // MuiButton-root-123
             /^_[a-f0-9]+$/.test(className); // _abc123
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

    // Bottom panel functions
    function showBottomPanel() {
      if (bottomPanel) {
        bottomPanel.style.cssText = 'display: flex; position: fixed; bottom: 0; left: 0; right: 0; width: 100vw; min-width: 100%;';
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
          <div class="tooltip-panel-body" id="tooltipPanelBody">
            <div class="tooltip-panel-initial">
              <button class="tooltip-btn-primary" id="tooltipPanelAddBtn">
                ➕ Add Tooltip
              </button>
              <p class="tooltip-panel-hint">Click the button to start selecting elements</p>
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
          background: rgba(30, 41, 59, 0.97) !important;
          backdrop-filter: blur(10px) !important;
          -webkit-backdrop-filter: blur(10px) !important;
          border-top: 1px solid rgba(148, 163, 184, 0.3) !important;
          box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.25) !important;
          width: 100% !important;
          max-width: 100% !important;
          min-width: 100% !important;
          box-sizing: border-box !important;
        }
        #tooltip-bottom-panel .tooltip-panel-header {
          display: flex !important;
          justify-content: space-between !important;
          align-items: center !important;
          padding: 14px 20px !important;
          border-bottom: 1px solid rgba(148, 163, 184, 0.25) !important;
        }
        #tooltip-bottom-panel .tooltip-panel-header h3 {
          margin: 0 !important;
          font-size: 17px !important;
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
        #tooltip-bottom-panel .tooltip-panel-body {
          padding: 20px !important;
        }
        #tooltip-bottom-panel .tooltip-panel-initial {
          text-align: center !important;
        }
        #tooltip-bottom-panel .tooltip-btn-primary {
          background: #4f46e5 !important;
          color: #ffffff !important;
          border: none !important;
          padding: 12px 24px !important;
          border-radius: 8px !important;
          font-weight: 600 !important;
          font-size: 14px !important;
          cursor: pointer !important;
          transition: all 0.2s !important;
          margin-bottom: 12px !important;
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
        #tooltip-bottom-panel .tooltip-form-group textarea {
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

      const addBtn = bottomPanel.querySelector('#tooltipPanelAddBtn');
      addBtn.addEventListener('click', () => {
        startElementSelection();
        updatePanelToSelecting();
      });
    }

    function hideBottomPanel() {
      if (bottomPanel && bottomPanel.parentNode) {
        bottomPanel.style.display = 'none';
        bottomPanel.style.visibility = 'hidden';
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
      if (!bottomPanel) {
        showBottomPanel();
      }
      
      const body = bottomPanel.querySelector('#tooltipPanelBody');
      body.innerHTML = `
        <div class="tooltip-panel-form">
          <div class="tooltip-form-group">
            <label>Selected Element:</label>
            <div class="tooltip-selector-display">${data.selector}</div>
            <div class="tooltip-reliability">${data.reliability}</div>
          </div>
          <div class="tooltip-form-group">
            <label for="tooltipPanelName">Name:</label>
            <input type="text" id="tooltipPanelName" placeholder="Enter element name">
          </div>
          <div class="tooltip-form-group">
            <label for="tooltipPanelDescription">Description:</label>
            <textarea id="tooltipPanelDescription" placeholder="Enter tooltip description"></textarea>
          </div>
          <div class="tooltip-form-buttons">
            <button class="tooltip-btn-secondary" id="tooltipPanelCancel">Cancel</button>
            <button class="tooltip-btn-success" id="tooltipPanelSave">💾 Save</button>
          </div>
        </div>
      `;

      // Add event listeners
      const cancelBtn = body.querySelector('#tooltipPanelCancel');
      cancelBtn.addEventListener('click', () => {
        stopElementSelection();
        updatePanelToInitial();
      });

      const saveBtn = body.querySelector('#tooltipPanelSave');
      saveBtn.addEventListener('click', () => {
        const name = body.querySelector('#tooltipPanelName').value.trim();
        const description = body.querySelector('#tooltipPanelDescription').value.trim();

        if (!name) {
          alert('Please enter element name');
          return;
        }

        if (!description) {
          alert('Please enter tooltip description');
          return;
        }

        // Send save message
        chrome.runtime.sendMessage({
          action: 'saveTooltip',
          selector: data.selector,
          name: name,
          description: description,
          reliability: data.reliability,
          elementInfo: data.elementInfo
        }).catch(err => {
          console.error('Error saving tooltip:', err);
        });

        saveBtn.textContent = '✅ Saved!';
        setTimeout(() => {
          updatePanelToInitial();
        }, 1000);
      });

      // Focus on name field
      setTimeout(() => {
        body.querySelector('#tooltipPanelName').focus();
      }, 100);
    }

    function updatePanelToInitial() {
      if (!bottomPanel) return;
      
      const body = bottomPanel.querySelector('#tooltipPanelBody');
      body.innerHTML = `
        <div class="tooltip-panel-initial">
          <button class="tooltip-btn-primary" id="tooltipPanelAddBtn">
            ➕ Add Tooltip
          </button>
          <p class="tooltip-panel-hint">Click the button to start selecting elements</p>
        </div>
      `;

      const addBtn = body.querySelector('#tooltipPanelAddBtn');
      addBtn.addEventListener('click', () => {
        startElementSelection();
        updatePanelToSelecting();
      });
    }
  }