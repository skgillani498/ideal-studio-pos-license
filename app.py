import sys
import os

# Ensure valid stdout/stderr streams when running under PyInstaller --noconsole
if sys.stdout is None:
    sys.stdout = open(os.devnull, 'w', encoding='utf-8')
if sys.stderr is None:
    sys.stderr = open(os.devnull, 'w', encoding='utf-8')

import io
import socket
import sqlite3
from datetime import datetime, date, timedelta
from flask import Flask, render_template, request, jsonify, send_file, Response, session
import qrcode
from qrcode.image.pil import PilImage

from database import get_db, init_db
import threading
import license_manager

if getattr(sys, 'frozen', False):
    BASE_DIR = os.path.dirname(os.path.abspath(sys.executable))
else:
    BASE_DIR = os.path.dirname(os.path.abspath(__file__))

app = Flask(__name__, 
            template_folder=os.path.join(BASE_DIR, 'templates'),
            static_folder=os.path.join(BASE_DIR, 'static'))
app.config['SECRET_KEY'] = 'ideal-studio-pos-secret-2026'

try:
    init_db()
    license_manager.init_license_table()
    threading.Thread(target=license_manager.check_remote_license, daemon=True).start()
except Exception as e:
    import traceback
    with open(os.path.join(BASE_DIR, 'startup_error.log'), 'w') as f:
        f.write(traceback.format_exc())

@app.before_request
def check_license_middleware():
    """Security Guard: Blocks POS functions if remote kill-switch is active or license expired."""
    allowed_prefixes = ('/static/', '/api/system/info', '/api/license/', '/manual.pdf')
    if request.path == '/' or any(request.path.startswith(p) for p in allowed_prefixes):
        return None
    
    state = license_manager.get_license_state()
    if state.get('status') != 'ACTIVE':
        return jsonify({
            'locked': True,
            'status': state.get('status'),
            'message': state.get('lock_message', 'System License Suspended: Payment clearance required. Contact 0332-5436545.')
        }), 403

# ----------------- LICENSE & AUTO-UPDATE APIS -----------------
@app.route('/api/license/status', methods=['GET'])
def api_license_status():
    return jsonify(license_manager.get_license_state())

@app.route('/api/license/check', methods=['POST'])
def api_license_check():
    success, result = license_manager.check_remote_license()
    return jsonify({'success': success, 'data': result, 'state': license_manager.get_license_state()})

@app.route('/api/license/unlock', methods=['POST'])
def api_license_unlock():
    data = request.get_json() or {}
    key = data.get('key', '')
    success, msg = license_manager.unlock_with_emergency_key(key)
    return jsonify({'success': success, 'message': msg, 'state': license_manager.get_license_state()})

@app.route('/api/license/update/apply', methods=['POST'])
def api_license_update_apply():
    state = license_manager.get_license_state()
    update_url = state.get('update_url')
    if not update_url:
        return jsonify({'success': False, 'message': 'No update URL found in latest version manifest.'}), 400
    success, msg = license_manager.apply_auto_update(update_url)
    if success:
        def _delayed_restart():
            import subprocess
            import time as _t
            _t.sleep(0.8)
            pythonw = os.path.join(BASE_DIR, 'python_runtime', 'pythonw.exe')
            exe_path = pythonw if os.path.exists(pythonw) else sys.executable
            app_script = os.path.join(BASE_DIR, 'app.py')
            cmd = (
                f'ping 127.0.0.1 -n 2 >nul & '
                f'start "" /b "{exe_path}" "{app_script}"'
            )
            creationflags = 0x08000000 | 0x00000008  # CREATE_NO_WINDOW | DETACHED_PROCESS
            try:
                subprocess.Popen(
                    ['cmd.exe', '/c', cmd],
                    cwd=BASE_DIR,
                    creationflags=creationflags,
                    close_fds=True
                )
            except Exception:
                pass
            _t.sleep(0.3)
            os._exit(0)

        threading.Thread(target=_delayed_restart, daemon=True).start()
    return jsonify({'success': success, 'message': msg, 'restarting': success, 'state': license_manager.get_license_state()})

@app.route('/api/license/config', methods=['POST'])
def api_license_config():
    data = request.get_json() or {}
    license_url = data.get('license_url')
    client_id = data.get('client_id')
    conn = sqlite3.connect(license_manager.DB_PATH)
    cursor = conn.cursor()
    if license_url:
        cursor.execute("UPDATE system_license SET license_url = ? WHERE id = 1", (license_url.strip(),))
    if client_id:
        cursor.execute("UPDATE system_license SET client_id = ? WHERE id = 1", (client_id.strip(),))
    conn.commit()
    conn.close()
    return jsonify({'success': True, 'state': license_manager.get_license_state()})

def get_local_ip():
    """Detects local LAN IP of the host machine."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        # Doesn't have to be reachable; just triggers local interface selection
        s.connect(('10.255.255.255', 1))
        ip = s.getsockname()[0]
    except Exception:
        try:
            ip = socket.gethostbyname(socket.gethostname())
        except Exception:
            ip = '127.0.0.1'
    finally:
        s.close()
    return ip

SERVER_HOSTNAME = socket.gethostname()
_client_hostnames = {}
_hostname_lock = threading.Lock()

def _resolve_hostname_bg(ip):
    try:
        name = socket.gethostbyaddr(ip)[0].split('.')[0]
    except Exception:
        name = ip
    with _hostname_lock:
        _client_hostnames[ip] = name

def get_client_pc_name(remote_addr, local_ip=None):
    """Returns (pc_name, is_main_pc) without blocking request latency."""
    if not remote_addr or remote_addr in ('127.0.0.1', '::1', 'localhost'):
        return SERVER_HOSTNAME, True
    if local_ip is None:
        local_ip = get_local_ip()
    if remote_addr == local_ip:
        return SERVER_HOSTNAME, True
    with _hostname_lock:
        cached = _client_hostnames.get(remote_addr)
    if cached:
        return cached, False
    threading.Thread(target=_resolve_hostname_bg, args=(remote_addr,), daemon=True).start()
    return remote_addr, False

def is_admin():
    """Returns True if the current browser session has verified the Admin PIN."""
    return bool(session.get('is_admin', False))

# ----------------- PAGE ROUTES -----------------
@app.route('/')
def index():
    return render_template('index.html')

@app.route('/manual.pdf')
def download_manual():
    pdf_path = os.path.join(BASE_DIR, "Ideal_Studio_POS_User_Manual.pdf")
    if os.path.exists(pdf_path):
        return send_file(pdf_path, mimetype='application/pdf', as_attachment=False)
    return "User manual not found", 404

# ----------------- SYSTEM & INFO APIS -----------------
@app.route('/api/system/info', methods=['GET'])
def system_info():
    local_ip = get_local_ip()
    port = 5000
    client_pc_name, is_main_pc = get_client_pc_name(request.remote_addr, local_ip)
    return jsonify({
        'hostname': SERVER_HOSTNAME,
        'client_pc_name': client_pc_name,
        'client_ip': request.remote_addr,
        'is_main_pc': is_main_pc,
        'is_admin': is_admin(),
        'local_ip': local_ip,
        'port': port,
        'network_url': f"http://{local_ip}:{port}",
        'server_time': datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    })

# ----------------- QR & BARCODE GENERATORS -----------------
@app.route('/api/qr/<code>', methods=['GET'])
def generate_qr(code):
    """Generates a high-contrast small QR code image for printing or saving."""
    # Box size 6 with border 1 makes a sharp, compact QR code
    qr = qrcode.QRCode(
        version=1,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=8,
        border=1,
    )
    qr.add_data(code)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    
    img_io = io.BytesIO()
    img.save(img_io, 'PNG')
    img_io.seek(0)
    return send_file(img_io, mimetype='image/png', download_name=f"QR_{code}.png")

@app.route('/api/barcode/<code>', methods=['GET'])
def generate_barcode(code):
    """Generates a sharp 1D Code 128 barcode image for handheld barcode guns."""
    try:
        import barcode
        from barcode.writer import ImageWriter
        code128 = barcode.get('code128', str(code).strip(), writer=ImageWriter())
        img_io = io.BytesIO()
        code128.write(img_io, options={'write_text': True, 'font_size': 11, 'text_distance': 3, 'quiet_zone': 2})
        img_io.seek(0)
        return send_file(img_io, mimetype='image/png', download_name=f"Barcode_{code}.png")
    except Exception as e:
        return jsonify({'error': str(e)}), 400

# ----------------- AUTHENTICATION (ADMIN PIN) -----------------
@app.route('/api/auth/verify_pin', methods=['POST'])
def verify_pin():
    data = request.get_json() or {}
    pin = str(data.get('pin', '')).strip()
    
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT value FROM settings WHERE key = 'admin_pin'")
    row = cursor.fetchone()
    conn.close()
    
    actual_pin = row['value'] if row else '1234'
    if pin == actual_pin:
        session['is_admin'] = True
        return jsonify({'success': True, 'message': 'PIN verified', 'is_admin': True})
    else:
        return jsonify({'success': False, 'message': 'Incorrect Admin PIN'}), 401

@app.route('/api/auth/lock', methods=['POST'])
def lock_admin():
    session.pop('is_admin', None)
    return jsonify({'success': True, 'is_admin': False})

@app.route('/api/auth/status', methods=['GET'])
def auth_status():
    return jsonify({'is_admin': is_admin()})

@app.route('/api/admin/change_pin', methods=['POST'])
def change_admin_pin():
    data = request.get_json() or {}
    current_pin = str(data.get('current_pin', '')).strip()
    new_pin = str(data.get('new_pin', '')).strip()
    
    if not new_pin or len(new_pin) < 4:
        return jsonify({'error': 'New PIN must be at least 4 digits'}), 400
        
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT value FROM settings WHERE key = 'admin_pin'")
    row = cursor.fetchone()
    actual_pin = row['value'] if row else '1234'
    
    if current_pin != actual_pin:
        conn.close()
        return jsonify({'error': 'Current Admin PIN is incorrect'}), 401
        
    cursor.execute("INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_pin', ?)", (new_pin,))
    conn.commit()
    conn.close()
    return jsonify({'success': True, 'message': 'Admin PIN updated successfully!'})

# ----------------- CONNECTED SYSTEMS / TERMINALS APIS -----------------
@app.route('/api/terminals', methods=['GET'])
def get_terminals():
    conn = get_db()
    cursor = conn.cursor()
    
    cursor.execute('''
    SELECT t.*, 
           COUNT(s.id) as total_sales_count, 
           COALESCE(SUM(s.total_amount), 0) as total_revenue
    FROM terminals t
    LEFT JOIN sales s ON t.name = s.terminal_name
    WHERE t.is_active = 1
    GROUP BY t.id
    ORDER BY t.id ASC
    ''')
    terminals = [dict(r) for r in cursor.fetchall()]
    conn.close()
    return jsonify({'terminals': terminals})

@app.route('/api/terminals', methods=['POST'])
def add_terminal():
    if not is_admin():
        return jsonify({'error': 'Admin PIN required'}), 403
    data = request.get_json() or {}
    name = data.get('name', '').strip()
    
    if not name:
        return jsonify({'error': 'System / Terminal name is required'}), 400
        
    conn = get_db()
    cursor = conn.cursor()
    
    # Check duplicate
    cursor.execute("SELECT id FROM terminals WHERE name = ? AND is_active = 1", (name,))
    if cursor.fetchone():
        conn.close()
        return jsonify({'error': f'A system with name "{name}" already exists'}), 400
        
    code = f"PC-{datetime.now().strftime('%M%S')}"
    created_at = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    
    cursor.execute("INSERT INTO terminals (name, code, is_active, created_at) VALUES (?, ?, 1, ?)", (name, code, created_at))
    conn.commit()
    new_id = cursor.lastrowid
    conn.close()
    
    return jsonify({'success': True, 'id': new_id, 'name': name, 'message': f'System "{name}" registered successfully!'})

@app.route('/api/terminals/<int:term_id>', methods=['DELETE'])
def remove_terminal(term_id):
    if not is_admin():
        return jsonify({'error': 'Admin PIN required'}), 403
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("UPDATE terminals SET is_active = 0 WHERE id = ?", (term_id,))
    conn.commit()
    conn.close()
    return jsonify({'success': True, 'message': 'System / Counter removed successfully'})

@app.route('/api/terminals/<int:term_id>', methods=['PUT'])
def rename_terminal(term_id):
    if not is_admin():
        return jsonify({'error': 'Admin PIN required'}), 403
    data = request.get_json() or {}
    new_name = data.get('name', '').strip()
    if not new_name:
        return jsonify({'error': 'Name is required'}), 400
        
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("UPDATE terminals SET name = ? WHERE id = ?", (new_name, term_id))
    conn.commit()
    conn.close()
    return jsonify({'success': True, 'message': 'System renamed successfully'})

# ----------------- INVENTORY (ITEMS) APIS -----------------
@app.route('/api/items', methods=['GET'])
def get_items():
    search = request.args.get('search', '').strip()
    category = request.args.get('category', '').strip()
    low_stock = request.args.get('low_stock', '').lower() == 'true'
    
    conn = get_db()
    cursor = conn.cursor()
    
    query = "SELECT * FROM items WHERE is_active = 1"
    params = []
    
    if search:
        query += " AND (name LIKE ? OR sku LIKE ? OR category LIKE ?)"
        wildcard = f"%{search}%"
        params.extend([wildcard, wildcard, wildcard])
        
    if category and category != 'All':
        query += " AND category = ?"
        params.append(category)
        
    if low_stock:
        query += " AND quantity <= min_stock"
        
    query += " ORDER BY name ASC"
    cursor.execute(query, params)
    rows = cursor.fetchall()
    
    # Get all distinct categories
    cursor.execute("SELECT DISTINCT category FROM items WHERE is_active = 1 ORDER BY category ASC")
    categories = [r['category'] for r in cursor.fetchall() if r['category']]
    
    conn.close()
    
    items = [dict(row) for row in rows]
    if not is_admin():
        for it in items:
            it.pop('cost_price', None)
    return jsonify({
        'items': items,
        'categories': categories,
        'count': len(items)
    })

@app.route('/api/items/<code>', methods=['GET'])
def get_item_by_code(code):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM items WHERE (sku = ? OR id = ?) AND is_active = 1", (code, code))
    row = cursor.fetchone()
    conn.close()
    
    if row:
        item = dict(row)
        if not is_admin():
            item.pop('cost_price', None)
        return jsonify(item)
    return jsonify({'error': 'Item not found'}), 404

@app.route('/api/items', methods=['POST'])
def add_item():
    if not is_admin():
        return jsonify({'error': 'Admin PIN required'}), 403
    data = request.get_json() or {}
    name = data.get('name', '').strip()
    sku = data.get('sku', '').strip()
    category = data.get('category', 'General').strip() or 'General'
    cost_price = float(data.get('cost_price', 0.0) or 0.0)
    sell_price = float(data.get('sell_price', 0.0) or 0.0)
    quantity = int(data.get('quantity', 0) or 0)
    min_stock = int(data.get('min_stock', 5) or 5)
    unit = data.get('unit', 'Pcs').strip() or 'Pcs'
    notes = data.get('notes', '').strip()
    date_added = data.get('date_added', datetime.now().strftime('%Y-%m-%d'))
    
    if not name:
        return jsonify({'error': 'Item name is required'}), 400
    if sell_price < 0:
        return jsonify({'error': 'Selling price cannot be negative'}), 400
        
    conn = get_db()
    cursor = conn.cursor()
    
    # Generate SKU if empty
    if not sku:
        cursor.execute("SELECT MAX(id) FROM items")
        max_id = cursor.fetchone()[0] or 1000
        sku = f"IS-{max_id + 1}"
    else:
        # Check if SKU exists
        cursor.execute("SELECT id FROM items WHERE sku = ? AND is_active = 1", (sku,))
        if cursor.fetchone():
            conn.close()
            return jsonify({'error': f'Item with Code/SKU "{sku}" already exists'}), 400
            
    cursor.execute('''
    INSERT INTO items (sku, name, category, cost_price, sell_price, quantity, min_stock, unit, date_added, notes, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    ''', (sku, name, category, cost_price, sell_price, quantity, min_stock, unit, date_added, notes))
    
    new_id = cursor.lastrowid
    conn.commit()
    
    cursor.execute("SELECT * FROM items WHERE id = ?", (new_id,))
    new_item = dict(cursor.fetchone())
    conn.close()
    
    return jsonify({'success': True, 'item': new_item, 'message': 'Item added successfully'})

@app.route('/api/items/<int:item_id>', methods=['PUT'])
def update_item(item_id):
    if not is_admin():
        return jsonify({'error': 'Admin PIN required'}), 403
    data = request.get_json() or {}
    name = data.get('name', '').strip()
    category = data.get('category', 'General').strip() or 'General'
    cost_price = float(data.get('cost_price', 0.0) or 0.0)
    sell_price = float(data.get('sell_price', 0.0) or 0.0)
    quantity = int(data.get('quantity', 0) or 0)
    min_stock = int(data.get('min_stock', 5) or 5)
    unit = data.get('unit', 'Pcs').strip() or 'Pcs'
    notes = data.get('notes', '').strip()
    
    if not name:
        return jsonify({'error': 'Item name is required'}), 400
        
    conn = get_db()
    cursor = conn.cursor()
    
    cursor.execute('''
    UPDATE items 
    SET name = ?, category = ?, cost_price = ?, sell_price = ?, quantity = ?, min_stock = ?, unit = ?, notes = ?
    WHERE id = ? AND is_active = 1
    ''', (name, category, cost_price, sell_price, quantity, min_stock, unit, notes, item_id))
    
    conn.commit()
    
    cursor.execute("SELECT * FROM items WHERE id = ?", (item_id,))
    updated_item = cursor.fetchone()
    conn.close()
    
    if not updated_item:
        return jsonify({'error': 'Item not found'}), 404
        
    return jsonify({'success': True, 'item': dict(updated_item), 'message': 'Item updated successfully'})

@app.route('/api/items/<int:item_id>', methods=['DELETE'])
def delete_item(item_id):
    if not is_admin():
        return jsonify({'error': 'Admin PIN required'}), 403
    conn = get_db()
    cursor = conn.cursor()
    # Soft delete to preserve historical invoice records
    cursor.execute("UPDATE items SET is_active = 0 WHERE id = ?", (item_id,))
    conn.commit()
    conn.close()
    return jsonify({'success': True, 'message': 'Item removed from inventory'})

# ----------------- SALES & BILLING APIS -----------------
@app.route('/api/sales', methods=['POST'])
def create_sale():
    data = request.get_json() or {}
    items_data = data.get('items', [])
    discount = float(data.get('discount', 0.0) or 0.0)
    payment_method = data.get('payment_method', 'Cash')
    amount_received = float(data.get('amount_received', 0.0) or 0.0)
    customer_name = data.get('customer_name', 'Walk-in Customer').strip() or 'Walk-in Customer'
    customer_phone = data.get('customer_phone', '').strip()
    cashier_name = data.get('cashier_name', 'Shop Keeper').strip() or 'Shop Keeper'
    terminal_name = data.get('terminal_name', 'Counter 1 - Main System').strip() or 'Counter 1 - Main System'
    system_pc_name, _ = get_client_pc_name(request.remote_addr)
    notes = data.get('notes', '').strip()
    
    if not items_data:
        return jsonify({'error': 'Cart is empty. Add at least one item.'}), 400
        
    conn = get_db()
    cursor = conn.cursor()
    
    try:
        # 1. Verify stock and calculate totals
        subtotal = 0.0
        total_cost = 0.0
        validated_items = []
        
        for cart_item in items_data:
            item_id = cart_item.get('item_id')
            sku = cart_item.get('sku')
            qty_to_buy = int(cart_item.get('quantity', 1))
            
            if qty_to_buy <= 0:
                continue
                
            cursor.execute("SELECT * FROM items WHERE id = ? AND is_active = 1", (item_id,))
            db_item = cursor.fetchone()
            
            if not db_item:
                conn.rollback()
                conn.close()
                return jsonify({'error': f"Item ID {item_id} does not exist in inventory"}), 400
                
            if db_item['quantity'] < qty_to_buy:
                conn.rollback()
                conn.close()
                return jsonify({
                    'error': f"Insufficient stock for '{db_item['name']}'. Available: {db_item['quantity']}, Requested: {qty_to_buy}"
                }), 400
                
            item_price = float(db_item['sell_price'])
            item_cost = float(db_item['cost_price'])
            line_total = item_price * qty_to_buy
            line_cost = item_cost * qty_to_buy
            
            subtotal += line_total
            total_cost += line_cost
            
            validated_items.append({
                'item_id': db_item['id'],
                'sku': db_item['sku'],
                'name': db_item['name'],
                'unit_price': item_price,
                'unit_cost': item_cost,
                'quantity': qty_to_buy,
                'subtotal': line_total
            })
            
        if not validated_items:
            conn.rollback()
            conn.close()
            return jsonify({'error': 'No valid items in sale'}), 400
            
        total_amount = max(0.0, subtotal - discount)
        total_profit = max(0.0, total_amount - total_cost)
        
        if amount_received == 0.0 and payment_method == 'Cash':
            amount_received = total_amount
            
        change_returned = max(0.0, amount_received - total_amount) if payment_method == 'Cash' else 0.0
        
        # 2. Generate unique invoice number
        now = datetime.now()
        date_str = now.strftime('%Y%m%d')
        cursor.execute("SELECT COUNT(*) FROM sales WHERE invoice_no LIKE ?", (f"INV-{date_str}%",))
        today_count = cursor.fetchone()[0] + 1
        invoice_no = f"INV-{date_str}-{today_count:04d}"
        created_at = now.strftime('%Y-%m-%d %H:%M:%S')
        
        # 3. Insert into sales
        cursor.execute('''
        INSERT INTO sales (invoice_no, subtotal, discount, total_amount, total_cost, total_profit, 
                           payment_method, amount_received, change_returned, customer_name, customer_phone, 
                           cashier_name, terminal_name, system_pc_name, notes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ''', (invoice_no, subtotal, discount, total_amount, total_cost, total_profit,
              payment_method, amount_received, change_returned, customer_name, customer_phone,
              cashier_name, terminal_name, system_pc_name, notes, created_at))
        
        sale_id = cursor.lastrowid
        
        # 4. Insert sale items & deduct inventory
        for v_item in validated_items:
            cursor.execute('''
            INSERT INTO sale_items (sale_id, item_id, item_sku, item_name, quantity, unit_price, unit_cost, subtotal)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ''', (sale_id, v_item['item_id'], v_item['sku'], v_item['name'], v_item['quantity'],
                  v_item['unit_price'], v_item['unit_cost'], v_item['subtotal']))
            
            # Deduct inventory quantity
            cursor.execute('''
            UPDATE items 
            SET quantity = quantity - ? 
            WHERE id = ?
            ''', (v_item['quantity'], v_item['item_id']))
            
        conn.commit()
        
        # 5. Fetch full sale record for receipt
        cursor.execute("SELECT * FROM sales WHERE id = ?", (sale_id,))
        saved_sale = dict(cursor.fetchone())
        saved_sale['items'] = [dict(i) for i in validated_items]
        if not is_admin():
            saved_sale.pop('total_cost', None)
            saved_sale.pop('total_profit', None)
            for vi in saved_sale['items']:
                vi.pop('unit_cost', None)
        
        conn.close()
        return jsonify({
            'success': True,
            'message': f"Sale completed! Invoice #{invoice_no}",
            'sale': saved_sale
        })
        
    except Exception as e:
        conn.rollback()
        conn.close()
        return jsonify({'error': f"Failed to complete sale: {str(e)}"}), 500

@app.route('/api/sales', methods=['GET'])
def get_sales():
    if not is_admin():
        return jsonify({'error': 'Admin PIN required'}), 403
    date_from = request.args.get('date_from', '').strip()
    date_to = request.args.get('date_to', '').strip()
    search = request.args.get('search', '').strip()
    
    conn = get_db()
    cursor = conn.cursor()
    
    query = "SELECT * FROM sales WHERE 1=1"
    params = []
    
    if date_from:
        query += " AND date(created_at) >= date(?)"
        params.append(date_from)
        
    if date_to:
        query += " AND date(created_at) <= date(?)"
        params.append(date_to)
        
    if search:
        query += " AND (invoice_no LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)"
        wildcard = f"%{search}%"
        params.extend([wildcard, wildcard, wildcard])
        
    query += " ORDER BY id DESC LIMIT 200"
    cursor.execute(query, params)
    sales = [dict(row) for row in cursor.fetchall()]
    conn.close()
    
    return jsonify({'sales': sales, 'count': len(sales)})

@app.route('/api/sales/<int:sale_id>', methods=['GET'])
def get_sale_details(sale_id):
    if not is_admin():
        return jsonify({'error': 'Admin PIN required'}), 403
    conn = get_db()
    cursor = conn.cursor()
    
    cursor.execute("SELECT * FROM sales WHERE id = ?", (sale_id,))
    sale = cursor.fetchone()
    if not sale:
        conn.close()
        return jsonify({'error': 'Invoice not found'}), 404
        
    sale_dict = dict(sale)
    cursor.execute("SELECT * FROM sale_items WHERE sale_id = ?", (sale_id,))
    sale_dict['items'] = [dict(row) for row in cursor.fetchall()]
    
    conn.close()
    return jsonify(sale_dict)

# ----------------- REPORTS & ANALYTICS -----------------
@app.route('/api/reports/dashboard', methods=['GET'])
def dashboard_stats():
    if not is_admin():
        return jsonify({'error': 'Admin PIN required to view profit & sales reports'}), 403
    today_str = date.today().strftime('%Y-%m-%d')
    conn = get_db()
    cursor = conn.cursor()
    
    # Today's sales summary
    cursor.execute('''
    SELECT 
        COUNT(id) as total_invoices,
        COALESCE(SUM(total_amount), 0) as total_revenue,
        COALESCE(SUM(total_profit), 0) as total_profit
    FROM sales 
    WHERE date(created_at) = date(?)
    ''', (today_str,))
    today_stats = dict(cursor.fetchone())
    
    # Today's total items sold
    cursor.execute('''
    SELECT COALESCE(SUM(si.quantity), 0) as items_sold
    FROM sale_items si
    JOIN sales s ON si.sale_id = s.id
    WHERE date(s.created_at) = date(?)
    ''', (today_str,))
    today_stats['items_sold'] = cursor.fetchone()['items_sold']
    
    # Low stock items count
    cursor.execute("SELECT COUNT(*) as count FROM items WHERE quantity <= min_stock AND is_active = 1")
    today_stats['low_stock_count'] = cursor.fetchone()['count']
    
    # Total items in catalog
    cursor.execute("SELECT COUNT(*) as count FROM items WHERE is_active = 1")
    today_stats['total_products'] = cursor.fetchone()['count']
    
    # Recent 6 sales
    cursor.execute("SELECT * FROM sales ORDER BY id DESC LIMIT 6")
    recent_sales = [dict(r) for r in cursor.fetchall()]
    
    # Top 5 best selling items today
    cursor.execute('''
    SELECT si.item_name, SUM(si.quantity) as sold_qty, SUM(si.subtotal) as total_value
    FROM sale_items si
    JOIN sales s ON si.sale_id = s.id
    WHERE date(s.created_at) = date(?)
    GROUP BY si.item_name
    ORDER BY sold_qty DESC
    LIMIT 5
    ''', (today_str,))
    top_items = [dict(r) for r in cursor.fetchall()]
    
    conn.close()
    return jsonify({
        'today': today_stats,
        'recent_sales': recent_sales,
        'top_items': top_items
    })

@app.route('/api/reports/analytics', methods=['GET'])
def analytics_report():
    if not is_admin():
        return jsonify({'error': 'Admin PIN required to view profit & sales reports'}), 403
    range_type = request.args.get('range', 'today') # today, yesterday, 7days, this_month, custom
    date_from = request.args.get('date_from', '')
    date_to = request.args.get('date_to', '')
    
    today = date.today()
    if range_type == 'today':
        date_from = today.strftime('%Y-%m-%d')
        date_to = date_from
    elif range_type == 'yesterday':
        yesterday = today - timedelta(days=1)
        date_from = yesterday.strftime('%Y-%m-%d')
        date_to = date_from
    elif range_type == '7days':
        date_from = (today - timedelta(days=6)).strftime('%Y-%m-%d')
        date_to = today.strftime('%Y-%m-%d')
    elif range_type == 'this_month':
        date_from = today.replace(day=1).strftime('%Y-%m-%d')
        date_to = today.strftime('%Y-%m-%d')
        
    conn = get_db()
    cursor = conn.cursor()
    
    # Aggregate summary
    cursor.execute('''
    SELECT 
        COUNT(id) as total_invoices,
        COALESCE(SUM(subtotal), 0) as gross_subtotal,
        COALESCE(SUM(discount), 0) as total_discount,
        COALESCE(SUM(total_amount), 0) as net_revenue,
        COALESCE(SUM(total_cost), 0) as total_cost,
        COALESCE(SUM(total_profit), 0) as total_profit
    FROM sales
    WHERE date(created_at) >= date(?) AND date(created_at) <= date(?)
    ''', (date_from, date_to))
    summary = dict(cursor.fetchone())
    
    # Payment breakdown
    cursor.execute('''
    SELECT payment_method, COUNT(id) as count, COALESCE(SUM(total_amount), 0) as total
    FROM sales
    WHERE date(created_at) >= date(?) AND date(created_at) <= date(?)
    GROUP BY payment_method
    ''', (date_from, date_to))
    payment_methods = [dict(r) for r in cursor.fetchall()]

    # Terminal / System breakdown
    cursor.execute('''
    SELECT COALESCE(terminal_name, 'Counter 1 - Main System') as terminal_name, 
           COUNT(id) as count, 
           COALESCE(SUM(total_amount), 0) as total,
           COALESCE(SUM(total_profit), 0) as profit
    FROM sales
    WHERE date(created_at) >= date(?) AND date(created_at) <= date(?)
    GROUP BY terminal_name
    ''', (date_from, date_to))
    terminals_breakdown = [dict(r) for r in cursor.fetchall()]
    
    # Daily trend if multiple days
    cursor.execute('''
    SELECT date(created_at) as sale_date, COUNT(id) as count, COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(total_profit), 0) as profit
    FROM sales
    WHERE date(created_at) >= date(?) AND date(created_at) <= date(?)
    GROUP BY date(created_at)
    ORDER BY sale_date ASC
    ''', (date_from, date_to))
    daily_trends = [dict(r) for r in cursor.fetchall()]
    
    # Invoices list
    cursor.execute('''
    SELECT * FROM sales
    WHERE date(created_at) >= date(?) AND date(created_at) <= date(?)
    ORDER BY id DESC
    ''', (date_from, date_to))
    invoices = [dict(r) for r in cursor.fetchall()]
    
    conn.close()
    
    return jsonify({
        'range': range_type,
        'date_from': date_from,
        'date_to': date_to,
        'summary': summary,
        'payment_methods': payment_methods,
        'terminals_breakdown': terminals_breakdown,
        'daily_trends': daily_trends,
        'invoices': invoices
    })

@app.route('/api/reports/export_csv', methods=['GET'])
def export_csv():
    if not is_admin():
        return jsonify({'error': 'Admin PIN required to export profit & sales reports'}), 403
    date_from = request.args.get('date_from', date.today().strftime('%Y-%m-%d'))
    date_to = request.args.get('date_to', date.today().strftime('%Y-%m-%d'))
    
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute('''
    SELECT invoice_no, created_at, customer_name, customer_phone, payment_method, 
           COALESCE(terminal_name, 'Counter 1') as terminal_name, subtotal, discount, total_amount, total_cost, total_profit
    FROM sales
    WHERE date(created_at) >= date(?) AND date(created_at) <= date(?)
    ORDER BY id DESC
    ''', (date_from, date_to))
    rows = cursor.fetchall()
    conn.close()
    
    output = io.StringIO()
    output.write("Invoice No,Date Time,Customer,Phone,Counter/System,Payment Method,Subtotal,Discount,Total,Cost,Profit\n")
    for r in rows:
        output.write(f'"{r["invoice_no"]}","{r["created_at"]}","{r["customer_name"]}","{r["customer_phone"]}","{r["terminal_name"]}","{r["payment_method"]}",{r["subtotal"]},{r["discount"]},{r["total_amount"]},{r["total_cost"]},{r["total_profit"]}\n')
        
    return Response(
        output.getvalue(),
        mimetype="text/csv",
        headers={"Content-disposition": f"attachment; filename=Sales_Report_{date_from}_to_{date_to}.csv"}
    )

# ----------------- SETTINGS APIS -----------------
@app.route('/api/settings', methods=['GET'])
def get_settings():
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT key, value FROM settings")
    settings = {row['key']: row['value'] for row in cursor.fetchall()}
    conn.close()
    
    # Hide raw pin from public get
    settings.pop('admin_pin', None)
    return jsonify(settings)

@app.route('/api/settings', methods=['POST'])
def save_settings():
    data = request.get_json() or {}
    pin = data.get('admin_pin_check', '').strip()
    
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT value FROM settings WHERE key = 'admin_pin'")
    row = cursor.fetchone()
    current_pin = row['value'] if row else '1234'
    
    if pin != current_pin:
        conn.close()
        return jsonify({'error': 'Unauthorized: Incorrect Admin PIN'}), 401
        
    allowed_keys = ['store_name', 'store_phone', 'store_address', 'currency', 'receipt_footer', 'new_admin_pin']
    for k in allowed_keys:
        if k in data and data[k]:
            db_key = 'admin_pin' if k == 'new_admin_pin' else k
            cursor.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", (db_key, str(data[k]).strip()))
            
    conn.commit()
    conn.close()
    return jsonify({'success': True, 'message': 'Settings saved successfully'})

if __name__ == '__main__':
    try:
        # Listen on all interfaces (0.0.0.0) so 2-3 local machines can connect
        local_ip = get_local_ip()
        print("=" * 60)
        print(" IDEAL STUDIO POS SERVER RUNNING")
        print("=" * 60)
        print(f" Local URL (This Computer): http://localhost:5000")
        print(f" Network URL (Other PCs/Phones on Wi-Fi): http://{local_ip}:5000")
        print("=" * 60)
        app.run(host='0.0.0.0', port=5000, debug=False)
    except Exception as e:
        import traceback
        with open(os.path.join(BASE_DIR, 'server_error.log'), 'w') as f:
            f.write(traceback.format_exc())
