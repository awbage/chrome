let isSelectionMode = false;
let selectedElement = null;

// Supabase (same as sdk / my-tooltips-app)
const SUPABASE_URL = 'https://okvtotrptpeyayououex.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9rdnRvdHJwdHBleWF5b3VvdWV4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU3OTcwMzEsImV4cCI6MjA4MTM3MzAzMX0.xCXIlbxOIU2AGsJQF755hbWVOtQNdiDWhhKNwyJs4b4';

// Elements
const loginView = document.getElementById('loginView');
const startView = document.getElementById('startView');
const formView = document.getElementById('formView');
const codeInput = document.getElementById('codeInput');
const loginBtn = document.getElementById('loginBtn');
const loginError = document.getElementById('loginError');
const btn = document.getElementById('addTooltipBtn');
const statusText = document.getElementById('statusText');
const infoText = document.getElementById('infoText');
const btnIcon = document.getElementById('btnIcon');
const btnText = document.getElementById('btnText');

async function fetchProjectByCode(code) {
  const url = `${SUPABASE_URL}/rest/v1/projects?plugin_auth_code=eq.${encodeURIComponent(code)}&select=id,user_id,website_url,config&limit=1`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        'Content-Type': 'application/json',
      },
    });
    if (!res.ok) return { error: 'Network error. Try again.' };
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) return { error: 'Invalid code' };
    return { project: data[0] };
  } catch (e) {
    return { error: 'Network error. Try again.' };
  }
}

// Check for selected element data, project (login), and selection mode on load
chrome.storage.local.get(['selectionMode', 'activeTabId', 'selectedElementData', 'project'], async (result) => {
  console.log('Window loaded, checking state:', result);

  // If already logged in (project in storage), show Start view
  if (result.project && result.project.id) {
    if (loginView) loginView.classList.remove('visible');
    if (startView) startView.classList.add('visible');
  }

  // Check if there's a selected element waiting
  if (result.selectedElementData && result.selectedElementData.timestamp) {
    const timeSinceSelection = Date.now() - result.selectedElementData.timestamp;
    // Only process if it's recent (within last 5 seconds)
    if (timeSinceSelection < 5000) {
      console.log('Found recent selected element data, showing form');
      selectedElement = {
        selector: result.selectedElementData.selector,
        reliability: result.selectedElementData.reliability,
        elementInfo: result.selectedElementData.elementInfo
      };
      showForm();
      // Clear the data
      chrome.storage.local.remove('selectedElementData');
    }
  }
  
  if (result.selectionMode && result.activeTabId) {
    console.log('Selection mode active, initializing...');
    if (loginView) loginView.classList.remove('visible');
    if (startView) startView.classList.add('visible');
    isSelectionMode = true;
    btn.classList.add('active');
    btnIcon.textContent = '🎯';
    btnText.textContent = 'Selecting...';
    statusText.textContent = 'Hover over an element and click to select it';
    infoText.textContent = 'Press ESC to cancel';
    
    try {
      await chrome.scripting.insertCSS({
        target: { tabId: result.activeTabId },
        files: ['content.css']
      });
      await chrome.scripting.executeScript({
        target: { tabId: result.activeTabId },
        files: ['content.js']
      });
      setTimeout(() => {
        chrome.tabs.sendMessage(result.activeTabId, { action: 'startSelection' }).then(() => {}).catch(err => {
          console.error('Error starting selection:', err);
        });
      }, 200);
    } catch (error) {
      console.error('Error injecting script:', error);
    }
  }
});

// Login: fetch project by plugin_auth_code, save and immediately open bottom panel
loginBtn.addEventListener('click', async () => {
  const code = (codeInput && codeInput.value) ? codeInput.value.trim() : '';
  if (!code) {
    if (loginError) { loginError.textContent = 'Enter the code'; loginError.style.display = 'block'; }
    return;
  }
  if (loginError) { loginError.textContent = ''; loginError.style.display = 'none'; }
  loginBtn.disabled = true;
  loginBtn.textContent = 'Logging in...';
  const { project, error } = await fetchProjectByCode(code);
  loginBtn.disabled = false;
  loginBtn.textContent = 'Login and start';
  if (error) {
    if (loginError) { loginError.textContent = error; loginError.style.display = 'block'; }
    return;
  }
  chrome.storage.local.set({ project });
  if (codeInput) codeInput.value = '';
  if (loginView) loginView.classList.remove('visible');
  if (startView) startView.classList.add('visible');

  // After successful login immediately inject content script and show bottom panel
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.id != null) {
      await chrome.scripting.insertCSS({
        target: { tabId: tab.id },
        files: ['content.css']
      });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js']
      });
      await chrome.tabs.sendMessage(tab.id, { action: 'showPanel' });
      window.close();
    }
  } catch (e) {
    console.error('Error starting panel after login:', e);
  }
});

// Also poll for selected element data periodically
setInterval(() => {
  chrome.storage.local.get(['selectedElementData'], (result) => {
    if (result.selectedElementData && result.selectedElementData.timestamp) {
      const timeSinceSelection = Date.now() - result.selectedElementData.timestamp;
      if (timeSinceSelection < 5000 && !selectedElement) {
        console.log('Polling found selected element data, showing form');
        selectedElement = {
          selector: result.selectedElementData.selector,
          reliability: result.selectedElementData.reliability,
          elementInfo: result.selectedElementData.elementInfo
        };
        showForm();
        chrome.storage.local.remove('selectedElementData');
      }
    }
  });
}, 500);

// Form elements
const selectorDisplay = document.getElementById('selectorDisplay');
const reliabilityDisplay = document.getElementById('reliabilityDisplay');
const tooltipTitle = document.getElementById('tooltipTitle');
const tooltipContent = document.getElementById('tooltipContent');
const cancelBtn = document.getElementById('cancelBtn');
const saveBtn = document.getElementById('saveBtn');

btn.addEventListener('click', async () => {
  // Get active tab
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  // Inject CSS and content script if not present
  try {
    await chrome.scripting.insertCSS({
      target: { tabId: tab.id },
      files: ['content.css']
    });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js']
    });
    console.log('Content script injected');
  } catch (error) {
    console.error('Error injecting script:', error);
    statusText.textContent = 'Error: Please refresh the page and try again';
    return;
  }
  
  // Send message to show panel
  try {
    await chrome.tabs.sendMessage(tab.id, { action: 'showPanel' });
    console.log('Show panel message sent');
    // Close popup
    window.close();
  } catch (error) {
    console.error('Error sending message:', error);
    statusText.textContent = 'Error: Please refresh the page and try again';
  }
});

// Listen for messages from content script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('Window received message:', message);
  
  if (message.action === 'elementSelected') {
    console.log('Element selected, showing form with data:', message);
    // Element selected - show form
    selectedElement = {
      selector: message.selector,
      reliability: message.reliability,
      elementInfo: message.elementInfo
    };
    
    console.log('Calling showForm with:', selectedElement);
    showForm();
    
    // Stop selection mode
    chrome.storage.local.get(['activeTabId'], async (result) => {
      if (result.activeTabId) {
        chrome.tabs.sendMessage(result.activeTabId, { action: 'stopSelection' }).catch(() => {});
      }
    });
    chrome.storage.local.set({ selectionMode: false });
    isSelectionMode = false;
    
    sendResponse({ success: true });
    return true;
  } else if (message.action === 'selectionCancelled') {
    console.log('Selection cancelled');
    // Selection cancelled
    resetToInitial();
    chrome.storage.local.set({ selectionMode: false });
    isSelectionMode = false;
    sendResponse({ success: true });
    return true;
  }
  
  return false;
});

function showForm() {
  console.log('showForm called with:', selectedElement);
  isSelectionMode = false;
  
  if (startView) startView.classList.remove('visible');
  if (formView) {
    formView.classList.remove('visible');
    formView.classList.add('visible');
  }
  
  // Populate form
  if (selectedElement && selectorDisplay && reliabilityDisplay) {
    const selector = selectedElement.selector || 'No selector';
    const reliability = selectedElement.reliability || 'Unknown reliability';
    
    selectorDisplay.textContent = selector;
    reliabilityDisplay.textContent = reliability;
    
    console.log('Form populated:', {
      selector: selector,
      reliability: reliability
    });
  } else {
    console.error('Missing data or elements:', {
      selectedElement: !!selectedElement,
      selectorDisplay: !!selectorDisplay,
      reliabilityDisplay: !!reliabilityDisplay
    });
    if (selectorDisplay) selectorDisplay.textContent = 'Error: No element data';
    if (reliabilityDisplay) reliabilityDisplay.textContent = '';
  }
  
  // Clear previous input
  if (tooltipTitle) tooltipTitle.value = '';
  if (tooltipContent) tooltipContent.value = '';
  
  // Focus on title field first
  setTimeout(() => {
    if (tooltipTitle) tooltipTitle.focus();
  }, 100);
}

function resetToInitial() {
  isSelectionMode = false;
  selectedElement = null;
  
  if (startView) startView.classList.add('visible');
  if (formView) formView.classList.remove('visible');
  
  // Reset button state
  btn.classList.remove('active');
  btnIcon.textContent = '➕';
  btnText.textContent = 'Add Tooltip';
  statusText.textContent = 'Click the button below to start adding tooltips to the page';
  infoText.textContent = '';
}

cancelBtn.addEventListener('click', async () => {
  // Stop selection mode if active
  chrome.storage.local.get(['activeTabId'], async (result) => {
    if (result.activeTabId) {
      chrome.tabs.sendMessage(result.activeTabId, { action: 'stopSelection' }).catch(() => {});
    }
  });
  chrome.storage.local.set({ selectionMode: false });
  resetToInitial();
});

saveBtn.addEventListener('click', () => {
  const name = tooltipTitle.value.trim();
  const description = tooltipContent.value.trim();
  
  if (!name) {
    alert('Please enter element name');
    tooltipTitle.focus();
    return;
  }
  
  if (!description) {
    alert('Please enter tooltip description');
    tooltipContent.focus();
    return;
  }
  
  // TODO: Save to backend (Supabase)
  console.log('Saving tooltip:', {
    selector: selectedElement.selector,
    name: name,
    description: description,
    reliability: selectedElement.reliability,
    elementInfo: selectedElement.elementInfo
  });
  
  // Show success message
  saveBtn.textContent = '✅ Saved!';
  setTimeout(() => {
    saveBtn.innerHTML = '💾 Save';
    resetToInitial();
  }, 1500);
});