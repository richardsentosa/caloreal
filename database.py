import hashlib
import os
import secrets
import sqlite3
import time

os.environ.setdefault("TZ", "Asia/Jakarta")
if hasattr(time, "tzset"):
    time.tzset()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

if os.getenv("DATABASE_PATH"):
    DB_NAME = os.getenv("DATABASE_PATH")
elif os.getenv("VERCEL"):
    DB_NAME = "/tmp/caloreal.db"
else:
    DB_NAME = os.path.join(BASE_DIR, "caloreal.db")


def get_db():
    conn = sqlite3.connect(DB_NAME)
    conn.row_factory = sqlite3.Row
    return conn


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    pwd_hash = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100000).hex()
    return f"{salt}${pwd_hash}"


def verify_password(password: str, stored_hash: str) -> bool:
    parts = stored_hash.split("$")
    if len(parts) != 2:
        return False
    salt, original_hash = parts
    check_hash = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100000).hex()
    return secrets.compare_digest(check_hash, original_hash)


def calculate_tdee(berat: float, tinggi: float, usia: int, gender: str, aktivitas: str, tujuan: str = "maintain") -> int:
    if gender.lower() == "male":
        bmr = (10 * berat) + (6.25 * tinggi) - (5 * usia) + 5
    else:
        bmr = (10 * berat) + (6.25 * tinggi) - (5 * usia) - 161

    multipliers = {
        "Sedentary": 1.2,
        "Semi-Active": 1.375,
        "Normal": 1.55,
        "Active": 1.725,
        "Very Active": 1.9,
    }
    tdee = bmr * multipliers.get(aktivitas, 1.55)

    if tujuan == "lose":
        target = tdee - 400
    elif tujuan == "gain":
        target = tdee + 350
    else:
        target = tdee

    return max(1200, round(target))


def init_db():
    conn = get_db()
    cursor = conn.cursor()

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nama TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            token TEXT,
            berat_badan REAL,
            tinggi_badan REAL,
            usia INTEGER,
            gender TEXT,
            aktivitas TEXT,
            tujuan TEXT DEFAULT 'maintain',
            target_kalori INTEGER DEFAULT 2000
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS food_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            nama_makanan TEXT NOT NULL,
            kalori INTEGER NOT NULL,
            protein REAL DEFAULT 0,
            karbo REAL DEFAULT 0,
            lemak REAL DEFAULT 0,
            tanggal TEXT DEFAULT (date('now', 'localtime')),
            FOREIGN KEY (user_id) REFERENCES users (id)
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS fridge_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            nama_bahan TEXT NOT NULL,
            jumlah TEXT DEFAULT '1',
            created_at TEXT DEFAULT (datetime('now', 'localtime')),
            FOREIGN KEY (user_id) REFERENCES users (id)
        )
    """)

    try:
        cursor.execute("ALTER TABLE users ADD COLUMN tujuan TEXT DEFAULT 'maintain'")
    except sqlite3.OperationalError:
        pass

    conn.commit()
    conn.close()
