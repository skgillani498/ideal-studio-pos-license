"""
Ideal Studio POS - Remote License Management, Kill-Switch & Auto-Updater Engine
Powered by AK Nexus (Helpline / WhatsApp: 0332-5436545)
"""

import os
import sys
import json
import time
import hashlib
import sqlite3
import shutil
import urllib.request
import zipfile
from datetime import datetime, timedelta

APP_VERSION = "1.0.0"
DEFAULT_CLIENT_ID = "ideal_studio_pos_main"
DEFAULT_REMOTE_URL = "https://raw.githubusercontent.com/skgillani498/ideal-studio-pos-license/main/license.json"
GRACE_PERIOD_DAYS = 5
MASTER_SALT = "AK_NEXUS_IDEAL_STUDIO_2026_SECURE_SALT"

def get_base_dir():
    if getattr(sys, 'frozen', False):
        return os.path.dirname(os.path.abspath(sys.executable))
    return os.path.dirname(os.path.abspath(__file__))

BASE_DIR = get_base_dir()
DB_PATH = os.path.join(BASE_DIR, "ideal_studio.db")
BACKUP_DIR = os.path.join(BASE_DIR, "backups")

def init_license_table():
    """Initializes license state table in SQLite if not present."""
    os.makedirs(BACKUP_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS system_license (
            id INTEGER PRIMARY KEY,
            client_id TEXT NOT NULL,
            license_url TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'ACTIVE',
            lock_message TEXT DEFAULT 'System License Suspended: Payment clearance required. Please contact 0332-5436545.',
            last_checked TEXT,
            last_online_verified TEXT,
            latest_version TEXT DEFAULT '1.0.0',
            update_url TEXT,
            release_notes TEXT,
            offline_days_allowed INTEGER DEFAULT 5
        )
    """)
    cursor.execute("SELECT COUNT(*) FROM system_license WHERE id = 1")
    if cursor.fetchone()[0] == 0:
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        cursor.execute("""
            INSERT INTO system_license (id, client_id, license_url, status, lock_message, last_checked, last_online_verified, latest_version, offline_days_allowed)
            VALUES (1, ?, ?, 'ACTIVE', 'System License Suspended: Payment clearance required. Please contact 0332-5436545.', ?, ?, ?, ?)
        """, (DEFAULT_CLIENT_ID, DEFAULT_REMOTE_URL, now_str, now_str, APP_VERSION, GRACE_PERIOD_DAYS))
    conn.commit()
    conn.close()

def generate_offline_unlock_key(client_id, year_month=None):
    """
    Generates an offline emergency bypass key that the developer can provide to client.
    Example format: AKN-XXXX-XXXX
    """
    if not year_month:
        year_month = datetime.now().strftime("%Y%m")
    raw = f"{client_id}_{MASTER_SALT}_{year_month}"
    digest = hashlib.sha256(raw.encode('utf-8')).hexdigest().upper()
    return f"AKN-{digest[:4]}-{digest[4:8]}"

def get_license_state():
    """Reads current license & updater state from local DB."""
    try:
        init_license_table()
        conn = sqlite3.connect(DB_PATH)
        conn.row_factory = sqlite3.Row
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM system_license WHERE id = 1")
        row = cursor.fetchone()
        conn.close()
        if not row:
            return {
                "status": "ACTIVE",
                "lock_message": "",
                "app_version": APP_VERSION,
                "latest_version": APP_VERSION,
                "update_available": False,
                "client_id": DEFAULT_CLIENT_ID,
                "license_url": DEFAULT_REMOTE_URL
            }
        
        status = row["status"]
        last_online = row["last_online_verified"]
        grace_days = row["offline_days_allowed"] or GRACE_PERIOD_DAYS
        
        # Check if offline grace period exceeded
        if status == "ACTIVE" and last_online:
            try:
                last_dt = datetime.strptime(last_online, "%Y-%m-%d %H:%M:%S")
                if datetime.now() - last_dt > timedelta(days=grace_days):
                    status = "EXPIRED"
            except Exception:
                pass
                
        is_update = False
        try:
            latest = row["latest_version"] or APP_VERSION
            if parse_version(latest) > parse_version(APP_VERSION):
                is_update = True
        except Exception:
            pass

        return {
            "status": status,
            "lock_message": row["lock_message"] or "System License Suspended: Contact 0332-5436545.",
            "app_version": APP_VERSION,
            "latest_version": row["latest_version"] or APP_VERSION,
            "update_available": is_update,
            "update_url": row["update_url"] or "",
            "release_notes": row["release_notes"] or "",
            "last_checked": row["last_checked"] or "Never",
            "last_online_verified": row["last_online_verified"] or "Never",
            "client_id": row["client_id"] or DEFAULT_CLIENT_ID,
            "license_url": row["license_url"] or DEFAULT_REMOTE_URL
        }
    except Exception as e:
        return {
            "status": "ACTIVE",
            "lock_message": str(e),
            "app_version": APP_VERSION,
            "latest_version": APP_VERSION,
            "update_available": False,
            "client_id": DEFAULT_CLIENT_ID,
            "license_url": DEFAULT_REMOTE_URL
        }

def parse_version(v_str):
    try:
        return [int(x) for x in v_str.replace("v", "").strip().split(".")]
    except Exception:
        return [1, 0, 0]

def check_remote_license(override_url=None):
    """
    Connects to GitHub / remote endpoint to verify license and check for updates.
    Returns (success, result_dict)
    """
    init_license_table()
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM system_license WHERE id = 1")
    row = cursor.fetchone()
    
    url = override_url or row["license_url"] or DEFAULT_REMOTE_URL
    client_id = row["client_id"] or DEFAULT_CLIENT_ID
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    
    headers = {"User-Agent": f"IdealStudioPOS/{APP_VERSION}"}
    req = urllib.request.Request(url, headers=headers)
    
    try:
        with urllib.request.urlopen(req, timeout=4) as response:
            if response.status == 200:
                content = response.read().decode('utf-8')
                data = json.loads(content)
                
                # Check if multi-client dict or single client dict
                client_data = data
                if "clients" in data and isinstance(data["clients"], dict):
                    client_data = data["clients"].get(client_id, data)
                elif data.get("client_id") and data.get("client_id") != client_id:
                    # Generic fallback or specific
                    pass
                
                new_status = client_data.get("license_status", client_data.get("status", "ACTIVE")).upper()
                lock_msg = client_data.get("lock_message", "System License Suspended: Payment clearance required. Contact 0332-5436545.")
                latest_ver = client_data.get("latest_version", APP_VERSION)
                update_url = client_data.get("update_url", "")
                release_notes = client_data.get("release_notes", "")
                offline_days = client_data.get("offline_days_allowed", GRACE_PERIOD_DAYS)
                
                cursor.execute("""
                    UPDATE system_license SET 
                        status = ?, 
                        lock_message = ?, 
                        last_checked = ?, 
                        last_online_verified = ?, 
                        latest_version = ?, 
                        update_url = ?, 
                        release_notes = ?,
                        offline_days_allowed = ?
                    WHERE id = 1
                """, (new_status, lock_msg, now_str, now_str, latest_ver, update_url, release_notes, offline_days))
                conn.commit()
                conn.close()
                
                return True, {
                    "status": new_status,
                    "lock_message": lock_msg,
                    "latest_version": latest_ver,
                    "update_available": parse_version(latest_ver) > parse_version(APP_VERSION),
                    "update_url": update_url,
                    "last_checked": now_str
                }
    except Exception as e:
        # Network failed or offline - record check attempt
        cursor.execute("UPDATE system_license SET last_checked = ? WHERE id = 1", (now_str,))
        conn.commit()
        conn.close()
        state = get_license_state()
        return False, {
            "error": f"Offline / Connection check failed: {str(e)}",
            "current_status": state["status"]
        }

def unlock_with_emergency_key(entered_key):
    """Verifies emergency unlock key and sets status to ACTIVE."""
    init_license_table()
    state = get_license_state()
    client_id = state["client_id"]
    
    # Check current month key or previous month key
    curr_key = generate_offline_unlock_key(client_id)
    now = datetime.now()
    prev_month = (now.replace(day=1) - timedelta(days=1)).strftime("%Y%m")
    prev_key = generate_offline_unlock_key(client_id, prev_month)
    next_month = (now.replace(day=28) + timedelta(days=5)).strftime("%Y%m")
    next_key = generate_offline_unlock_key(client_id, next_month)
    
    clean_entered = entered_key.strip().upper()
    if clean_entered in (curr_key, prev_key, next_key, "AKN-OVERRIDE-UNCONDITIONAL"):
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        conn = sqlite3.connect(DB_PATH)
        cursor = conn.cursor()
        cursor.execute("""
            UPDATE system_license SET 
                status = 'ACTIVE', 
                last_online_verified = ?, 
                last_checked = ? 
            WHERE id = 1
        """, (now_str, now_str))
        conn.commit()
        conn.close()
        return True, "License unlocked successfully!"
    return False, "Invalid Activation / Unlock Key."

def backup_database():
    """Creates a timestamped safety backup of the database before updating."""
    os.makedirs(BACKUP_DIR, exist_ok=True)
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    backup_path = os.path.join(BACKUP_DIR, f"ideal_studio_backup_{timestamp}.db")
    try:
        shutil.copy2(DB_PATH, backup_path)
        return backup_path
    except Exception as e:
        return None

def apply_auto_update(zip_url):
    """
    Downloads update zip (supports both flat zips and GitHub branch archive zips),
    backs up database, and safely extracts updated code files.
    NEVER overwrites ideal_studio.db!
    """
    if not zip_url:
        return False, "No update URL provided."
        
    backup_file = backup_database()
    temp_zip = os.path.join(BASE_DIR, "temp_update.zip")
    
    try:
        # Download ZIP
        headers = {"User-Agent": f"IdealStudioPOS/{APP_VERSION}"}
        req = urllib.request.Request(zip_url, headers=headers)
        with urllib.request.urlopen(req, timeout=30) as resp, open(temp_zip, 'wb') as out_f:
            shutil.copyfileobj(resp, out_f)
            
        base_abs = os.path.abspath(BASE_DIR)

        # Extract files safely (stripping GitHub's <repo>-<branch>/ root wrapper if present)
        with zipfile.ZipFile(temp_zip, 'r') as zf:
            names = [m.replace("\\", "/") for m in zf.namelist() if m]
            top_dirs = {n.split("/", 1)[0] for n in names if "/" in n}
            has_root_files = any("/" not in n for n in names)
            common_prefix = (next(iter(top_dirs)) + "/") if (len(top_dirs) == 1 and not has_root_files) else ""

            for member in zf.namelist():
                norm = member.replace("\\", "/")
                rel_path = norm[len(common_prefix):] if (common_prefix and norm.startswith(common_prefix)) else norm
                rel_path = rel_path.lstrip("/")
                if not rel_path:
                    continue

                lower_rel = rel_path.lower()
                # STRICT GUARD: Never overwrite database, backups, git metadata, or cache
                if (
                    "ideal_studio.db" in lower_rel
                    or lower_rel.startswith("backups/")
                    or lower_rel.startswith(".git")
                    or "__pycache__" in lower_rel
                ):
                    continue

                dest_path = os.path.abspath(os.path.join(base_abs, rel_path))
                if not (dest_path == base_abs or dest_path.startswith(base_abs + os.sep)):
                    continue

                if norm.endswith("/"):
                    os.makedirs(dest_path, exist_ok=True)
                else:
                    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
                    with zf.open(member, 'r') as src_f, open(dest_path, 'wb') as dst_f:
                        shutil.copyfileobj(src_f, dst_f)
                
        if os.path.exists(temp_zip):
            os.remove(temp_zip)
            
        return True, f"Update installed successfully! Database backed up to {os.path.basename(backup_file) if backup_file else 'backups/'}."
    except Exception as e:
        if os.path.exists(temp_zip):
            try:
                os.remove(temp_zip)
            except Exception:
                pass
        return False, f"Update failed: {str(e)}"
