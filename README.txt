================================================================================
                    IDEAL STUDIO - POS & INVENTORY SYSTEM
                          Powered by AK Nexus
                         Helpline: 0332-5436545
================================================================================

Welcome to the Ideal Studio Point of Sale (POS) and Inventory Management System.

This distribution package includes the standalone Windows Setup executable and
the official User Manual.

--------------------------------------------------------------------------------
1. HOW TO INSTALL ON CLIENT COMPUTERS (SETUP.EXE)
--------------------------------------------------------------------------------
- Double-click "Setup.exe" to launch the Windows Setup Wizard.
- Select the appropriate role for the target computer:

  [1] MAIN SYSTEM (Server & Admin Counter)
      * Choose this option for the primary computer in the shop.
      * Files install automatically into "C:\Ideal Studio POS".
      * Central SQLite database and silent background engine are configured.
      * Windows Firewall Port 5000 opens automatically for local network sync.
      * Creates the desktop shortcut: "Ideal Studio POS".

  [2] SHOP KEEPER SYSTEM (Counter Stations 2 or 3)
      * Choose this option for secondary cashier computers, laptops, or tablets.
      * Setup prompts for the Main System IP address (e.g., 192.168.18.116).
      * No server or database installation needed on secondary machines.
      * Creates a standalone desktop web-app shortcut: "Ideal Studio POS (Counter)".

--------------------------------------------------------------------------------
2. ADDING INVENTORY WITH BARCODE / QR SCANNER:
--------------------------------------------------------------------------------
- Open the Admin Panel and navigate to the "Stock & Inventory" tab.
- Click "Add New Product".
- Use a handheld USB barcode scanner directly, or click "Scan Barcode" to scan
  via webcam or mobile camera.
- If a scanned barcode already exists, the software automatically loads its details
  for instant restocking.
- If an item does not have a barcode, click "Auto" to generate a unique code (e.g., IS-1006).

--------------------------------------------------------------------------------
3. SALES BILLING & TINY QR STICKERS:
--------------------------------------------------------------------------------
- Generate ultra-compact QR stickers for photo prints, frames, and custom gifts.
- Use "Print All Stickers Sheet" to format all inventory items on an A4 / label sheet.
- Cashiers scan stickers or select products on the Sales Counter.
- Available inventory decreases automatically with every completed transaction.
- 58mm / 80mm thermal receipts print with full itemized breakdown.

--------------------------------------------------------------------------------
4. MULTI-PC REAL-TIME SYNC (ZERO SERVER FEES):
--------------------------------------------------------------------------------
- Connect all computers to the same local Wi-Fi router.
- Open the POS web address on secondary machines:
    http://<MAIN_PC_IP>:5000 (e.g., http://192.168.18.116:5000)
- All sales, stock changes, and financial reports synchronize in real time.
- Default Admin PIN: 1234 (Can be changed anytime via "Change PIN" in the header).

--------------------------------------------------------------------------------
5. TECHNICAL SUPPORT & CUSTOM SOFTWARE:
--------------------------------------------------------------------------------
- Need custom POS software, inventory trackers, or mobile applications?
  Powered by AK Nexus
  Call / WhatsApp: 0332-5436545

================================================================================
