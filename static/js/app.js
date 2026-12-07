/**
 * Ideal Studio POS - Core Application Logic
 */

// Application State
const state = {
  items: [],
  categories: [],
  cart: [],
  terminals: [],
  activeTerminal: localStorage.getItem('ideal_studio_active_terminal') || 'Counter 1 - Main System',
  currentTab: 'pos',
  currentCategory: 'All',
  searchQuery: '',
  isAdminUnlocked: false,
  systemInfo: null,
  html5QrCode: null,
  isScanning: false,
  barcodeBuffer: '',
  barcodeLastTime: 0,
  activeReportRange: 'today',
  filterLowStockOnly: false,
  systemPcName: '',
  settings: { store_phone: '03445044064' }
};

// Web Audio API Sound Synthesizer (Zero external files needed)
function playSound(type) {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();

    if (type === 'beep') {
      // Crisp, high-pitch scanner beep
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1800, ctx.currentTime);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.08);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    } else if (type === 'success') {
      // Pleasant two-tone checkout chime
      const now = ctx.currentTime;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      
      osc1.frequency.setValueAtTime(523.25, now); // C5
      osc2.frequency.setValueAtTime(659.25, now + 0.1); // E5
      
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.35);
      
      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);
      
      osc1.start(now);
      osc1.stop(now + 0.12);
      osc2.start(now + 0.1);
      osc2.stop(now + 0.35);
    } else if (type === 'error') {
      // Low warning buzz
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(150, ctx.currentTime);
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.2);
    }
  } catch (e) {
    // Audio context might be restricted before user gesture
  }
}

// ================= INITIALIZATION =================
document.addEventListener('DOMContentLoaded', async () => {
  // Sync admin unlock status cleanly with server session
  try {
    if (sessionStorage.getItem('ideal_studio_admin_unlocked') === 'true') {
      const authRes = await fetch('/api/auth/status');
      const authData = await authRes.json();
      state.isAdminUnlocked = Boolean(authData.is_admin);
      if (!state.isAdminUnlocked) {
        sessionStorage.removeItem('ideal_studio_admin_unlocked');
      }
    } else {
      await fetch('/api/auth/lock', { method: 'POST' });
      state.isAdminUnlocked = false;
    }
  } catch (e) {
    state.isAdminUnlocked = false;
  }
  updateAdminLockUI();

  // Load system network info & store settings first so terminal default & phone are ready
  await Promise.all([fetchSystemInfo(), fetchSettings()]);

  // Check license and remote kill-switch status
  fetchLicenseStatus();
  setInterval(fetchLicenseStatus, 30 * 60 * 1000); // Check every 30 minutes

  // Load inventory items
  loadItems();

  // Load connected terminals
  loadTerminals();

  // Setup Global Hardware Barcode / QR Scanner Listener
  setupBarcodeScannerListener();

  // Auto focus POS search
  setTimeout(() => {
    const searchInput = document.getElementById('pos-search-input');
    if (searchInput) searchInput.focus();
  }, 300);

  // Show Welcome Modal on first startup in session
  if (!sessionStorage.getItem('ideal_studio_welcome_shown')) {
    setTimeout(openWelcomeModal, 400);
    sessionStorage.setItem('ideal_studio_welcome_shown', 'true');
  }
});

async function fetchSettings() {
  try {
    const res = await fetch('/api/settings');
    const data = await res.json();
    if (data && typeof data === 'object') {
      state.settings = data;
      const phoneEl = document.getElementById('rec-store-phone');
      if (phoneEl) {
        phoneEl.innerText = `Mob: ${data.store_phone || '03445044064'}`;
      }
    }
  } catch (err) {
    console.warn('Could not fetch store settings:', err);
  }
}

// ================= SYSTEM & NETWORK INFO =================
async function fetchSystemInfo() {
  try {
    const res = await fetch('/api/system/info');
    const data = await res.json();
    state.systemInfo = data;
    state.systemPcName = data.client_pc_name || data.hostname || '';

    // Update top header display
    const topIp = document.getElementById('top-ip-display');
    if (topIp) {
      topIp.innerText = `LAN: ${data.local_ip}:5000`;
    }

    // Update guide display
    const guideUrl = document.getElementById('guide-network-url');
    if (guideUrl) {
      guideUrl.innerText = data.network_url;
    }

    // Render LAN QR Code for mobile scanning
    const qrContainer = document.getElementById('network-qr-container');
    if (qrContainer && typeof QRCode !== 'undefined') {
      qrContainer.innerHTML = '';
      new QRCode(qrContainer, {
        text: data.network_url,
        width: 160,
        height: 160,
        colorDark: '#0f172a',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M
      });
    }
  } catch (err) {
    console.warn('Could not fetch system info:', err);
  }
}

function copyNetworkUrl() {
  if (state.systemInfo && state.systemInfo.network_url) {
    navigator.clipboard.writeText(state.systemInfo.network_url);
    alert(`Link copied: ${state.systemInfo.network_url}\n\nOpen this address in Google Chrome on your other computers or mobiles.`);
  }
}

// ================= NAVIGATION / TAB SWITCHING =================
function switchTab(tabName) {
  // Check Admin Lock for sensitive tabs
  if ((tabName === 'inventory' || tabName === 'reports' || tabName === 'terminals') && !state.isAdminUnlocked) {
    openPinModal(() => {
      actuallySwitchTab(tabName);
    });
    return;
  }

  actuallySwitchTab(tabName);
}

function actuallySwitchTab(tabName) {
  state.currentTab = tabName;

  // Update nav buttons
  const tabs = ['pos', 'inventory', 'reports', 'terminals', 'stickers', 'network'];
  tabs.forEach(t => {
    const btn = document.getElementById(`nav-${t}`);
    const view = document.getElementById(`view-${t}`);
    if (btn) {
      if (t === tabName) {
        btn.classList.add('active');
        btn.classList.remove('text-slate-600');
      } else {
        btn.classList.remove('active');
        btn.classList.add('text-slate-600');
      }
    }
    if (view) {
      if (t === tabName) {
        view.classList.remove('hidden');
      } else {
        view.classList.add('hidden');
      }
    }
  });

  // Action on tab entry
  if (tabName === 'pos') {
    const searchInput = document.getElementById('pos-search-input');
    if (searchInput) searchInput.focus();
  } else if (tabName === 'inventory') {
    loadInventoryTable();
  } else if (tabName === 'reports') {
    loadReportsData();
  } else if (tabName === 'terminals') {
    renderTerminalsView();
  } else if (tabName === 'stickers') {
    renderStickersCatalog();
  }
}

// ================= ADMIN PIN LOCK / UNLOCK =================
let pendingTabAfterUnlock = null;

async function toggleAdminLock() {
  if (state.isAdminUnlocked) {
    // Lock again on both client and server session
    state.isAdminUnlocked = false;
    sessionStorage.removeItem('ideal_studio_admin_unlocked');
    try {
      await fetch('/api/auth/lock', { method: 'POST' });
    } catch (e) {}

    // Scrub sensitive profit/cost DOM & state data immediately
    state.cart.forEach(c => { delete c.cost_price; });
    state.items.forEach(i => { delete i.cost_price; });
    clearSensitiveAdminDOM();

    updateAdminLockUI();
    if (state.currentTab === 'inventory' || state.currentTab === 'reports' || state.currentTab === 'terminals') {
      actuallySwitchTab('pos');
    }
    loadItems();
  } else {
    openPinModal();
  }
}

function clearSensitiveAdminDOM() {
  const idsToClear = ['inventory-table-body', 'invoices-table-body', 'terminals-grid', 'printable-report'];
  idsToClear.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  });
  const textReset = {
    'rep-total-revenue': 'Rs. 0',
    'rep-total-profit': 'Rs. 0',
    'rep-profit-margin': '0% Margin',
    'rep-total-orders': '0',
    'rep-total-discounts': 'Rs. 0'
  };
  Object.entries(textReset).forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el) el.innerText = val;
  });
}

function openPinModal(callback) {
  pendingTabAfterUnlock = callback || null;
  const modal = document.getElementById('modal-pin');
  const input = document.getElementById('admin-pin-input');
  const errorMsg = document.getElementById('pin-error-msg');
  if (errorMsg) errorMsg.classList.add('hidden');
  if (input) input.value = '';
  modal.classList.remove('hidden');
  setTimeout(() => input && input.focus(), 100);
}

function closePinModal() {
  document.getElementById('modal-pin').classList.add('hidden');
  pendingTabAfterUnlock = null;
}

async function handlePinSubmit(e) {
  e.preventDefault();
  const input = document.getElementById('admin-pin-input');
  const errorMsg = document.getElementById('pin-error-msg');
  const pin = input.value.trim();

  try {
    const res = await fetch('/api/auth/verify_pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin })
    });
    const data = await res.json();

    if (res.ok && data.success) {
      state.isAdminUnlocked = true;
      sessionStorage.setItem('ideal_studio_admin_unlocked', 'true');
      updateAdminLockUI();
      closePinModal();
      await loadItems();
      if (pendingTabAfterUnlock) {
        pendingTabAfterUnlock();
        pendingTabAfterUnlock = null;
      }
    } else {
      errorMsg.classList.remove('hidden');
      input.value = '';
      input.focus();
    }
  } catch (err) {
    errorMsg.innerText = 'Connection error. Check server.';
    errorMsg.classList.remove('hidden');
  }
}

function updateAdminLockUI() {
  const icon = document.getElementById('admin-lock-icon');
  const text = document.getElementById('admin-lock-text');
  const btn = document.getElementById('admin-lock-btn');
  const changePinBtn = document.getElementById('change-pin-btn');
  const lockBadges = ['lock-badge-inventory', 'lock-badge-reports', 'lock-badge-terminals'];
  const costWrapper = document.getElementById('item-cost-wrapper');
  const invCostTh = document.getElementById('inv-th-cost');

  if (state.isAdminUnlocked) {
    icon.innerText = '🔓';
    text.innerText = 'Admin Unlocked';
    btn.className = 'px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-all bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100';
    if (changePinBtn) changePinBtn.classList.remove('hidden');
    lockBadges.forEach(id => {
      const b = document.getElementById(id);
      if (b) b.classList.add('hidden');
    });
    if (costWrapper) costWrapper.classList.remove('hidden');
    if (invCostTh) invCostTh.classList.remove('hidden');
  } else {
    icon.innerText = '🔒';
    text.innerText = 'Admin Locked';
    btn.className = 'px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-all bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100';
    if (changePinBtn) changePinBtn.classList.add('hidden');
    lockBadges.forEach(id => {
      const b = document.getElementById(id);
      if (b) b.classList.remove('hidden');
    });
    if (costWrapper) costWrapper.classList.add('hidden');
    if (invCostTh) invCostTh.classList.add('hidden');
  }
}

// ================= HARDWARE SCANNER & KEYBOARD LISTENER =================
let barcodeBufferTimer = null;

function setupBarcodeScannerListener() {
  window.addEventListener('keydown', (e) => {
    const activeEl = document.activeElement;
    
    // Check if user is typing in item-sku-input inside modal-item
    const isSkuInput = activeEl && activeEl.id === 'item-sku-input';
    const isSearchInput = activeEl && activeEl.id === 'pos-search-input';
    const isOtherInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') && !isSearchInput && !isSkuInput;

    const now = Date.now();
    const timeDiff = now - state.barcodeLastTime;
    state.barcodeLastTime = now;

    if (e.key === 'Enter') {
      if (state.barcodeBuffer && state.barcodeBuffer.length >= 2 && !isOtherInput) {
        const scannedCode = state.barcodeBuffer;
        state.barcodeBuffer = '';
        if (barcodeBufferTimer) clearTimeout(barcodeBufferTimer);
        
        e.preventDefault();
        e.stopPropagation();

        if (isSearchInput) {
          activeEl.value = '';
          handlePosSearch();
        }

        handleScannedCode(scannedCode);
        return;
      }
      state.barcodeBuffer = '';
    } else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (barcodeBufferTimer) clearTimeout(barcodeBufferTimer);

      // Barcode scanners typically emit characters in rapid bursts (< 80-100ms)
      if (timeDiff < 90 || state.barcodeBuffer.length === 0) {
        state.barcodeBuffer += e.key;
      } else {
        // Slow human typing: reset buffer to current character
        state.barcodeBuffer = e.key;
      }

      // Auto-submit if scanner burst ends (even if scanner has NO Enter suffix enabled)
      barcodeBufferTimer = setTimeout(() => {
        if (state.barcodeBuffer && state.barcodeBuffer.length >= 3 && !isOtherInput) {
          const scannedCode = state.barcodeBuffer;
          state.barcodeBuffer = '';
          if (isSearchInput && activeEl) {
            activeEl.value = '';
            handlePosSearch();
          }
          handleScannedCode(scannedCode);
        } else {
          state.barcodeBuffer = '';
        }
      }, 160);
    }
  }, true);

  // Also support pressing Enter manually in the pos-search-input
  const searchInput = document.getElementById('pos-search-input');
  if (searchInput) {
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const val = searchInput.value.trim();
        if (val) {
          e.preventDefault();
          handleScannedCode(val);
          searchInput.value = '';
          handlePosSearch();
        }
      }
    });
  }
}

// Visual toast notification for Barcode Gun scans
function showScannerGunToast(code, title, isSuccess = true) {
  let toast = document.getElementById('scanner-gun-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'scanner-gun-toast';
    toast.className = 'fixed bottom-6 right-6 z-50 transition-all duration-300 transform translate-y-10 opacity-0 pointer-events-none flex items-center gap-3 px-4 py-3 rounded-2xl shadow-xl border text-sm font-bold';
    document.body.appendChild(toast);
  }

  if (isSuccess) {
    toast.className = 'fixed bottom-6 right-6 z-50 transition-all duration-300 transform translate-y-0 opacity-100 flex items-center gap-3 px-4 py-3 rounded-2xl shadow-xl border bg-slate-900 text-white border-slate-700 text-sm font-bold';
    toast.innerHTML = `
      <div class="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center text-lg shrink-0">🔫</div>
      <div>
        <div class="text-[11px] text-emerald-400 font-mono font-black uppercase tracking-wider">Barcode Scanned: ${code}</div>
        <div class="text-xs font-semibold text-slate-100">${title}</div>
      </div>
    `;
  } else {
    toast.className = 'fixed bottom-6 right-6 z-50 transition-all duration-300 transform translate-y-0 opacity-100 flex items-center gap-3 px-4 py-3 rounded-2xl shadow-xl border bg-rose-950 text-white border-rose-800 text-sm font-bold';
    toast.innerHTML = `
      <div class="w-8 h-8 rounded-xl bg-rose-500/20 text-rose-400 flex items-center justify-center text-lg shrink-0">⚠️</div>
      <div>
        <div class="text-[11px] text-rose-400 font-mono font-black uppercase tracking-wider">Unrecognized Code: ${code}</div>
        <div class="text-xs font-semibold text-rose-200">${title}</div>
      </div>
    `;
  }

  // Flash barcode indicator badge if available
  const badge = document.getElementById('barcode-gun-status-badge');
  if (badge) {
    badge.classList.add('bg-emerald-200', 'scale-105');
    setTimeout(() => badge.classList.remove('bg-emerald-200', 'scale-105'), 400);
  }

  setTimeout(() => {
    if (toast) {
      toast.classList.add('translate-y-10', 'opacity-0');
    }
  }, 2500);
}

function handleScannedCode(code) {
  const cleanCode = code.trim().toUpperCase();
  if (!cleanCode) return;

  // Check if Add/Edit Product modal is open OR if target was inventory
  const itemModal = document.getElementById('modal-item');
  if (state.scannerTarget === 'inventory' || (itemModal && !itemModal.classList.contains('hidden'))) {
    state.scannerTarget = 'pos';
    playSound('beep');
    const skuInput = document.getElementById('item-sku-input');
    if (skuInput) {
      skuInput.value = cleanCode;
      checkExistingSku(cleanCode);
    }
    showScannerGunToast(cleanCode, 'SKU loaded into Product form', true);
    return;
  }

  // Find matching item in inventory by SKU or exact name
  const found = state.items.find(item => 
    item.sku.toUpperCase() === cleanCode || 
    item.name.toUpperCase() === cleanCode
  );

  if (found) {
    playSound('beep');
    addToCart(found);
    showScannerGunToast(cleanCode, `Added to Cart: ${found.name}`, true);
  } else {
    // Try looking up from server if not found in cache
    fetch(`/api/items/${encodeURIComponent(cleanCode)}`)
      .then(r => r.json())
      .then(item => {
        if (item && item.id) {
          playSound('beep');
          addToCart(item);
          showScannerGunToast(cleanCode, `Added to Cart: ${item.name}`, true);
        } else {
          playSound('error');
          showScannerGunToast(cleanCode, 'Product not found in inventory. Please add it first.', false);
        }
      })
      .catch(() => {
        playSound('error');
        showScannerGunToast(cleanCode, 'Product not found in inventory.', false);
      });
  }
}

function checkExistingSku(code) {
  const cleanCode = (code || '').trim().toUpperCase();
  if (!cleanCode) return;
  const hint = document.getElementById('sku-lookup-hint');
  
  // Find in state.items
  const existing = state.items.find(i => i.sku.toUpperCase() === cleanCode);
  if (existing) {
    if (hint) {
      hint.innerHTML = `<span class="text-amber-600 font-bold">⚠️ Existing product found: "${existing.name}". Details loaded for quick restocking.</span>`;
    }
    // Auto load details into modal so user can restock or update price
    document.getElementById('item-id-input').value = existing.id;
    document.getElementById('item-name-input').value = existing.name;
    document.getElementById('item-category-input').value = existing.category || 'General';
    document.getElementById('item-cost-input').value = state.isAdminUnlocked ? (existing.cost_price || 0) : '';
    document.getElementById('item-sell-input').value = existing.sell_price || 0;
    document.getElementById('item-qty-input').value = existing.quantity;
    document.getElementById('item-min-stock-input').value = existing.min_stock || 5;
    document.getElementById('item-unit-input').value = existing.unit || 'Pcs';
    document.getElementById('item-notes-input').value = existing.notes || '';
    document.getElementById('modal-item-title').innerText = `Update Product / Stock (${existing.sku})`;
  } else {
    if (hint) {
      hint.innerHTML = `<span class="text-emerald-600 font-bold">✅ New Code "${cleanCode}" assigned. Enter product details below.</span>`;
    }
  }
}

// ================= LOAD & RENDER INVENTORY =================
async function loadItems() {
  try {
    const res = await fetch('/api/items');
    const data = await res.json();
    state.items = data.items || [];
    state.categories = data.categories || [];

    renderCategoryPills();
    renderPosProducts();
    if (state.currentTab === 'inventory') renderInventoryTable();
    if (state.currentTab === 'stickers') renderStickersCatalog();
  } catch (err) {
    console.error('Failed to load items:', err);
  }
}

function renderCategoryPills() {
  const container = document.getElementById('category-pills');
  if (!container) return;

  let html = `
    <button onclick="filterPosCategory('All')" class="cat-pill ${state.currentCategory === 'All' ? 'active bg-indigo-600 text-white' : 'bg-white text-slate-700 hover:bg-slate-100'} px-3.5 py-1.5 rounded-full text-xs font-bold transition shrink-0 border border-slate-200 shadow-xs">
      All Items (${state.items.length})
    </button>
  `;

  state.categories.forEach(cat => {
    const count = state.items.filter(i => i.category === cat).length;
    const isActive = state.currentCategory === cat;
    html += `
      <button onclick="filterPosCategory('${cat}')" class="cat-pill ${isActive ? 'active bg-indigo-600 text-white' : 'bg-white text-slate-700 hover:bg-slate-100'} px-3.5 py-1.5 rounded-full text-xs font-bold transition shrink-0 border border-slate-200 shadow-xs">
        ${cat} (${count})
      </button>
    `;
  });

  container.innerHTML = html;

  // Also update category datalist in modal
  const datalist = document.getElementById('categories-datalist');
  if (datalist) {
    datalist.innerHTML = state.categories.map(c => `<option value="${c}">`).join('');
  }
}

function filterPosCategory(category) {
  state.currentCategory = category;
  renderCategoryPills();
  renderPosProducts();
}

function handlePosSearch() {
  const input = document.getElementById('pos-search-input');
  state.searchQuery = input ? input.value.trim().toLowerCase() : '';
  renderPosProducts();
}

function renderPosProducts() {
  const grid = document.getElementById('pos-products-grid');
  if (!grid) return;

  const filtered = state.items.filter(item => {
    const matchesCat = state.currentCategory === 'All' || item.category === state.currentCategory;
    const matchesSearch = !state.searchQuery || 
      item.name.toLowerCase().includes(state.searchQuery) || 
      item.sku.toLowerCase().includes(state.searchQuery) ||
      (item.category && item.category.toLowerCase().includes(state.searchQuery));
    return matchesCat && matchesSearch;
  });

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full py-16 flex flex-col items-center justify-center text-slate-400 bg-white rounded-2xl border border-dashed border-slate-200">
        <span class="text-3xl mb-2">🔍</span>
        <p class="font-bold text-slate-600 text-sm">No items found</p>
        <p class="text-xs text-slate-400">Try a different search term or add products in Inventory</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(item => {
    const isOutOfStock = item.quantity <= 0;
    const isLowStock = item.quantity > 0 && item.quantity <= item.min_stock;
    
    let stockBadge = `<span class="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">${item.quantity} in stock</span>`;
    if (isOutOfStock) {
      stockBadge = `<span class="text-[10px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">Out of Stock</span>`;
    } else if (isLowStock) {
      stockBadge = `<span class="text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">Low Stock (${item.quantity})</span>`;
    }

    return `
      <div onclick="handleProductCardClick(${item.id})" class="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs hover:border-indigo-400 hover:shadow-md transition cursor-pointer flex flex-col justify-between group active:scale-97 select-none ${isOutOfStock ? 'opacity-60 grayscale-[40%]' : ''}">
        <div>
          <div class="flex items-center justify-between gap-1 mb-1.5">
            <span class="text-[10px] font-mono font-bold text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded">${item.sku}</span>
            ${stockBadge}
          </div>
          <h4 class="font-extrabold text-slate-800 text-xs sm:text-sm line-clamp-2 leading-tight group-hover:text-indigo-600 transition">
            ${item.name}
          </h4>
          <p class="text-[10px] text-slate-400 mt-0.5 font-medium">${item.category || 'General'}</p>
        </div>

        <div class="mt-3 pt-2 border-t border-slate-100 flex items-center justify-between">
          <span class="font-black text-slate-900 text-sm sm:text-base">Rs. ${Math.round(item.sell_price)}</span>
          <button class="w-7 h-7 rounded-lg bg-slate-100 group-hover:bg-indigo-600 group-hover:text-white text-slate-700 flex items-center justify-center font-bold text-sm transition">
            +
          </button>
        </div>
      </div>
    `;
  }).join('');
}

function handleProductCardClick(itemId) {
  const item = state.items.find(i => i.id === itemId);
  if (!item) return;

  if (item.quantity <= 0) {
    playSound('error');
    alert(`"${item.name}" is currently OUT OF STOCK! Please restock from Admin panel.`);
    return;
  }

  playSound('beep');
  addToCart(item);
}

// ================= CART & CHECKOUT LOGIC =================
function addToCart(item) {
  const existingIndex = state.cart.findIndex(c => c.item_id === item.id);

  if (existingIndex > -1) {
    const existing = state.cart[existingIndex];
    if (existing.quantity + 1 > item.quantity) {
      playSound('error');
      alert(`Cannot add more. Only ${item.quantity} units available in stock.`);
      return;
    }
    existing.quantity += 1;
    existing.subtotal = existing.quantity * existing.sell_price;
  } else {
    state.cart.push({
      item_id: item.id,
      sku: item.sku,
      name: item.name,
      sell_price: item.sell_price,
      quantity: 1,
      stock_max: item.quantity,
      subtotal: item.sell_price
    });
  }

  renderCart();
  calculateBillTotals();
}

function updateCartQty(index, change) {
  const item = state.cart[index];
  if (!item) return;

  const newQty = item.quantity + change;
  if (newQty <= 0) {
    removeFromCart(index);
    return;
  }

  if (newQty > item.stock_max) {
    playSound('error');
    alert(`Cannot exceed available stock of ${item.stock_max} units.`);
    return;
  }

  item.quantity = newQty;
  item.subtotal = item.quantity * item.sell_price;
  renderCart();
  calculateBillTotals();
}

function removeFromCart(index) {
  state.cart.splice(index, 1);
  renderCart();
  calculateBillTotals();
}

function clearCart() {
  if (state.cart.length === 0) return;
  state.cart = [];
  renderCart();
  calculateBillTotals();
  const disc = document.getElementById('cart-discount');
  if (disc) disc.value = '0';
  const cashIn = document.getElementById('cash-received-input');
  if (cashIn) cashIn.value = '';
}

function renderCart() {
  const container = document.getElementById('cart-items-list');
  const countBadge = document.getElementById('cart-items-count');
  if (!container) return;

  const totalItemsCount = state.cart.reduce((sum, i) => sum + i.quantity, 0);
  if (countBadge) countBadge.innerText = `${totalItemsCount} item${totalItemsCount === 1 ? '' : 's'}`;

  if (state.cart.length === 0) {
    container.innerHTML = `
      <div class="h-full flex flex-col items-center justify-center text-slate-400 py-10">
        <svg class="w-12 h-12 mb-2 stroke-current opacity-40" fill="none" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
        </svg>
        <p class="text-sm font-medium">Cart is currently empty</p>
        <p class="text-xs text-slate-400 mt-0.5">Scan a QR code or click items to sell</p>
      </div>
    `;
    return;
  }

  container.innerHTML = state.cart.map((c, idx) => `
    <div class="py-2.5 flex items-center justify-between gap-2">
      <div class="flex-1 min-w-0">
        <h5 class="text-xs font-bold text-slate-800 truncate">${c.name}</h5>
        <div class="flex items-center gap-2 text-[11px] text-slate-500 font-medium">
          <span class="font-mono text-indigo-600">${c.sku}</span>
          <span>•</span>
          <span>Rs. ${Math.round(c.sell_price)} each</span>
        </div>
      </div>

      <!-- Qty controls -->
      <div class="flex items-center gap-1.5 shrink-0 bg-slate-100 p-1 rounded-lg">
        <button onclick="updateCartQty(${idx}, -1)" class="w-6 h-6 rounded bg-white hover:bg-slate-200 text-slate-700 font-bold flex items-center justify-center shadow-xs text-xs">
          -
        </button>
        <span class="w-6 text-center font-bold text-xs text-slate-800">${c.quantity}</span>
        <button onclick="updateCartQty(${idx}, 1)" class="w-6 h-6 rounded bg-white hover:bg-slate-200 text-slate-700 font-bold flex items-center justify-center shadow-xs text-xs">
          +
        </button>
      </div>

      <!-- Line Total & Remove -->
      <div class="text-right shrink-0 min-w-[70px]">
        <p class="text-xs font-extrabold text-slate-900">Rs. ${Math.round(c.subtotal)}</p>
        <button onclick="removeFromCart(${idx})" class="text-[10px] text-rose-500 hover:text-rose-700 font-semibold">
          Remove
        </button>
      </div>
    </div>
  `).join('');
}

function calculateBillTotals() {
  const subtotal = state.cart.reduce((sum, item) => sum + item.subtotal, 0);
  const discountInput = document.getElementById('cart-discount');
  const discount = Math.max(0, parseFloat(discountInput ? discountInput.value : 0) || 0);
  const netTotal = Math.max(0, subtotal - discount);

  const subtotalEl = document.getElementById('cart-subtotal');
  const netTotalEl = document.getElementById('cart-net-total');

  if (subtotalEl) subtotalEl.innerText = `Rs. ${Math.round(subtotal)}`;
  if (netTotalEl) netTotalEl.innerText = `Rs. ${Math.round(netTotal)}`;

  calculateChangeReturn();
}

function handlePaymentMethodChange() {
  const method = document.getElementById('cart-payment-method').value;
  const cashBox = document.getElementById('cash-calc-box');
  const changeBox = document.getElementById('change-return-display');
  
  if (method === 'Cash') {
    if (cashBox) cashBox.classList.remove('hidden');
    calculateChangeReturn();
  } else {
    if (cashBox) cashBox.classList.add('hidden');
    if (changeBox) changeBox.classList.add('hidden');
  }
}

function calculateChangeReturn() {
  const method = document.getElementById('cart-payment-method').value;
  if (method !== 'Cash') return;

  const subtotal = state.cart.reduce((sum, item) => sum + item.subtotal, 0);
  const discount = Math.max(0, parseFloat(document.getElementById('cart-discount').value) || 0);
  const netTotal = Math.max(0, subtotal - discount);

  const cashInInput = document.getElementById('cash-received-input');
  const cashReceived = parseFloat(cashInInput ? cashInInput.value : 0) || 0;
  const changeBox = document.getElementById('change-return-display');
  const changeAmount = document.getElementById('change-return-amount');

  if (cashReceived > netTotal && netTotal > 0) {
    const diff = cashReceived - netTotal;
    changeAmount.innerText = `Rs. ${Math.round(diff)}`;
    changeBox.classList.remove('hidden');
  } else {
    changeBox.classList.add('hidden');
  }
}

async function submitSale() {
  if (state.cart.length === 0) {
    playSound('error');
    alert('Please add items to cart before completing sale.');
    return;
  }

  const subtotal = state.cart.reduce((sum, item) => sum + item.subtotal, 0);
  const discount = Math.max(0, parseFloat(document.getElementById('cart-discount').value) || 0);
  const netTotal = Math.max(0, subtotal - discount);

  const paymentMethod = document.getElementById('cart-payment-method').value;
  const cashInInput = document.getElementById('cash-received-input');
  const amountReceived = parseFloat(cashInInput ? cashInInput.value : 0) || netTotal;
  const custName = document.getElementById('customer-name-input').value.trim() || 'Walk-in Customer';
  const custPhone = document.getElementById('customer-phone-input').value.trim();

  const checkoutBtn = document.getElementById('checkout-btn');
  checkoutBtn.disabled = true;
  checkoutBtn.innerHTML = '<span>Processing Sale...</span>';

  try {
    const payload = {
      items: state.cart.map(c => ({
        item_id: c.item_id,
        sku: c.sku,
        quantity: c.quantity,
        unit_price: c.sell_price
      })),
      discount,
      payment_method: paymentMethod,
      amount_received: amountReceived,
      customer_name: custName,
      customer_phone: custPhone,
      cashier_name: 'Shop Keeper',
      terminal_name: state.activeTerminal
    };

    const res = await fetch('/api/sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const result = await res.json();

    if (res.ok && result.success) {
      playSound('success');
      
      // Open Printable Receipt Modal
      openReceiptModal(result.sale);

      // Clear Cart
      clearCart();
      document.getElementById('customer-name-input').value = '';
      document.getElementById('customer-phone-input').value = '';

      // Reload inventory to update stock counts immediately
      loadItems();
    } else {
      playSound('error');
      alert(`Error completing sale: ${result.error || 'Server error'}`);
    }
  } catch (err) {
    playSound('error');
    alert('Network error while processing sale. Please check your connection.');
  } finally {
    checkoutBtn.disabled = false;
    checkoutBtn.innerHTML = '<span>✅ Complete Sale & Print Bill</span>';
  }
}

// ================= SCANNER HELPERS =================
function openScannerForItemModal() {
  state.scannerTarget = 'inventory';
}

function openScannerModal() {}
function closeScannerModal() {}

// ================= INVENTORY TABLE (ADMIN) =================
function toggleLowStockFilter() {
  state.filterLowStockOnly = !state.filterLowStockOnly;
  const btn = document.getElementById('btn-low-stock-toggle');
  if (state.filterLowStockOnly) {
    btn.className = 'px-3.5 py-2 rounded-xl text-xs font-bold border border-amber-300 text-amber-800 bg-amber-100 flex items-center gap-1.5 transition';
  } else {
    btn.className = 'px-3.5 py-2 rounded-xl text-xs font-bold border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 transition';
  }
  loadInventoryTable();
}

async function loadInventoryTable() {
  if (!state.isAdminUnlocked) {
    clearSensitiveAdminDOM();
    return;
  }
  const search = document.getElementById('inventory-search-input').value.trim();
  const url = `/api/items?search=${encodeURIComponent(search)}${state.filterLowStockOnly ? '&low_stock=true' : ''}`;

  try {
    const res = await fetch(url);
    const data = await res.json();
    renderInventoryTable(data.items || []);
  } catch (err) {
    console.error('Error fetching inventory:', err);
  }
}

function renderInventoryTable(itemsList = state.items) {
  const tbody = document.getElementById('inventory-table-body');
  const countBadge = document.getElementById('inventory-count-badge');
  if (!tbody) return;
  if (!state.isAdminUnlocked) {
    tbody.innerHTML = '';
    return;
  }

  if (countBadge) countBadge.innerText = `${itemsList.length} items found`;

  if (itemsList.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" class="text-center py-10 text-slate-400">
          No inventory products found. Click "Add New Product" to create one.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = itemsList.map(item => {
    const isOutOfStock = item.quantity <= 0;
    const isLowStock = item.quantity > 0 && item.quantity <= item.min_stock;
    
    let stockBadge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">${item.quantity} ${item.unit || 'Pcs'}</span>`;
    if (isOutOfStock) {
      stockBadge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800">0 (Out of stock)</span>`;
    } else if (isLowStock) {
      stockBadge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">${item.quantity} ${item.unit || 'Pcs'} (Low)</span>`;
    }

    return `
      <tr class="hover:bg-slate-50 transition border-b border-slate-100">
        <td class="py-3 px-4 font-mono font-bold text-indigo-700">${item.sku}</td>
        <td class="py-3 px-4">
          <p class="font-bold text-slate-800">${item.name}</p>
          ${item.notes ? `<p class="text-[10px] text-slate-400 font-normal">${item.notes}</p>` : ''}
        </td>
        <td class="py-3 px-4 text-slate-600 font-medium">${item.category || 'General'}</td>
        ${state.isAdminUnlocked ? `<td class="py-3 px-4 text-slate-600 font-bold">Rs. ${Math.round(item.cost_price || 0)}</td>` : ''}
        <td class="py-3 px-4 text-slate-900 font-black">Rs. ${Math.round(item.sell_price)}</td>
        <td class="py-3 px-4">${stockBadge}</td>
        <td class="py-3 px-4">
          <button onclick="openSingleStickerModal(${item.id})" title="View & Print Tiny QR Sticker" class="flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 rounded-lg text-slate-700 font-semibold text-[11px] transition">
            <img src="/api/qr/${item.sku}" class="w-4 h-4" alt="qr">
            <span>Tiny QR</span>
          </button>
        </td>
        <td class="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
          <button onclick="openEditItemModal(${item.id})" class="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-bold text-[11px] transition">
            Edit
          </button>
          <button onclick="deleteItem(${item.id}, '${item.name.replace(/'/g, "\\'")}')" class="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg font-bold text-[11px] transition">
            Delete
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

// ================= ADD / EDIT PRODUCT MODAL =================
function openAddItemModal() {
  if (!state.isAdminUnlocked) {
    openPinModal(() => openAddItemModal());
    return;
  }
  document.getElementById('modal-item-title').innerText = 'Add New Product';
  document.getElementById('item-id-input').value = '';
  document.getElementById('item-form').reset();
  const hint = document.getElementById('sku-lookup-hint');
  if (hint) hint.innerHTML = 'Scan directly with your Touch 65 Barcode Gun';
  generateAutoSku();
  updateAdminLockUI();
  document.getElementById('modal-item').classList.remove('hidden');
}

function generateAutoSku() {
  const randNum = Math.floor(1000 + Math.random() * 9000);
  document.getElementById('item-sku-input').value = `IS-${randNum}`;
}

function openEditItemModal(itemId) {
  if (!state.isAdminUnlocked) {
    openPinModal(() => openEditItemModal(itemId));
    return;
  }
  const item = state.items.find(i => i.id === itemId);
  if (!item) return;

  document.getElementById('modal-item-title').innerText = 'Edit Product Details';
  document.getElementById('item-id-input').value = item.id;
  document.getElementById('item-name-input').value = item.name;
  document.getElementById('item-sku-input').value = item.sku;
  document.getElementById('item-sku-input').readOnly = true; // Don't change SKU on edit
  document.getElementById('item-category-input').value = item.category || 'General';
  document.getElementById('item-cost-input').value = state.isAdminUnlocked ? (item.cost_price || 0) : '';
  document.getElementById('item-sell-input').value = item.sell_price;
  document.getElementById('item-qty-input').value = item.quantity;
  document.getElementById('item-min-stock-input').value = item.min_stock || 5;
  document.getElementById('item-unit-input').value = item.unit || 'Pcs';
  document.getElementById('item-notes-input').value = item.notes || '';

  updateAdminLockUI();
  document.getElementById('modal-item').classList.remove('hidden');
}

function closeItemModal() {
  document.getElementById('item-sku-input').readOnly = false;
  document.getElementById('modal-item').classList.add('hidden');
}

async function handleItemFormSubmit(e) {
  e.preventDefault();
  const id = document.getElementById('item-id-input').value;
  const isEdit = Boolean(id);

  const payload = {
    name: document.getElementById('item-name-input').value.trim(),
    sku: document.getElementById('item-sku-input').value.trim(),
    category: document.getElementById('item-category-input').value.trim() || 'General',
    cost_price: parseFloat(document.getElementById('item-cost-input').value) || 0,
    sell_price: parseFloat(document.getElementById('item-sell-input').value) || 0,
    quantity: parseInt(document.getElementById('item-qty-input').value) || 0,
    min_stock: parseInt(document.getElementById('item-min-stock-input').value) || 5,
    unit: document.getElementById('item-unit-input').value.trim() || 'Pcs',
    notes: document.getElementById('item-notes-input').value.trim()
  };

  const url = isEdit ? `/api/items/${id}` : '/api/items';
  const method = isEdit ? 'PUT' : 'POST';

  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();

    if (res.ok && result.success) {
      playSound('beep');
      closeItemModal();
      await loadItems();
      loadInventoryTable();
    } else {
      alert(`Error: ${result.error || 'Failed to save item'}`);
    }
  } catch (err) {
    alert('Network error while saving product.');
  }
}

async function deleteItem(id, name) {
  if (!confirm(`Are you sure you want to delete "${name}" from inventory?`)) return;

  try {
    const res = await fetch(`/api/items/${id}`, { method: 'DELETE' });
    const result = await res.json();
    if (res.ok && result.success) {
      playSound('beep');
      await loadItems();
      loadInventoryTable();
    } else {
      alert('Failed to delete item: ' + result.error);
    }
  } catch (err) {
    alert('Connection error.');
  }
}

// ================= 1D BARCODE STICKER PREVIEW & PRINT =================
let activeStickerItem = null;

function openSingleStickerModal(itemId) {
  const item = state.items.find(i => i.id === itemId);
  if (!item) return;

  activeStickerItem = item;
  document.getElementById('sticker-preview-name').innerText = item.name;
  const catEl = document.getElementById('sticker-preview-category');
  if (catEl) catEl.innerText = item.category || 'General';
  
  if (typeof JsBarcode !== 'undefined') {
    JsBarcode("#sticker-preview-barcode", item.sku, {
      format: "CODE128",
      width: 1.6,
      height: 48,
      displayValue: true,
      text: item.sku,
      fontSize: 13,
      font: "monospace",
      margin: 2
    });
  }

  const downloadBtn = document.getElementById('download-barcode-btn') || document.getElementById('download-qr-btn');
  if (downloadBtn) {
    downloadBtn.onclick = () => {
      const a = document.createElement('a');
      a.href = `/api/barcode/${item.sku}`;
      a.download = `Barcode_${item.sku}.png`;
      a.click();
    };
  }

  document.getElementById('modal-single-sticker').classList.remove('hidden');
}

function closeSingleStickerModal() {
  document.getElementById('modal-single-sticker').classList.add('hidden');
}

function printSingleSticker() {
  document.body.className = 'printing-single-sticker';
  window.print();
  setTimeout(() => {
    document.body.className = '';
  }, 500);
}

// Render Stickers Catalog in 1D Barcode Label View
function renderStickersCatalog() {
  const container = document.getElementById('stickers-catalog-grid');
  if (!container) return;

  if (state.items.length === 0) {
    container.innerHTML = `<div class="col-span-full py-10 text-center text-slate-400">No items available to generate stickers.</div>`;
    return;
  }

  container.innerHTML = state.items.map(item => `
    <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between gap-3">
      <!-- Mini Sticker Visual -->
      <div class="bg-slate-50 border border-dashed border-slate-300 rounded-xl p-3 flex flex-col justify-between gap-2">
        <div class="flex items-center justify-between border-b border-slate-200 pb-1">
          <p class="text-[9px] font-black uppercase text-indigo-700 tracking-wider">Ideal Studio</p>
          <span class="text-[9px] px-1.5 py-0.5 bg-slate-200 text-slate-700 rounded font-bold">${item.category || 'General'}</span>
        </div>
        <div class="my-0.5 text-center">
          <h5 class="text-xs font-extrabold text-slate-900 truncate">${item.name}</h5>
        </div>
        
        <div class="flex justify-center bg-white p-1 rounded-lg border border-slate-200 overflow-hidden">
          <svg class="catalog-barcode-svg" data-sku="${item.sku}"></svg>
        </div>
      </div>

      <div class="flex items-center justify-between gap-2">
        <a href="/api/barcode/${item.sku}" download="Barcode_${item.sku}.png" class="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold transition flex items-center gap-1">
          💾 Save
        </a>
        <button onclick="openSingleStickerModal(${item.id})" class="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold transition flex items-center gap-1">
          🖨️ Print Label
        </button>
      </div>
    </div>
  `).join('');

  if (typeof JsBarcode !== 'undefined') {
    document.querySelectorAll('.catalog-barcode-svg').forEach(el => {
      const sku = el.getAttribute('data-sku');
      if (sku) {
        JsBarcode(el, sku, {
          format: "CODE128",
          width: 1.3,
          height: 38,
          displayValue: true,
          text: sku,
          fontSize: 12,
          font: "monospace",
          margin: 2
        });
      }
    });
  }
}

function openBatchStickersModal() {
  printStickerSheet();
}

function printStickerSheet() {
  const sheetArea = document.getElementById('stickers-sheet-area');
  if (!sheetArea) return;

  sheetArea.innerHTML = state.items.map(item => `
    <div class="sticker-label" style="width:50mm; height:32mm; border:1px dashed #cbd5e1; border-radius:4px; padding:2mm; box-sizing:border-box; display:flex; flex-direction:column; justify-content:space-between; page-break-inside:avoid; background:#fff;">
      <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #f1f5f9; padding-bottom:1mm;">
        <div style="font-size:7pt; font-weight:900; color:#4338ca; text-transform:uppercase;">Ideal Studio</div>
        <div style="font-size:6.5pt; color:#64748b; font-weight:bold;">${item.category || ''}</div>
      </div>
      <div style="text-align:center; padding:1mm 0;">
        <div style="font-size:8.5pt; font-weight:800; color:#0f172a; line-height:1.1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${item.name}</div>
      </div>
      <div style="display:flex; justify-content:center; align-items:center;">
        <svg class="sheet-barcode-svg" data-sku="${item.sku}"></svg>
      </div>
    </div>
  `).join('');

  if (typeof JsBarcode !== 'undefined') {
    document.querySelectorAll('.sheet-barcode-svg').forEach(el => {
      const sku = el.getAttribute('data-sku');
      if (sku) {
        JsBarcode(el, sku, {
          format: "CODE128",
          width: 1.3,
          height: 32,
          displayValue: true,
          text: sku,
          fontSize: 10,
          font: "monospace",
          margin: 1
        });
      }
    });
  }

  document.body.className = 'printing-stickers-sheet';
  window.print();
  setTimeout(() => {
    document.body.className = '';
  }, 500);
}

// ================= SALES REPORTS & ANALYTICS =================
function setReportDateRange(range) {
  state.activeReportRange = range;
  
  // Highlight active button
  const btns = document.querySelectorAll('.report-range-btn');
  btns.forEach(b => {
    if (b.innerText.toLowerCase().includes(range.replace('_', ' '))) {
      b.className = 'report-range-btn active px-3 py-1.5 rounded-lg bg-indigo-600 text-white transition';
    } else {
      b.className = 'report-range-btn px-3 py-1.5 rounded-lg text-slate-600 hover:text-slate-900 transition';
    }
  });

  loadReportsData();
}

async function loadReportsData() {
  if (!state.isAdminUnlocked) {
    clearSensitiveAdminDOM();
    return;
  }
  try {
    const res = await fetch(`/api/reports/analytics?range=${state.activeReportRange}`);
    if (res.status === 403) {
      state.isAdminUnlocked = false;
      sessionStorage.removeItem('ideal_studio_admin_unlocked');
      clearSensitiveAdminDOM();
      updateAdminLockUI();
      actuallySwitchTab('pos');
      openPinModal(() => actuallySwitchTab('reports'));
      return;
    }
    const data = await res.json();

    const sum = data.summary || {};
    document.getElementById('rep-total-revenue').innerText = `Rs. ${Math.round(sum.net_revenue || 0)}`;
    document.getElementById('rep-total-profit').innerText = `Rs. ${Math.round(sum.total_profit || 0)}`;
    document.getElementById('rep-total-orders').innerText = sum.total_invoices || 0;
    document.getElementById('rep-total-discounts').innerText = `Rs. ${Math.round(sum.total_discount || 0)}`;

    const marginEl = document.getElementById('rep-profit-margin');
    if (sum.net_revenue > 0) {
      const margin = Math.round((sum.total_profit / sum.net_revenue) * 100);
      marginEl.innerText = `${margin}% Gross Margin`;
    } else {
      marginEl.innerText = `0% Margin`;
    }

    renderInvoicesTable(data.invoices || []);
  } catch (err) {
    console.error('Error fetching reports:', err);
  }
}

function renderInvoicesTable(invoices) {
  const tbody = document.getElementById('invoices-table-body');
  const countBadge = document.getElementById('rep-invoices-count');
  if (!tbody) return;

  if (countBadge) countBadge.innerText = `${invoices.length} invoices`;

  if (invoices.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" class="text-center py-10 text-slate-400">
          No sales recorded for this period.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = invoices.map(inv => `
    <tr class="hover:bg-slate-50 transition border-b border-slate-100">
      <td class="py-3 px-4 font-mono font-bold text-indigo-700">${inv.invoice_no}</td>
      <td class="py-3 px-4 text-slate-500 font-mono text-[11px]">${inv.created_at}</td>
      <td class="py-3 px-4 font-medium text-slate-800">
        ${inv.customer_name || 'Walk-in'}
        ${inv.customer_phone ? `<span class="block text-[10px] text-slate-400">${inv.customer_phone}</span>` : ''}
      </td>
      <td class="py-3 px-4">
        <span class="px-2 py-0.5 rounded-md text-[10px] bg-indigo-50 text-indigo-700 font-bold border border-indigo-100">
          ${inv.terminal_name || 'Counter 1 - Main System'}
        </span>
      </td>
      <td class="py-3 px-4">
        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">
          ${inv.payment_method}
        </span>
      </td>
      <td class="py-3 px-4 font-extrabold text-slate-900">Rs. ${Math.round(inv.total_amount)}</td>
      <td class="py-3 px-4 font-bold text-emerald-700">Rs. ${Math.round(inv.total_profit)}</td>
      <td class="py-3 px-4 text-right">
        <button onclick="viewPastInvoice(${inv.id})" class="px-3 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg text-[11px] font-bold transition">
          View Receipt
        </button>
      </td>
    </tr>
  `).join('');
}

async function viewPastInvoice(saleId) {
  try {
    const res = await fetch(`/api/sales/${saleId}`);
    const sale = await res.json();
    if (sale && sale.id) {
      openReceiptModal(sale);
    }
  } catch (err) {
    alert('Error loading invoice details.');
  }
}

function exportReportCSV() {
  if (!state.isAdminUnlocked) {
    openPinModal();
    return;
  }
  window.open(`/api/reports/export_csv`, '_blank');
}

function printReportSummary() {
  if (!state.isAdminUnlocked) {
    openPinModal();
    return;
  }
  const repArea = document.getElementById('printable-report');
  const revenue = document.getElementById('rep-total-revenue').innerText;
  const profit = document.getElementById('rep-total-profit').innerText;
  const orders = document.getElementById('rep-total-orders').innerText;
  const discount = document.getElementById('rep-total-discounts').innerText;
  const tableHtml = document.getElementById('invoices-table-body').innerHTML;

  repArea.innerHTML = `
    <div style="font-family:sans-serif; padding:15mm;">
      <div style="text-align:center; border-bottom:2px solid #000; padding-bottom:5mm; margin-bottom:5mm;">
        <h1 style="margin:0; font-size:20pt; text-transform:uppercase;">Ideal Studio - Sales & Profit Report</h1>
        <p style="margin:2mm 0 0; color:#555; font-size:10pt;">Generated on: ${new Date().toLocaleString()}</p>
        <p style="margin:1mm 0 0; color:#4338ca; font-size:9pt; font-weight:bold;">Powered by AK Nexus (0332-5436545)</p>
      </div>

      <div style="display:flex; justify-content:space-between; margin-bottom:6mm; background:#f8fafc; padding:4mm; border:1px solid #e2e8f0;">
        <div><strong>Total Revenue:</strong> ${revenue}</div>
        <div><strong>Total Profit:</strong> ${profit}</div>
        <div><strong>Total Invoices:</strong> ${orders}</div>
        <div><strong>Total Discount:</strong> ${discount}</div>
      </div>

      <table style="width:100%; border-collapse:collapse; font-size:9pt; text-align:left;">
        <thead>
          <tr style="border-bottom:2px solid #333; background:#f1f5f9;">
            <th style="padding:2mm;">Invoice #</th>
            <th style="padding:2mm;">Date/Time</th>
            <th style="padding:2mm;">Customer</th>
            <th style="padding:2mm;">Payment</th>
            <th style="padding:2mm;">Total Amount</th>
            <th style="padding:2mm;">Profit</th>
          </tr>
        </thead>
        <tbody>
          ${tableHtml}
        </tbody>
      </table>
    </div>
  `;

  document.body.className = 'printing-report';
  window.print();
  setTimeout(() => {
    document.body.className = '';
  }, 500);
}

// ================= THERMAL RECEIPT MODAL & PRINT =================
function openReceiptModal(sale) {
  const phoneEl = document.getElementById('rec-store-phone');
  if (phoneEl) {
    phoneEl.innerText = `Mob: ${(state.settings && state.settings.store_phone) || '03445044064'}`;
  }

  document.getElementById('rec-invoice-no').innerText = sale.invoice_no;
  document.getElementById('rec-date-time').innerText = sale.created_at;
  document.getElementById('rec-customer-name').innerText = sale.customer_name || 'Walk-in Customer';
  document.getElementById('rec-payment-method').innerText = sale.payment_method;
  const termEl = document.getElementById('rec-terminal-name');
  if (termEl) termEl.innerText = sale.terminal_name || state.activeTerminal;

  const pcRow = document.getElementById('rec-system-pc-row');
  const pcEl = document.getElementById('rec-system-pc');
  const pcName = sale.system_pc_name || state.systemPcName || '';
  if (pcEl && pcRow) {
    if (pcName) {
      pcEl.innerText = pcName;
      pcRow.classList.remove('hidden');
    } else {
      pcRow.classList.add('hidden');
    }
  }

  const tbody = document.getElementById('rec-items-tbody');
  tbody.innerHTML = (sale.items || []).map(i => `
    <tr>
      <td class="py-1 font-semibold">${i.item_name || i.name}</td>
      <td class="py-1 text-center font-bold">${i.quantity}</td>
      <td class="py-1 text-right">Rs. ${Math.round(i.unit_price)}</td>
      <td class="py-1 text-right font-bold">Rs. ${Math.round(i.subtotal)}</td>
    </tr>
  `).join('');

  document.getElementById('rec-subtotal').innerText = `Rs. ${Math.round(sale.subtotal)}`;
  document.getElementById('rec-discount').innerText = `Rs. ${Math.round(sale.discount || 0)}`;
  document.getElementById('rec-net-total').innerText = `Rs. ${Math.round(sale.total_amount)}`;

  const cashDetails = document.getElementById('rec-cash-details');
  if (sale.payment_method === 'Cash' && sale.amount_received > 0) {
    document.getElementById('rec-received').innerText = `Rs. ${Math.round(sale.amount_received)}`;
    document.getElementById('rec-change').innerText = `Rs. ${Math.round(sale.change_returned || 0)}`;
    cashDetails.classList.remove('hidden');
  } else {
    cashDetails.classList.add('hidden');
  }

  document.getElementById('modal-receipt').classList.remove('hidden');
}

function closeReceiptModal() {
  document.getElementById('modal-receipt').classList.add('hidden');
}

function printReceipt() {
  document.body.className = 'printing-receipt';
  window.print();
  setTimeout(() => {
    document.body.className = '';
  }, 500);
}

// ================= CONNECTED SYSTEMS / TERMINALS MANAGEMENT =================
async function loadTerminals() {
  try {
    const res = await fetch('/api/terminals');
    const data = await res.json();
    state.terminals = data.terminals || [];

    // Populate Active Terminal Select in POS screen
    const select = document.getElementById('active-terminal-select');
    if (select) {
      // Auto-default Child PC to Counter 2 if no terminal was manually saved yet
      if (!localStorage.getItem('ideal_studio_active_terminal') && state.systemInfo && state.systemInfo.is_main_pc === false && state.terminals.length > 1) {
        state.activeTerminal = state.terminals[1].name;
      }

      if (state.terminals.length === 0) {
        select.innerHTML = `<option value="Counter 1 - Main System">Counter 1 - Main System</option>`;
      } else {
        select.innerHTML = state.terminals.map(t => `
          <option value="${t.name}" ${t.name === state.activeTerminal ? 'selected' : ''}>
            ${t.name}
          </option>
        `).join('');
      }

      // Check if current active terminal exists in list
      const exists = state.terminals.some(t => t.name === state.activeTerminal);
      if (!exists && state.terminals.length > 0) {
        state.activeTerminal = state.terminals[0].name;
        localStorage.setItem('ideal_studio_active_terminal', state.activeTerminal);
        select.value = state.activeTerminal;
      }
    }

    if (state.currentTab === 'terminals') {
      renderTerminalsView();
    }
  } catch (err) {
    console.error('Failed to load terminals:', err);
  }
}

function changeActiveTerminal(name) {
  state.activeTerminal = name;
  localStorage.setItem('ideal_studio_active_terminal', name);
  playSound('beep');
}

function renderTerminalsView() {
  const grid = document.getElementById('terminals-grid');
  if (!grid) return;

  if (state.terminals.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full py-12 text-center text-slate-400 bg-white rounded-2xl border border-dashed border-slate-200">
        No systems configured yet. Click "Add New Counter / System" above.
      </div>
    `;
    return;
  }

  grid.innerHTML = state.terminals.map(t => {
    const isCurrentActive = t.name === state.activeTerminal;
    return `
      <div class="bg-white p-5 rounded-2xl border ${isCurrentActive ? 'border-indigo-400 shadow-md ring-2 ring-indigo-100' : 'border-slate-200 shadow-xs'} flex flex-col justify-between gap-4">
        <div>
          <div class="flex items-center justify-between gap-2 mb-2">
            <span class="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 text-slate-600">${t.code || 'PC'}</span>
            ${isCurrentActive ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">Active on this PC</span>` : ''}
          </div>
          <h4 class="font-extrabold text-slate-900 text-base leading-snug">${t.name}</h4>
          <p class="text-[11px] text-slate-400 mt-0.5">Created: ${t.created_at || 'Registered'}</p>
        </div>

        <!-- System Stats -->
        <div class="grid grid-cols-2 gap-2 p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs">
          <div>
            <span class="text-[10px] font-bold text-slate-400 block uppercase">Total Bills</span>
            <span class="font-extrabold text-slate-800 text-sm">${t.total_sales_count || 0}</span>
          </div>
          <div>
            <span class="text-[10px] font-bold text-slate-400 block uppercase">Total Sales</span>
            <span class="font-extrabold text-indigo-700 text-sm">Rs. ${Math.round(t.total_revenue || 0)}</span>
          </div>
        </div>

        <!-- Actions -->
        <div class="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
          <button onclick="setSystemForThisPC('${t.name.replace(/'/g, "\\'")}')" class="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg text-xs font-bold transition">
            Use on this PC
          </button>
          <button onclick="removeTerminal(${t.id}, '${t.name.replace(/'/g, "\\'")}')" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg text-xs font-bold transition">
            Remove
          </button>
        </div>
      </div>
    `;
  }).join('');
}

function setSystemForThisPC(name) {
  changeActiveTerminal(name);
  const select = document.getElementById('active-terminal-select');
  if (select) select.value = name;
  renderTerminalsView();
  alert(`This computer is now set as: "${name}". All sales from this PC will be tagged with this name.`);
}

function openAddTerminalModal() {
  document.getElementById('modal-terminal-title').innerText = 'Add New Counter / System';
  document.getElementById('terminal-edit-id').value = '';
  document.getElementById('terminal-name-input').value = `Counter ${state.terminals.length + 1} - Shop Station`;
  document.getElementById('modal-terminal').classList.remove('hidden');
}

function closeTerminalModal() {
  document.getElementById('modal-terminal').classList.add('hidden');
}

async function handleTerminalSubmit(e) {
  e.preventDefault();
  const name = document.getElementById('terminal-name-input').value.trim();
  if (!name) return;

  try {
    const res = await fetch('/api/terminals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    const result = await res.json();
    if (res.ok && result.success) {
      playSound('beep');
      closeTerminalModal();
      await loadTerminals();
    } else {
      alert(result.error || 'Failed to add system');
    }
  } catch (err) {
    alert('Connection error');
  }
}

async function removeTerminal(id, name) {
  if (state.terminals.length <= 1) {
    alert('At least one counter station must remain registered.');
    return;
  }
  if (!confirm(`Are you sure you want to remove "${name}" from connected systems?`)) return;

  try {
    const res = await fetch(`/api/terminals/${id}`, { method: 'DELETE' });
    const result = await res.json();
    if (res.ok && result.success) {
      playSound('beep');
      await loadTerminals();
    } else {
      alert(result.error || 'Failed to remove');
    }
  } catch (err) {
    alert('Connection error');
  }
}

// ================= WELCOME MODAL & PROMOTION =================
function openWelcomeModal() {
  const modal = document.getElementById('modal-welcome');
  if (modal) modal.classList.remove('hidden');
}

function closeWelcomeModal() {
  const modal = document.getElementById('modal-welcome');
  if (modal) modal.classList.add('hidden');
}

// ================= CHANGE ADMIN PIN =================
function openChangePinModal() {
  document.getElementById('current-pin-input').value = '';
  document.getElementById('new-pin-input').value = '';
  document.getElementById('confirm-pin-input').value = '';
  const err = document.getElementById('change-pin-error');
  if (err) err.classList.add('hidden');
  document.getElementById('modal-change-pin').classList.remove('hidden');
}

function closeChangePinModal() {
  document.getElementById('modal-change-pin').classList.add('hidden');
}

async function handleChangePinSubmit(e) {
  e.preventDefault();
  const currentPin = document.getElementById('current-pin-input').value.trim();
  const newPin = document.getElementById('new-pin-input').value.trim();
  const confirmPin = document.getElementById('confirm-pin-input').value.trim();
  const err = document.getElementById('change-pin-error');

  if (newPin !== confirmPin) {
    err.innerText = 'New PIN and Confirm PIN do not match!';
    err.classList.remove('hidden');
    return;
  }

  if (newPin.length < 4) {
    err.innerText = 'New PIN must be at least 4 digits!';
    err.classList.remove('hidden');
    return;
  }

  try {
    const res = await fetch('/api/admin/change_pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ current_pin: currentPin, new_pin: newPin })
    });
    const result = await res.json();

    if (res.ok && result.success) {
      playSound('success');
      alert('Success! Admin PIN has been changed successfully. Please remember your new PIN.');
      closeChangePinModal();
    } else {
      err.innerText = result.error || 'Failed to update PIN';
      err.classList.remove('hidden');
    }
  } catch (err) {
    alert('Network error while updating PIN');
  }
}

// ================= LICENSE, KILL-SWITCH & AUTO-UPDATER =================
state.license = {
  status: 'ACTIVE',
  lock_message: '',
  update_available: false,
  latest_version: '1.0.0',
  app_version: '1.0.0'
};

async function fetchLicenseStatus() {
  try {
    const res = await fetch('/api/license/status');
    const data = await res.json();
    state.license = data;
    applyLicenseState(data);
  } catch (err) {
    console.warn('License status check failed:', err);
  }
}

function applyLicenseState(data) {
  if (!data) return;
  const overlay = document.getElementById('license-lock-overlay');
  const lockMsg = document.getElementById('lock-screen-message');
  const clientId = document.getElementById('lock-client-id');
  const updatePill = document.getElementById('btn-update-available-pill');

  if (clientId && data.client_id) {
    clientId.innerText = data.client_id;
  }

  // Handle Remote Kill-Switch / Lock State
  if (data.status === 'LOCKED' || data.status === 'EXPIRED') {
    if (lockMsg && data.lock_message) {
      lockMsg.innerText = data.lock_message;
    }
    if (overlay) {
      overlay.classList.remove('hidden');
    }
  } else {
    if (overlay) {
      overlay.classList.add('hidden');
    }
  }

  // Handle Auto Update Availability Pill
  if (updatePill) {
    if (data.update_available) {
      updatePill.classList.remove('hidden');
      updatePill.classList.add('flex');
    } else {
      updatePill.classList.add('hidden');
      updatePill.classList.remove('flex');
    }
  }
}

async function recheckLicenseLive() {
  const btn = document.getElementById('btn-recheck-license');
  const feedback = document.getElementById('unlock-feedback');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span>⏳ Checking online license status...</span>';
  }
  if (feedback) feedback.classList.add('hidden');
  
  try {
    const res = await fetch('/api/license/check', { method: 'POST' });
    const result = await res.json();
    const st = result.state || {};
    state.license = st;
    applyLicenseState(st);
    
    if (st.status === 'ACTIVE') {
      playSound('success');
      alert('✅ License Verified & Activated! System unlocked.');
    } else {
      playSound('error');
      if (feedback) {
        feedback.innerText = st.lock_message || 'License is currently SUSPENDED by developer.';
        feedback.classList.remove('hidden');
      }
    }
  } catch (err) {
    alert('Could not connect to verification server. Please ensure internet is connected.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span>🔄 Re-check Online Status (After Payment)</span>';
    }
  }
}

async function submitEmergencyUnlock() {
  const input = document.getElementById('emergency-unlock-key');
  const feedback = document.getElementById('unlock-feedback');
  const key = input ? input.value.trim() : '';
  if (!key) {
    alert('Please enter an activation key.');
    return;
  }

  try {
    const res = await fetch('/api/license/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key })
    });
    const result = await res.json();
    if (result.success) {
      playSound('success');
      alert('🎉 ' + result.message);
      state.license = result.state;
      applyLicenseState(result.state);
      if (feedback) feedback.classList.add('hidden');
      if (input) input.value = '';
    } else {
      playSound('error');
      if (feedback) {
        feedback.innerText = result.message || 'Invalid activation key.';
        feedback.classList.remove('hidden');
      }
    }
  } catch (err) {
    alert('Error submitting unlock key.');
  }
}

function openUpdateModal() {
  const modal = document.getElementById('modal-app-update');
  if (!modal) return;
  const l = state.license || {};
  const currEl = document.getElementById('update-curr-ver');
  const newEl = document.getElementById('update-new-ver');
  const notesEl = document.getElementById('update-release-notes');

  if (currEl) currEl.innerText = `v${l.app_version || '1.0.0'}`;
  if (newEl) newEl.innerText = `v${l.latest_version || '1.0.1'}`;
  if (notesEl && l.release_notes) notesEl.innerText = l.release_notes;

  modal.classList.remove('hidden');
}

function closeUpdateModal() {
  const modal = document.getElementById('modal-app-update');
  if (modal) modal.classList.add('hidden');
}

async function applySoftwareUpdate() {
  const btn = document.getElementById('btn-apply-update');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span>⏳ Downloading & Installing Update...</span>';
  }

  try {
    const res = await fetch('/api/license/update/apply', { method: 'POST' });
    const result = await res.json();
    if (result.success) {
      playSound('success');
      if (btn) btn.innerHTML = '<span>🔄 Restarting POS Server... Please wait</span>';
      // Wait for auto-restarted server to come back online
      for (let i = 0; i < 16; i++) {
        await new Promise(r => setTimeout(r, 800));
        try {
          const ping = await fetch('/api/system/info', { cache: 'no-store' });
          if (ping.ok) break;
        } catch (e) {}
      }
      alert('🎉 ' + result.message + '\n\nSystem updated & restarted successfully!');
      closeUpdateModal();
      location.reload();
    } else {
      playSound('error');
      alert('Update failed: ' + result.message);
    }
  } catch (err) {
    alert('Error applying update: ' + err);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span>⬇️ Download & Install Update</span>';
    }
  }
}

