const EXTRACTION_PROMPT = `Siz telefon kamerasi orqali olingan rasmdan aholi ro'yxati jadvalini aniq o'qib, tuzilmali JSON shaklida qaytaruvchi mutaxassissiz.

Rasmda odatda 12-15 nafar insonning ma'lumotlari jadval yoki daftar shaklida berilgan bo'ladi.
Har bir inson uchun quyidagi maydonlarni ajrating:
1. full_name: F.I.Sh. (Familiya, Ism, Sharif — o'zbek lotin alifbosida, agar kirillda bo'lsa ham o'zbek lotiniga o'girib bering, masalan: Шодмонов -> Shodmonov, ўғли -> o'g'li).
2. birth_date: Tug'ilgan sanasi (DD.MM.YYYY formatida, masalan: 04.10.1977).
3. passport_or_metrica: Pasport yoki metrika seriyasi va raqami (masalan: AB 9642605, I-QD 0287032, T 45014584, T51263978). Agar bo'sh bo'lsa "" qoldiring.
4. pinfl: JShShIR (PINFL) — 14 xonali raqam (masalan: 30410772680051). Raqamlarni juda diqqat bilan o'qing, adashtirmang. Agar yo'q bo'lsa "" qoldiring.

Qoidalar:
- Agar rasmda odamlar oilalar (xonadonlar) bo'yicha bo'sh qator yoki chiziq bilan ajratilgan bo'lsa, har bir oilani alohida families elementi sifatida qaytaring.
- Agar oilaviy ajratish ko'rinmasa, barcha odamlarni bitta families elementi ichida tartib bilan bering.
- Hech bir qatorni tashlab ketmang, o'zingizdan ma'lumot to'qimang. O'qish imkonsiz bo'lgan maydonni "" qoldiring.`;

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    families: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          members: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                full_name: { type: "STRING" },
                birth_date: { type: "STRING" },
                passport_or_metrica: { type: "STRING" },
                pinfl: { type: "STRING" },
              },
              required: ["full_name", "birth_date", "passport_or_metrica", "pinfl"],
            },
          },
        },
        required: ["members"],
      },
    },
  },
  required: ["families"],
};

function normalizeText(value) {
  if (!value) return "";
  return String(value)
    .trim()
    .replace(/[`’‘ʼʻ´]/g, "'")
    .replace(/\s+/g, " ");
}

function normalizeDate(value) {
  if (!value) return { formatted: "", ddmmyy: null };
  const raw = String(value)
    .trim()
    .replace(/[-/,\s]+/g, ".")
    .replace(/\.{2,}/g, ".")
    .replace(/^\.+|\.+$/g, "");
  const parts = raw.split(".");
  if (parts.length === 3) {
    let [a, b, c] = parts.map((p) => parseInt(p, 10));
    if (!Number.isNaN(a) && !Number.isNaN(b) && !Number.isNaN(c)) {
      let day = a;
      let month = b;
      let year = c;
      if (a > 1900) {
        year = a;
        month = b;
        day = c;
      } else if (year < 100) {
        year += year <= 30 ? 2000 : 1900;
      }
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1900 && year <= 2100) {
        const dd = String(day).padStart(2, "0");
        const mm = String(month).padStart(2, "0");
        const yyyy = String(year);
        return { formatted: `${dd}.${mm}.${yyyy}`, ddmmyy: `${dd}${mm}${yyyy.slice(-2)}` };
      }
    }
  }
  return { formatted: String(value).trim(), ddmmyy: null };
}

function normalizeDocument(value) {
  if (!value) return "";
  return String(value).trim().toUpperCase().replace(/\s+/g, " ");
}

function normalizePinfl(value) {
  if (!value) return "";
  return String(value).replace(/\D/g, "");
}

function validateRecord(raw, familyGroup, sourceImage) {
  const warnings = [];
  const full_name = normalizeText(raw.full_name);
  if (!full_name) warnings.push("F.I.Sh. bo'sh");

  const { formatted: birth_date, ddmmyy } = normalizeDate(raw.birth_date);
  if (raw.birth_date && !ddmmyy) {
    warnings.push(`Sana noto'g'ri formatda: ${raw.birth_date}`);
  } else if (!birth_date) {
    warnings.push("Tug'ilgan sana kiritilmagan");
  }

  const passport_or_metrica = normalizeDocument(raw.passport_or_metrica);
  const pinfl = normalizePinfl(raw.pinfl);

  if (pinfl) {
    if (pinfl.length !== 14) {
      warnings.push(`JShShIR 14 ta raqam bo'lishi kerak (${pinfl.length} ta)`);
    } else if (ddmmyy && pinfl.slice(1, 7) !== ddmmyy) {
      warnings.push(`JShShIR (${pinfl.slice(1, 7)}) va tug'ilgan sana (${ddmmyy}) mos emas`);
    }
  } else {
    warnings.push("JShShIR kiritilmagan");
  }

  return {
    full_name,
    birth_date,
    passport_or_metrica,
    pinfl,
    family_group: familyGroup,
    warnings,
    source_image: sourceImage,
  };
}

async function callGeminiWithRetry(apiKey, model, imageBase64, mimeType, maxRetries = 3) {
  const safeModel = model === "gemini-2.5-pro" ? "gemini-2.5-pro" : "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const body = {
    contents: [
      {
        parts: [
          { inlineData: { mimeType: mimeType || "image/jpeg", data: imageBase64 } },
          { text: EXTRACTION_PROMPT },
        ],
      },
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
      responseSchema: RESPONSE_SCHEMA,
    },
  };

  let lastErr = null;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await resp.json();
      if (!resp.ok) {
        const msg = data?.error?.message || `HTTP ${resp.status}`;
        throw new Error(msg);
      }
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error("Gemini bo'sh javob qaytardi");
      return JSON.parse(text);
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries - 1) {
        await new Promise((r) => setTimeout(r, 1200 * Math.pow(2, attempt)));
      }
    }
  }
  throw lastErr;
}

const INDEX_HTML = `<!DOCTYPE html>
<html lang="uz">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Rasm2XLS — Rasmlardan Excel (.xlsx / .xls) yaratish</title>
  <script src="https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js"></script>
  <script src="https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.full.min.js"></script>
  <style>
    :root {
      --bg: #f4f6fb;
      --card: #ffffff;
      --primary: #1f1b84;
      --primary-hover: #151261;
      --accent: #2563eb;
      --border: #dce1ec;
      --text: #1e293b;
      --muted: #64748b;
      --warn-bg: #fff7ed;
      --warn-border: #fdba74;
      --warn-text: #c2410c;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .container { max-width: 1200px; margin: 0 auto; padding: 24px 16px 48px; }
    header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 1.5rem; color: var(--primary); }
    .subtitle { color: var(--muted); font-size: 0.92rem; margin-top: 2px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 20px; margin-bottom: 20px; box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04); }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; margin-bottom: 16px; }
    label { display: block; font-weight: 600; font-size: 0.88rem; margin-bottom: 6px; }
    input[type="text"], input[type="password"], select { width: 100%; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; font-size: 0.95rem; background: #fff; }
    .dropzone { border: 2px dashed #94a3b8; border-radius: 12px; padding: 32px 20px; text-align: center; background: #f8fafc; cursor: pointer; transition: border-color 0.2s, background 0.2s; }
    .dropzone.dragover { border-color: var(--primary); background: #eef2ff; }
    .dropzone p { margin: 6px 0; color: var(--muted); }
    .btn { display: inline-flex; align-items: center; gap: 8px; padding: 10px 18px; border: none; border-radius: 8px; font-size: 0.95rem; font-weight: 600; cursor: pointer; transition: background 0.15s, opacity 0.15s; }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-primary { background: var(--primary); color: #fff; }
    .btn-primary:hover:not(:disabled) { background: var(--primary-hover); }
    .btn-success { background: #15803d; color: #fff; }
    .btn-success:hover:not(:disabled) { background: #166534; }
    .btn-outline { background: #fff; color: var(--text); border: 1px solid var(--border); }
    .btn-outline:hover:not(:disabled) { background: #f1f5f9; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 16px; }
    .progress-wrap { margin-top: 16px; display: none; }
    .progress-bar-bg { width: 100%; height: 12px; background: #e2e8f0; border-radius: 999px; overflow: hidden; }
    .progress-bar-fill { height: 100%; width: 0%; background: var(--primary); transition: width 0.25s ease; }
    .progress-text { font-size: 0.88rem; color: var(--muted); margin-top: 6px; }
    .stats { display: flex; flex-wrap: wrap; gap: 14px; margin-bottom: 14px; font-size: 0.92rem; }
    .badge { padding: 4px 10px; border-radius: 999px; font-weight: 600; background: #e0e7ff; color: var(--primary); }
    .badge-warn { background: var(--warn-bg); color: var(--warn-text); border: 1px solid var(--warn-border); }
    .table-wrap { overflow-x: auto; max-height: 600px; border: 1px solid var(--border); border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
    thead th { position: sticky; top: 0; z-index: 2; background: var(--primary); color: #fff; padding: 10px 8px; text-align: center; font-weight: 600; border: 1px solid #2e299e; white-space: nowrap; }
    tbody td { border: 1px solid var(--border); padding: 4px 6px; vertical-align: middle; }
    tbody tr.family-sep td { background: #f1f5f9; height: 10px; padding: 0; }
    tbody tr.has-warning { background: var(--warn-bg); }
    td input { width: 100%; border: 1px solid transparent; background: transparent; padding: 5px 6px; font-size: 0.88rem; border-radius: 4px; }
    td input:focus { outline: none; border-color: var(--accent); background: #fff; }
    .warn-list { font-size: 0.78rem; color: var(--warn-text); }
    .del-btn { background: transparent; border: none; color: #dc2626; cursor: pointer; font-size: 1rem; padding: 4px 8px; }
    .error-box { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 10px 14px; border-radius: 8px; margin-top: 12px; font-size: 0.9rem; display: none; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>Rasm2XLS — Rasmlardan Excel yaratish</h1>
        <div class="subtitle">Telefon kamerasi rasmlaridan (12-15 kishilik sahifalar, 800-1000+ kishigacha) avtomatik .xlsx / .xls fayl</div>
      </div>
    </header>

    <div class="card">
      <div class="grid-2">
        <div>
          <label for="apiKey">Gemini API Kaliti</label>
          <input type="password" id="apiKey" placeholder="AIza... (Google AI Studio kaliti)" />
        </div>
        <div>
          <label for="modelSelect">AI Model</label>
          <select id="modelSelect">
            <option value="gemini-2.5-flash" selected>Gemini 2.5 Flash (Tez va tejamkor — tavsiya etiladi)</option>
            <option value="gemini-2.5-pro">Gemini 2.5 Pro (Murakkab qo'lyozmalar uchun)</option>
          </select>
        </div>
      </div>

      <div class="dropzone" id="dropzone">
        <strong>Rasmlarni shu yerga tashlang yoki tanlash uchun bosing</strong>
        <p>Bir vaqtning o'zida 10, 50, 80+ ta telefon rasmini yuklashingiz mumkin (JPG, PNG, WEBP)</p>
        <p id="fileSummary" style="color: var(--primary); font-weight: 600;"></p>
        <input type="file" id="fileInput" accept="image/*" multiple hidden />
      </div>

      <div class="actions">
        <button class="btn btn-primary" id="startBtn" disabled>Rasmlarni o'qishni boshlash</button>
        <button class="btn btn-outline" id="clearFilesBtn" style="display:none;">Fayllarni tozalash</button>
      </div>

      <div class="progress-wrap" id="progressWrap">
        <div class="progress-bar-bg"><div class="progress-bar-fill" id="progressFill"></div></div>
        <div class="progress-text" id="progressText">Tayyorlanmoqda...</div>
      </div>

      <div class="error-box" id="errorBox"></div>
    </div>

    <div class="card" id="resultCard" style="display:none;">
      <div class="stats">
        <span class="badge" id="totalPeopleBadge">Jami: 0 ta inson</span>
        <span class="badge badge-warn" id="warningBadge">Tekshirish kerak: 0 ta</span>
        <label style="display:inline-flex; align-items:center; gap:6px; margin:0; font-weight:500; cursor:pointer;">
          <input type="checkbox" id="filterWarnings" /> Faqat ogohlantirishli qatorlarni ko'rsatish
        </label>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th style="width:55px;">№</th>
              <th style="min-width:240px;">F.I.Sh.</th>
              <th style="width:125px;">Tug'ilgan sanasi</th>
              <th style="width:140px;">Pasport/Metrika</th>
              <th style="width:165px;">JShShIR (PINFL)</th>
              <th style="width:70px;">Oila</th>
              <th style="min-width:180px;">Izoh / Tekshiruv</th>
              <th style="width:45px;"></th>
            </tr>
          </thead>
          <tbody id="tableBody"></tbody>
        </table>
      </div>

      <div class="actions">
        <button class="btn btn-outline" id="addRowBtn">+ Qator qo'shish</button>
        <input type="text" id="exportFilename" value="aholi_royxati" style="width:200px;" placeholder="Fayl nomi" />
        <button class="btn btn-success" id="exportXlsxBtn">.xlsx yuklab olish (Tavsiya)</button>
        <button class="btn btn-primary" id="exportXlsBtn">.xls yuklab olish</button>
      </div>
    </div>
  </div>

  <script>
    const dropzone = document.getElementById('dropzone');
    const fileInput = document.getElementById('fileInput');
    const fileSummary = document.getElementById('fileSummary');
    const startBtn = document.getElementById('startBtn');
    const clearFilesBtn = document.getElementById('clearFilesBtn');
    const progressWrap = document.getElementById('progressWrap');
    const progressFill = document.getElementById('progressFill');
    const progressText = document.getElementById('progressText');
    const errorBox = document.getElementById('errorBox');
    const resultCard = document.getElementById('resultCard');
    const tableBody = document.getElementById('tableBody');
    const totalPeopleBadge = document.getElementById('totalPeopleBadge');
    const warningBadge = document.getElementById('warningBadge');
    const filterWarnings = document.getElementById('filterWarnings');

    let selectedFiles = [];
    let records = [];
    let hasServerKey = false;

    fetch('/api/health').then(r => r.json()).then(data => {
      hasServerKey = Boolean(data.has_env_api_key);
      if (hasServerKey) {
        document.getElementById('apiKey').placeholder = "Serverdagi kalit ishlatiladi (ixtiyoriy)";
      }
    }).catch(() => {});

    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      handleFiles(e.dataTransfer.files);
    });
    fileInput.addEventListener('change', (e) => handleFiles(e.target.files));

    function handleFiles(fileList) {
      const imgs = Array.from(fileList).filter(f => f.type.startsWith('image/'));
      selectedFiles = selectedFiles.concat(imgs);
      updateFileUI();
    }

    function updateFileUI() {
      if (selectedFiles.length > 0) {
        fileSummary.textContent = \`\${selectedFiles.length} ta rasm tanlandi\`;
        startBtn.disabled = false;
        clearFilesBtn.style.display = 'inline-flex';
      } else {
        fileSummary.textContent = '';
        startBtn.disabled = true;
        clearFilesBtn.style.display = 'none';
      }
    }

    clearFilesBtn.addEventListener('click', () => {
      selectedFiles = [];
      fileInput.value = '';
      updateFileUI();
    });

    function showError(msg) {
      errorBox.textContent = msg;
      errorBox.style.display = msg ? 'block' : 'none';
    }

    function compressImageToBase64(file, maxDim = 2200) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
          URL.revokeObjectURL(url);
          let { width, height } = img;
          if (Math.max(width, height) > maxDim) {
            const scale = maxDim / Math.max(width, height);
            width = Math.round(width * scale);
            height = Math.round(height * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
          resolve({ base64: dataUrl.split(',')[1], mimeType: 'image/jpeg' });
        };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(file.name + ' ochilmadi')); };
        img.src = url;
      });
    }

    startBtn.addEventListener('click', async () => {
      if (!selectedFiles.length) return;
      const apiKey = document.getElementById('apiKey').value.trim();
      if (!apiKey && !hasServerKey) {
        showError("Iltimos, Gemini API kalitini kiriting.");
        return;
      }
      showError('');
      startBtn.disabled = true;
      progressWrap.style.display = 'block';
      progressFill.style.width = '2%';
      progressText.textContent = \`0 / \${selectedFiles.length} rasm tayyorlanmoqda...\`;

      const model = document.getElementById('modelSelect').value;
      const total = selectedFiles.length;
      const resultsByIndex = new Array(total);
      const errors = [];
      let done = 0;
      let nextIdx = 0;
      const concurrency = 4;

      async function worker() {
        while (nextIdx < total) {
          const idx = nextIdx++;
          const file = selectedFiles[idx];
          try {
            const { base64, mimeType } = await compressImageToBase64(file);
            const res = await fetch('/api/extract-one', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                imageBase64: base64,
                mimeType,
                filename: file.name,
                apiKey,
                model
              })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.detail || 'Xatolik');
            resultsByIndex[idx] = data.records || [];
          } catch (err) {
            errors.push(\`\${file.name}: \${err.message}\`);
            resultsByIndex[idx] = [];
          }
          done++;
          const pct = Math.round((done / total) * 100);
          progressFill.style.width = \`\${pct}%\`;
          progressText.textContent = \`Qayta ishlanmoqda: \${done} / \${total} rasm (\${file.name})\`;
        }
      }

      await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));

      // Flatten and renumber family_group sequentially across all images
      const merged = [];
      let nextFamily = 1;
      for (let i = 0; i < total; i++) {
        const chunk = resultsByIndex[i] || [];
        const localMap = new Map();
        for (const rec of chunk) {
          if (!localMap.has(rec.family_group)) {
            localMap.set(rec.family_group, nextFamily++);
          }
          rec.family_group = localMap.get(rec.family_group);
          merged.push(rec);
        }
      }

      records = merged;
      progressFill.style.width = '100%';
      progressText.textContent = \`Tugallandi! Jami \${records.length} ta inson ma'lumoti olindi.\`;
      if (errors.length) showError("Ba'zi rasmlarda xatolik: " + errors.join(' | '));
      renderTable();
      resultCard.style.display = 'block';
      startBtn.disabled = false;
    });

    function renderTable() {
      tableBody.innerHTML = '';
      const onlyWarn = filterWarnings.checked;
      let warnCount = 0;
      let prevFam = null;

      records.forEach((rec, idx) => {
        const hasWarn = rec.warnings && rec.warnings.length > 0;
        if (hasWarn) warnCount++;
        if (onlyWarn && !hasWarn) return;

        if (!onlyWarn && prevFam !== null && rec.family_group !== prevFam) {
          const sep = document.createElement('tr');
          sep.className = 'family-sep';
          sep.innerHTML = '<td colspan="8"></td>';
          tableBody.appendChild(sep);
        }
        prevFam = rec.family_group;

        const tr = document.createElement('tr');
        if (hasWarn) tr.className = 'has-warning';

        tr.innerHTML = \`
          <td style="text-align:center; font-weight:600;">\${idx + 1}</td>
          <td><input type="text" value="\${escapeHtml(rec.full_name)}" data-idx="\${idx}" data-field="full_name" /></td>
          <td><input type="text" value="\${escapeHtml(rec.birth_date)}" data-idx="\${idx}" data-field="birth_date" style="text-align:center;" /></td>
          <td><input type="text" value="\${escapeHtml(rec.passport_or_metrica)}" data-idx="\${idx}" data-field="passport_or_metrica" style="text-align:center;" /></td>
          <td><input type="text" value="\${escapeHtml(rec.pinfl)}" data-idx="\${idx}" data-field="pinfl" style="text-align:center; font-family:monospace;" /></td>
          <td><input type="text" value="\${rec.family_group}" data-idx="\${idx}" data-field="family_group" style="text-align:center;" /></td>
          <td><div class="warn-list">\${hasWarn ? rec.warnings.join('; ') : '<span style="color:#16a34a;">OK</span>'}</div></td>
          <td style="text-align:center;"><button class="del-btn" data-del="\${idx}" title="O'chirish">&times;</button></td>
        \`;
        tableBody.appendChild(tr);
      });

      totalPeopleBadge.textContent = \`Jami: \${records.length} ta inson\`;
      warningBadge.textContent = \`Tekshirish kerak: \${warnCount} ta\`;
    }

    tableBody.addEventListener('change', (e) => {
      const target = e.target;
      if (target.tagName === 'INPUT') {
        const idx = parseInt(target.dataset.idx, 10);
        const field = target.dataset.field;
        if (field === 'family_group') {
          records[idx][field] = parseInt(target.value, 10) || 1;
        } else {
          records[idx][field] = target.value;
        }
      }
    });

    tableBody.addEventListener('click', (e) => {
      const delIdx = e.target.dataset.del;
      if (delIdx !== undefined) {
        records.splice(parseInt(delIdx, 10), 1);
        renderTable();
      }
    });

    filterWarnings.addEventListener('change', renderTable);

    document.getElementById('addRowBtn').addEventListener('click', () => {
      const lastFam = records.length ? records[records.length - 1].family_group : 1;
      records.push({
        full_name: '',
        birth_date: '',
        passport_or_metrica: '',
        pinfl: '',
        family_group: lastFam,
        warnings: ["Yangi qator"],
        source_image: ''
      });
      renderTable();
    });

    document.getElementById('exportXlsxBtn').addEventListener('click', async () => {
      if (!records.length) return;
      const filename = document.getElementById('exportFilename').value.trim() || 'royxat';
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Ro'yxat", { views: [{ state: 'frozen', ySplit: 1 }] });

      ws.columns = [
        { width: 7 },
        { width: 36 },
        { width: 18 },
        { width: 18 },
        { width: 22 }
      ];

      const headers = ["№", "F.I.Sh.", "Tug'ilgan sanasi", "Pasport/Metrika", "JShShIR (PINFL)"];
      const headerRow = ws.addRow(headers);
      headerRow.height = 22;
      headerRow.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F1B84' } };
        cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.alignment = { horizontal: 'center', vertical: 'center' };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFBFBFBF' } },
          left: { style: 'thin', color: { argb: 'FFBFBFBF' } },
          bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
          right: { style: 'thin', color: { argb: 'FFBFBFBF' } }
        };
      });

      let prevFam = null;
      let num = 1;
      for (const rec of records) {
        if (prevFam !== null && rec.family_group !== prevFam) {
          const sep = ws.addRow([]);
          sep.height = 18;
        }
        const row = ws.addRow([
          num++,
          rec.full_name || '',
          rec.birth_date || '',
          rec.passport_or_metrica || '',
          String(rec.pinfl || '')
        ]);
        row.height = 20;
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          cell.font = { name: 'Calibri', size: 11 };
          cell.alignment = { horizontal: colNumber === 2 ? 'left' : 'center', vertical: 'center' };
          if (colNumber >= 3) cell.numFmt = '@';
          cell.border = {
            top: { style: 'thin', color: { argb: 'FFBFBFBF' } },
            left: { style: 'thin', color: { argb: 'FFBFBFBF' } },
            bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
            right: { style: 'thin', color: { argb: 'FFBFBFBF' } }
          };
        });
        prevFam = rec.family_group;
      }

      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = \`\${filename}.xlsx\`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById('exportXlsBtn').addEventListener('click', () => {
      if (!records.length) return;
      const filename = document.getElementById('exportFilename').value.trim() || 'royxat';
      const aoa = [["№", "F.I.Sh.", "Tug'ilgan sanasi", "Pasport/Metrika", "JShShIR (PINFL)"]];
      let prevFam = null;
      let num = 1;
      for (const rec of records) {
        if (prevFam !== null && rec.family_group !== prevFam) aoa.push([]);
        aoa.push([num++, rec.full_name || '', rec.birth_date || '', rec.passport_or_metrica || '', String(rec.pinfl || '')]);
        prevFam = rec.family_group;
      }
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!cols'] = [{ wch: 7 }, { wch: 36 }, { wch: 18 }, { wch: 18 }, { wch: 22 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Royxat');
      XLSX.writeFile(wb, \`\${filename}.xls\`, { bookType: 'biff8' });
    });

    function escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }
  </script>
</body>
</html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return new Response(INDEX_HTML, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    if (request.method === "GET" && url.pathname === "/api/health") {
      return Response.json({
        status: "ok",
        has_env_api_key: Boolean(env.GEMINI_API_KEY),
        default_model: "gemini-2.5-flash",
      });
    }

    if (request.method === "POST" && url.pathname === "/api/extract-one") {
      try {
        const body = await request.json();
        const apiKey = (body.apiKey || "").trim() || (env.GEMINI_API_KEY || "").trim();
        if (!apiKey) {
          return Response.json({ detail: "Gemini API kaliti kiritilmagan." }, { status: 400 });
        }
        if (!body.imageBase64) {
          return Response.json({ detail: "Rasm ma'lumoti bo'sh." }, { status: 400 });
        }

        const filename = body.filename || "image.jpg";
        const parsed = await callGeminiWithRetry(
          apiKey,
          body.model || "gemini-2.5-flash",
          body.imageBase64,
          body.mimeType || "image/jpeg"
        );

        const records = [];
        const families = Array.isArray(parsed?.families) ? parsed.families : [];
        families.forEach((fam, idx) => {
          const members = Array.isArray(fam?.members) ? fam.members : [];
          for (const member of members) {
            records.push(validateRecord(member, idx + 1, filename));
          }
        });

        console.log(JSON.stringify({ event: "extract_one_ok", filename, count: records.length }));
        return Response.json({ records });
      } catch (err) {
        console.error(JSON.stringify({ event: "extract_one_error", error: err.message }));
        return Response.json({ detail: err.message || "Server xatoligi" }, { status: 500 });
      }
    }

    return new Response("Not Found", { status: 404 });
  },
};
