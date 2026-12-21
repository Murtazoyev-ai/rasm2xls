# Rasm2XLS — Telefon rasmlaridan Excel (.xlsx / .xls) yaratish servisi

Telefon kamerasi yordamida tushirilgan 12–15 kishilik jadvallardan (jami 800–1000+ nafargacha) avtomatik ravishda `№`, `F.I.Sh.`, `Tug'ilgan sanasi`, `Pasport/Metrika`, `JShShIR (PINFL)` ustunlariga ega, oilalar bo'yicha bo'sh qatorlar bilan ajratilgan Excel fayl yaratuvchi servis.

## Imkoniyatlari
- **Ommaviy yuklash (Batch)**: Bir vaqtda 60–80+ ta rasmni yuklash va parallel qayta ishlash.
- **Vision AI**: Gemini 2.5 Flash / Pro yordamida bosma va qo'lyozma matnlarni, kirill va lotin yozuvlarini aniq o'qish.
- **Avtomatik tekshiruv (Validation)**:
  - JShShIR 14 xonali ekanligini va tug'ilgan sana (`DDMMYY`) bilan mosligini tekshiradi;
  - Xatolik yoki shubhali qatorlarni sariq/to'q sariq rangda belgilab beradi.
- **Interaktiv tahrirlash**: Yuklab olishdan oldin brauzerning o'zida qatorlarni tuzatish, qo'shish yoki o'chirish mumkin.
- **Excel formatlash**: `.xlsx` va `.xls` formatlarida, 14 xonali JShShIRni matn (`@`) sifatida saqlab (ilmiy ko'rinishga o'tib ketmasdan) eksport qiladi.

## Ishga tushirish

1. `.env.example` faylidan `.env` nusxa oling va `GEMINI_API_KEY` ni kiriting (yoki veb-interfeysda kiriting):
   ```powershell
   copy .env.example .env
   ```

2. Serverni ishga tushiring:
   ```powershell
   .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000
   ```

3. Brauzerda oching: `http://127.0.0.1:8000`
