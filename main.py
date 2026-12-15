import json
import os
import secrets
import time
from datetime import date, timedelta
from typing import List

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from google import genai
from google.genai import types
from pydantic import BaseModel

from database import calculate_tdee, get_db, hash_password, init_db, verify_password

os.environ.setdefault("TZ", "Asia/Jakarta")
if hasattr(time, "tzset"):
    time.tzset()

load_dotenv()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")

app = FastAPI(title="Caloreal API")

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

init_db()

GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
SCAN_MODELS = [
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
]

_genai_client = None
security = HTTPBearer()


def get_genai_client():
    global _genai_client
    if _genai_client is None:
        api_key = os.getenv("GEMINI_API_KEY")
        if not api_key:
            raise HTTPException(
                status_code=500,
                detail="GEMINI_API_KEY belum diset di Environment Variables",
            )
        _genai_client = genai.Client(api_key=api_key)
    return _genai_client


class RegisterRequest(BaseModel):
    nama: str
    email: str
    password: str
    berat_badan: float
    tinggi_badan: float
    usia: int
    gender: str
    aktivitas: str
    tujuan: str = "maintain"


class LoginRequest(BaseModel):
    email: str
    password: str


class ProfileUpdate(BaseModel):
    nama: str
    berat_badan: float
    tinggi_badan: float
    usia: int
    gender: str
    aktivitas: str
    tujuan: str = "maintain"


class FoodLogCreate(BaseModel):
    nama_makanan: str
    kalori: int
    protein: float = 0
    karbo: float = 0
    lemak: float = 0


class FridgeItemCreate(BaseModel):
    nama_bahan: str
    jumlah: str = "1"


class ChatRequest(BaseModel):
    message: str


def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)):
    token = credentials.credentials
    conn = get_db()
    try:
        user = conn.execute("SELECT * FROM users WHERE token = ?", (token,)).fetchone()
    finally:
        conn.close()

    if user is None:
        raise HTTPException(status_code=401, detail="Token tidak valid atau sesi sudah berakhir")
    return user


def generate_scan_with_fallback(contents, config=None):
    client = get_genai_client()
    last_error = None
    for model_name in SCAN_MODELS:
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=contents,
                config=config,
            )
            print(f"[SCAN] Berhasil menggunakan model: {model_name}")
            return response
        except Exception as e:
            print(f"[SCAN] Model {model_name} gagal ({e}), lanjut ke model berikutnya...")
            last_error = e
    raise last_error


@app.post("/api/register")
def register(req: RegisterRequest):
    conn = get_db()
    try:
        existing = conn.execute("SELECT id FROM users WHERE email = ?", (req.email,)).fetchone()
        if existing is not None:
            raise HTTPException(status_code=400, detail="Email sudah terdaftar")

        password_hash = hash_password(req.password)
        target_kalori = calculate_tdee(
            req.berat_badan,
            req.tinggi_badan,
            req.usia,
            req.gender,
            req.aktivitas,
            req.tujuan,
        )
        token = secrets.token_hex(32)

        conn.execute(
            """
            INSERT INTO users (
                nama, email, password_hash, token,
                berat_badan, tinggi_badan, usia, gender, aktivitas, tujuan, target_kalori
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                req.nama,
                req.email,
                password_hash,
                token,
                req.berat_badan,
                req.tinggi_badan,
                req.usia,
                req.gender,
                req.aktivitas,
                req.tujuan,
                target_kalori,
            ),
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "status": "registered",
        "token": token,
        "nama": req.nama,
        "target_kalori": target_kalori,
    }


@app.post("/api/login")
def login(req: LoginRequest):
    conn = get_db()
    try:
        user = conn.execute("SELECT * FROM users WHERE email = ?", (req.email,)).fetchone()
        if user is None or not verify_password(req.password, user["password_hash"]):
            raise HTTPException(status_code=401, detail="Email atau password salah")

        token = secrets.token_hex(32)
        conn.execute("UPDATE users SET token = ? WHERE id = ?", (token, user["id"]))
        conn.commit()
    finally:
        conn.close()

    return {
        "status": "logged_in",
        "token": token,
        "nama": user["nama"],
        "target_kalori": user["target_kalori"],
    }


@app.post("/api/logout")
def logout(current_user=Depends(get_current_user)):
    conn = get_db()
    try:
        conn.execute("UPDATE users SET token = NULL WHERE id = ?", (current_user["id"],))
        conn.commit()
    finally:
        conn.close()
    return {"status": "logged_out"}


@app.get("/api/summary")
def get_summary(current_user=Depends(get_current_user)):
    user_id = current_user["id"]
    conn = get_db()
    try:
        logs = conn.execute(
            "SELECT * FROM food_logs WHERE user_id = ? AND tanggal = date('now', 'localtime') ORDER BY id DESC",
            (user_id,),
        ).fetchall()
        fridge = conn.execute(
            "SELECT * FROM fridge_items WHERE user_id = ? ORDER BY id DESC",
            (user_id,),
        ).fetchall()
    finally:
        conn.close()

    total_kalori = 0
    total_protein = 0.0
    total_karbo = 0.0
    total_lemak = 0.0

    for log in logs:
        total_kalori += log["kalori"]
        total_protein += log["protein"]
        total_karbo += log["karbo"]
        total_lemak += log["lemak"]

    target = current_user["target_kalori"]
    sisa_kalori = target - total_kalori

    tujuan_user = "maintain"
    if current_user["tujuan"] is not None:
        tujuan_user = current_user["tujuan"]

    return {
        "nama": current_user["nama"],
        "target_kalori": target,
        "total_kalori": total_kalori,
        "sisa_kalori": sisa_kalori,
        "profile": {
            "nama": current_user["nama"],
            "berat_badan": current_user["berat_badan"],
            "tinggi_badan": current_user["tinggi_badan"],
            "usia": current_user["usia"],
            "gender": current_user["gender"],
            "aktivitas": current_user["aktivitas"],
            "tujuan": tujuan_user,
        },
        "macros": {
            "protein": round(total_protein, 1),
            "karbo": round(total_karbo, 1),
            "lemak": round(total_lemak, 1),
        },
        "food_logs": [dict(row) for row in logs],
        "fridge_items": [dict(row) for row in fridge],
    }


@app.put("/api/profile")
def update_profile(req: ProfileUpdate, current_user=Depends(get_current_user)):
    target_kalori = calculate_tdee(
        req.berat_badan,
        req.tinggi_badan,
        req.usia,
        req.gender,
        req.aktivitas,
        req.tujuan,
    )
    conn = get_db()
    try:
        conn.execute(
            """
            UPDATE users
            SET nama = ?, berat_badan = ?, tinggi_badan = ?, usia = ?,
                gender = ?, aktivitas = ?, tujuan = ?, target_kalori = ?
            WHERE id = ?
            """,
            (
                req.nama,
                req.berat_badan,
                req.tinggi_badan,
                req.usia,
                req.gender,
                req.aktivitas,
                req.tujuan,
                target_kalori,
                current_user["id"],
            ),
        )
        conn.commit()
    finally:
        conn.close()

    return {"status": "updated", "target_kalori": target_kalori}


@app.post("/api/scan-food")
async def scan_food(file: UploadFile = File(...), current_user=Depends(get_current_user)):
    image_bytes = await file.read()
    mime_type = file.content_type
    if not mime_type:
        mime_type = "image/jpeg"

    prompt = (
        "Identifikasi makanan di foto ini. Kembalikan HANYA JSON valid dengan format: "
        '{"nama_makanan": "string", "kalori": integer, "protein": number, "karbo": number, "lemak": number}. '
        "Gunakan estimasi porsi yang wajar untuk makanan Indonesia/umum."
    )

    try:
        response = generate_scan_with_fallback(
            contents=[
                types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
                prompt,
            ],
            config=types.GenerateContentConfig(response_mime_type="application/json"),
        )
        return json.loads(response.text)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Gagal memproses foto: {str(e)}")


@app.post("/api/food-logs")
def add_food_log(item: FoodLogCreate, current_user=Depends(get_current_user)):
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT INTO food_logs (user_id, nama_makanan, kalori, protein, karbo, lemak)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (current_user["id"], item.nama_makanan, item.kalori, item.protein, item.karbo, item.lemak),
        )
        conn.commit()
        new_id = cursor.lastrowid
    finally:
        conn.close()

    return {"status": "saved", "id": new_id}


@app.delete("/api/food-logs/{log_id}")
def delete_food_log(log_id: int, current_user=Depends(get_current_user)):
    conn = get_db()
    try:
        conn.execute(
            "DELETE FROM food_logs WHERE id = ? AND user_id = ?",
            (log_id, current_user["id"]),
        )
        conn.commit()
    finally:
        conn.close()
    return {"status": "deleted"}


@app.post("/api/scan-fridge")
async def scan_fridge(file: UploadFile = File(...), current_user=Depends(get_current_user)):
    image_bytes = await file.read()
    mime_type = file.content_type
    if not mime_type:
        mime_type = "image/jpeg"

    prompt = (
        "Daftar semua bahan makanan yang terlihat di foto kulkas/bahan ini. "
        'Kembalikan HANYA JSON valid dengan format: {"items": [{"nama_bahan": "string", "jumlah": "string"}]}. '
        "Contoh jumlah: '2 butir', '1 ikat', 'secukupnya'."
    )

    try:
        response = generate_scan_with_fallback(
            contents=[
                types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
                prompt,
            ],
            config=types.GenerateContentConfig(response_mime_type="application/json"),
        )
        return json.loads(response.text)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Gagal memproses foto kulkas: {str(e)}")


@app.post("/api/fridge")
def add_fridge_items(items: List[FridgeItemCreate], current_user=Depends(get_current_user)):
    conn = get_db()
    try:
        for item in items:
            conn.execute(
                "INSERT INTO fridge_items (user_id, nama_bahan, jumlah) VALUES (?, ?, ?)",
                (current_user["id"], item.nama_bahan, item.jumlah),
            )
        conn.commit()
    finally:
        conn.close()
    return {"status": "saved", "count": len(items)}


@app.delete("/api/fridge/{item_id}")
def delete_fridge_item(item_id: int, current_user=Depends(get_current_user)):
    conn = get_db()
    try:
        conn.execute(
            "DELETE FROM fridge_items WHERE id = ? AND user_id = ?",
            (item_id, current_user["id"]),
        )
        conn.commit()
    finally:
        conn.close()
    return {"status": "deleted"}


@app.post("/api/chat-recipe")
def chat_recipe(req: ChatRequest, current_user=Depends(get_current_user)):
    summary = get_summary(current_user)
    sisa = summary["sisa_kalori"]

    bahan_list = []
    for item in summary["fridge_items"]:
        bahan_list.append(f"{item['nama_bahan']} ({item['jumlah']})")

    if len(bahan_list) > 0:
        isi_kulkas_str = ", ".join(bahan_list)
    else:
        isi_kulkas_str = "Kosong / belum diisi"

    system_context = (
        "Kamu adalah asisten koki pribadi di aplikasi Caloreal. "
        f"Sisa budget kalori user hari ini: {sisa} kcal (dari target {summary['target_kalori']} kcal). "
        f"Bahan yang tersedia di kulkas saat ini: {isi_kulkas_str}. "
        "Berikan saran resep yang praktis, singkat, ramah, dan usahakan sesuai sisa kalori serta bahan yang ada. "
        "Sertakan estimasi kalori per porsi."
    )

    try:
        client = get_genai_client()
        response = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=f"{system_context}\n\nPertanyaan user: {req.message}",
        )
        return {"reply": response.text}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Gagal memanggil AI: {str(e)}")


@app.get("/api/stats")
def get_stats(current_user=Depends(get_current_user)):
    conn = get_db()
    try:
        rows = conn.execute(
            """
            SELECT tanggal, SUM(kalori) AS total_kalori
            FROM food_logs
            WHERE user_id = ? AND tanggal >= date('now', 'localtime', '-29 days')
            GROUP BY tanggal
            """,
            (current_user["id"],),
        ).fetchall()
    finally:
        conn.close()

    data_map = {}
    for row in rows:
        data_map[row["tanggal"]] = row["total_kalori"]

    today = date.today()
    hari_id = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"]

    weekly = []
    for i in range(6, -1, -1):
        d = today - timedelta(days=i)
        d_str = d.isoformat()
        kal = data_map.get(d_str, 0)
        weekly.append({
            "tanggal": d_str,
            "label": hari_id[d.weekday()],
            "kalori": kal,
            "is_today": i == 0,
        })

    monthly = []
    total_30 = 0
    hari_aktif = 0
    for i in range(29, -1, -1):
        d = today - timedelta(days=i)
        d_str = d.isoformat()
        kal = data_map.get(d_str, 0)
        if kal > 0:
            total_30 += kal
            hari_aktif += 1
        monthly.append({
            "tanggal": d_str,
            "label": d.strftime("%d/%m"),
            "kalori": kal,
            "is_today": i == 0,
        })

    if hari_aktif > 0:
        avg_bulanan = round(total_30 / hari_aktif)
    else:
        avg_bulanan = 0

    return {
        "target_kalori": current_user["target_kalori"],
        "weekly": weekly,
        "monthly": monthly,
        "monthly_summary": {
            "total_kalori": total_30,
            "hari_aktif": hari_aktif,
            "rata_rata": avg_bulanan,
        },
    }


@app.get("/")
def serve_frontend():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))
