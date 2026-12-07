import sqlite3
import os
import sys
from datetime import datetime

if getattr(sys, 'frozen', False):
    BASE_DIR = os.path.dirname(os.path.abspath(sys.executable))
else:
    BASE_DIR = os.path.dirname(os.path.abspath(__file__))

DB_FILE = os.path.join(BASE_DIR, "ideal_studio.db")

def get_db():
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn

def init_db():
    conn = get_db()
    cursor = conn.cursor()

    # 1. Items / Inventory Table
    cursor.execute('''
    CREATE TABLE IF NOT EXISTS items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sku TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        category TEXT DEFAULT 'General',
        cost_price REAL DEFAULT 0.0,
        sell_price REAL NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 0,
        min_stock INTEGER DEFAULT 5,
        unit TEXT DEFAULT 'Pcs',
        date_added TEXT NOT NULL,
        notes TEXT,
        is_active INTEGER DEFAULT 1
    )
    ''')

    # 2. Sales / Invoices Table
    cursor.execute('''
    CREATE TABLE IF NOT EXISTS sales (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_no TEXT UNIQUE NOT NULL,
        subtotal REAL NOT NULL,
        discount REAL DEFAULT 0.0,
        total_amount REAL NOT NULL,
        total_cost REAL DEFAULT 0.0,
        total_profit REAL DEFAULT 0.0,
        payment_method TEXT DEFAULT 'Cash',
        amount_received REAL DEFAULT 0.0,
        change_returned REAL DEFAULT 0.0,
        customer_name TEXT DEFAULT 'Walk-in Customer',
        customer_phone TEXT DEFAULT '',
        cashier_name TEXT DEFAULT 'Shop Keeper',
        terminal_name TEXT DEFAULT 'Counter 1 - Main System',
        notes TEXT,
        created_at TEXT NOT NULL
    )
    ''')

    # Safely ensure terminal_name & system_pc_name columns exist if upgraded from previous db
    try:
        cursor.execute("ALTER TABLE sales ADD COLUMN terminal_name TEXT DEFAULT 'Counter 1 - Main System'")
    except Exception:
        pass
    try:
        cursor.execute("ALTER TABLE sales ADD COLUMN system_pc_name TEXT DEFAULT ''")
    except Exception:
        pass

    # 3. Sale Items Table
    cursor.execute('''
    CREATE TABLE IF NOT EXISTS sale_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_id INTEGER NOT NULL,
        item_id INTEGER,
        item_sku TEXT,
        item_name TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        unit_price REAL NOT NULL,
        unit_cost REAL DEFAULT 0.0,
        subtotal REAL NOT NULL,
        FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
        FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE SET NULL
    )
    ''')

    # 4. Terminals / Systems Table (Admin controls connected counter PCs)
    cursor.execute('''
    CREATE TABLE IF NOT EXISTS terminals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        code TEXT UNIQUE,
        is_active INTEGER DEFAULT 1,
        created_at TEXT NOT NULL
    )
    ''')

    # 5. Settings Table
    cursor.execute('''
    CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT
    )
    ''')

    # Insert default settings if not exists
    default_settings = {
        'store_name': 'Ideal Studio',
        'store_phone': '03445044064',
        'store_address': 'Ideal Studio, Main Market',
        'currency': 'Rs.',
        'receipt_footer': 'Thank you for choosing Ideal Studio! Visit again.',
        'admin_pin': '1234',
        'low_stock_threshold': '5'
    }

    for key, val in default_settings.items():
        cursor.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (key, val))

    # Upgrade default placeholder phone to official shop mobile number if unchanged
    cursor.execute("UPDATE settings SET value = '03445044064' WHERE key = 'store_phone' AND (value IS NULL OR value = '' OR value = '0300-0000000')")

    # Insert default terminals if none exist
    cursor.execute("SELECT COUNT(*) FROM terminals")
    if cursor.fetchone()[0] == 0:
        now_str = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
        default_terminals = [
            ('Counter 1 - Main System', 'PC-1', 1, now_str),
            ('Counter 2 - Shop Counter', 'PC-2', 1, now_str),
            ('Counter 3 - Studio Station', 'PC-3', 1, now_str)
        ]
        cursor.executemany("INSERT INTO terminals (name, code, is_active, created_at) VALUES (?, ?, ?, ?)", default_terminals)

    # Check if we should insert a couple of sample items for initial testing if empty
    cursor.execute("SELECT COUNT(*) FROM items")
    if cursor.fetchone()[0] == 0:
        sample_items = [
            ('IS-1001', 'Passport Size Photos (8 Pcs)', 'Photography', 100.0, 300.0, 50, 10, 'Set', datetime.now().strftime('%Y-%m-%d'), 'Glossy finish'),
            ('IS-1002', 'Wooden Photo Frame 8x10', 'Frames', 350.0, 750.0, 20, 3, 'Pcs', datetime.now().strftime('%Y-%m-%d'), 'Brown wooden frame'),
            ('IS-1003', 'Photo Mug Printing', 'Custom Gifts', 250.0, 600.0, 15, 5, 'Pcs', datetime.now().strftime('%Y-%m-%d'), 'Ceramic white mug'),
            ('IS-1004', 'Studio Portrait Shoot', 'Services', 200.0, 1500.0, 999, 5, 'Session', datetime.now().strftime('%Y-%m-%d'), 'Indoor studio photography'),
            ('IS-1005', 'Glass Photo Frame 5x7', 'Frames', 180.0, 450.0, 30, 5, 'Pcs', datetime.now().strftime('%Y-%m-%d'), 'Crystal glass border')
        ]
        cursor.executemany('''
        INSERT INTO items (sku, name, category, cost_price, sell_price, quantity, min_stock, unit, date_added, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ''', sample_items)

    conn.commit()
    conn.close()

if __name__ == '__main__':
    init_db()
    print("Database initialized successfully.")
