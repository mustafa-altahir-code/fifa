const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3000;
const ADMIN_PIN = process.env.ADMIN_PIN || '909090';

// Database setup
const dbDir = path.join(__dirname, 'data');
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
const db = new DatabaseSync(path.join(dbDir, 'surveys.db'));

// Initialize SQLite schema
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    email TEXT,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_sessions (
    token TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS surveys (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT,
    survey_type TEXT NOT NULL,
    questions_json TEXT NOT NULL,
    duration_label TEXT NOT NULL,
    starts_at INTEGER NOT NULL,
    ends_at INTEGER,
    status TEXT NOT NULL,
    results_visibility TEXT NOT NULL DEFAULT 'always',
    allow_edit_vote INTEGER NOT NULL DEFAULT 0,
    is_anonymous INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS responses (
    id TEXT PRIMARY KEY,
    survey_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    answers_json TEXT NOT NULL,
    submitted_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(survey_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS admin_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    survey_id TEXT,
    action TEXT NOT NULL,
    details TEXT,
    timestamp INTEGER NOT NULL
  );
`);

// Safe migration: ensure email column exists on older databases
const userCols = db.prepare('PRAGMA table_info(users)').all();
if (!userCols.some(c => c.name === 'email')) {
  db.exec('ALTER TABLE users ADD COLUMN email TEXT');
}

// Security helpers
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function generateToken() {
  return crypto.randomBytes(24).toString('hex');
}

function slugifyId(input) {
  const cleaned = String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || ('survey-' + Date.now().toString(36));
}

// Seed default survey if database is empty
const surveyCount = db.prepare('SELECT COUNT(*) as count FROM surveys').get().count;
if (surveyCount === 0) {
  const now = Date.now();
  const sampleQuestions = [
    {
      id: 'q1',
      type: 'single_choice',
      title: 'ما هو الموعد الأنسب لتجمع المجموعة القادم؟',
      required: true,
      options: ['الخميس مساءً (8:00 م)', 'الجمعة عصرًا (4:30 م)', 'السبت مساءً (9:00 م)']
    },
    {
      id: 'q2',
      type: 'multiple_choice',
      title: 'ما الأنشطة التي تفضل وجودها؟ (يمكن اختيار أكثر من خيار)',
      required: true,
      options: ['بطولة بلايستيشن', 'عشاء جماعي', 'مباراة كرة قدم', 'جلسة قهوة وسوالف']
    },
    {
      id: 'q3',
      type: 'yes_no',
      title: 'هل تؤيد تقسيم التكلفة بالتساوي على جميع الحضور؟',
      required: true,
      options: ['نعم', 'لا']
    },
    {
      id: 'q4',
      type: 'rating',
      title: 'كيف تقيّم تنظيم التجمع السابق؟',
      required: true,
      scaleMax: 5
    },
    {
      id: 'q5',
      type: 'text',
      title: 'هل لديك أي اقتراحات أو ملاحظات إضافية؟',
      required: false
    }
  ];

  db.prepare(`
    INSERT INTO surveys (
      id, title, description, survey_type, questions_json,
      duration_label, starts_at, ends_at, status,
      results_visibility, allow_edit_vote, is_anonymous, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'weekend-meetup',
    'استبيان تنظيم التجمع القادم',
    'نموذج تجريبي يجمع كل أنواع الأسئلة (اختيار واحد، متعدد، نعم/لا، تقييم نجوم، ورأي مفتوح). شارك برأيك قبل انتهاء المدة.',
    'full_survey',
    JSON.stringify(sampleQuestions),
    '48 ساعة',
    now,
    now + 48 * 60 * 60 * 1000,
    'active',
    'always',
    1,
    0,
    now
  );
}

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Auth helpers
function getUserFromRequest(req) {
  const token = req.headers['x-user-token'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const session = db.prepare('SELECT user_id, expires_at FROM user_sessions WHERE token = ?').get(token);
  if (!session || session.expires_at < Date.now()) {
    if (session) db.prepare('DELETE FROM user_sessions WHERE token = ?').run(token);
    return null;
  }
  const user = db.prepare('SELECT id, username, display_name, email, created_at FROM users WHERE id = ?').get(session.user_id);
  return user || null;
}

function isValidAdminRequest(req) {
  const pin = req.headers['x-admin-pin'];
  const token = req.headers['x-admin-token'];
  if (pin && pin === ADMIN_PIN) return true;
  if (token) {
    const session = db.prepare('SELECT expires_at FROM admin_sessions WHERE token = ?').get(token);
    if (session && session.expires_at > Date.now()) return true;
  }
  return false;
}

function adminAuth(req, res, next) {
  if (!isValidAdminRequest(req)) {
    return res.status(401).json({ error: 'صلاحية المشرف مطلوبة (رمز الدخول غير صحيح أو الجلسة منتهية)' });
  }
  next();
}

// Compute effective status and auto-expire if past ends_at
function syncSurveyExpiry(survey) {
  if (!survey) return survey;
  if (survey.status === 'active' && survey.ends_at && Date.now() >= survey.ends_at) {
    db.prepare("UPDATE surveys SET status = 'expired' WHERE id = ? AND status = 'active'").run(survey.id);
    survey.status = 'expired';
  }
  return survey;
}

// Compute analytics per question
function computeAnalytics(questions, responses, isAnonymous) {
  const totalResponses = responses.length;
  const questionStats = questions.map((q) => {
    const stat = {
      id: q.id,
      type: q.type,
      title: q.title,
      totalAnswered: 0
    };

    if (q.type === 'single_choice' || q.type === 'yes_no') {
      const options = q.type === 'yes_no' ? (q.options && q.options.length === 2 ? q.options : ['نعم', 'لا']) : (q.options || []);
      const counts = {};
      options.forEach(opt => { counts[opt] = 0; });

      responses.forEach(r => {
        const val = r.answers[q.id];
        if (typeof val === 'string' && Object.prototype.hasOwnProperty.call(counts, val)) {
          counts[val]++;
          stat.totalAnswered++;
        }
      });

      stat.breakdown = options.map(opt => ({
        label: opt,
        count: counts[opt],
        percentage: stat.totalAnswered > 0 ? Math.round((counts[opt] / stat.totalAnswered) * 100) : 0
      }));
    } else if (q.type === 'multiple_choice') {
      const options = q.options || [];
      const counts = {};
      options.forEach(opt => { counts[opt] = 0; });

      responses.forEach(r => {
        const val = r.answers[q.id];
        if (Array.isArray(val) && val.length > 0) {
          stat.totalAnswered++;
          const uniqueSelected = [...new Set(val)];
          uniqueSelected.forEach(item => {
            if (Object.prototype.hasOwnProperty.call(counts, item)) counts[item]++;
          });
        }
      });

      stat.breakdown = options.map(opt => ({
        label: opt,
        count: counts[opt],
        percentage: totalResponses > 0 ? Math.round((counts[opt] / totalResponses) * 100) : 0
      }));
    } else if (q.type === 'rating') {
      const scaleMax = Number(q.scaleMax) === 10 ? 10 : 5;
      const dist = {};
      for (let i = 1; i <= scaleMax; i++) dist[i] = 0;
      let sum = 0;

      responses.forEach(r => {
        const num = Number(r.answers[q.id]);
        if (Number.isInteger(num) && num >= 1 && num <= scaleMax) {
          dist[num]++;
          sum += num;
          stat.totalAnswered++;
        }
      });

      stat.scaleMax = scaleMax;
      stat.average = stat.totalAnswered > 0 ? Number((sum / stat.totalAnswered).toFixed(2)) : 0;
      stat.distribution = Object.keys(dist).map(k => ({
        score: Number(k),
        count: dist[k],
        percentage: stat.totalAnswered > 0 ? Math.round((dist[k] / stat.totalAnswered) * 100) : 0
      }));
    } else if (q.type === 'text') {
      const texts = [];
      responses.forEach(r => {
        const txt = typeof r.answers[q.id] === 'string' ? r.answers[q.id].trim() : '';
        if (txt) {
          stat.totalAnswered++;
          texts.push({
            text: txt,
            author: isAnonymous ? 'مشارك مجهول' : r.display_name,
            submittedAt: r.updated_at
          });
        }
      });
      stat.texts = texts.slice(0, 100);
    }

    return stat;
  });

  return {
    totalResponses,
    questionStats
  };
}

function buildSurveyPayload(surveyId, { user = null, isAdmin = false } = {}) {
  const raw = db.prepare('SELECT * FROM surveys WHERE id = ?').get(surveyId);
  if (!raw) return null;
  const survey = syncSurveyExpiry(raw);
  const questions = JSON.parse(survey.questions_json);

  const responseRows = db.prepare(`
    SELECT r.*, u.display_name, u.username, u.email
    FROM responses r
    JOIN users u ON r.user_id = u.id
    WHERE r.survey_id = ?
    ORDER BY r.updated_at DESC
  `).all(surveyId);

  const parsedResponses = responseRows.map(r => ({
    id: r.id,
    user_id: r.user_id,
    username: r.username,
    display_name: r.display_name,
    email: r.email || '',
    answers: JSON.parse(r.answers_json),
    submitted_at: r.submitted_at,
    updated_at: r.updated_at
  }));

  const userResponse = user ? parsedResponses.find(r => r.user_id === user.id) || null : null;
  const hasVoted = Boolean(userResponse);
  const isEnded = survey.status === 'closed' || survey.status === 'expired';

  let resultsVisible = false;
  if (isAdmin) {
    resultsVisible = true;
  } else if (survey.results_visibility === 'always') {
    resultsVisible = true;
  } else if (survey.results_visibility === 'after_vote') {
    resultsVisible = hasVoted || isEnded;
  } else if (survey.results_visibility === 'after_close') {
    resultsVisible = isEnded;
  } else {
    resultsVisible = false;
  }

  const analytics = resultsVisible
    ? computeAnalytics(questions, parsedResponses, Boolean(survey.is_anonymous) && !isAdmin)
    : { totalResponses: parsedResponses.length, questionStats: [] };

  const payload = {
    survey: {
      id: survey.id,
      title: survey.title,
      description: survey.description,
      survey_type: survey.survey_type,
      questions,
      duration_label: survey.duration_label,
      starts_at: survey.starts_at,
      ends_at: survey.ends_at,
      remaining_ms: survey.ends_at ? Math.max(0, survey.ends_at - Date.now()) : null,
      status: survey.status,
      results_visibility: survey.results_visibility,
      allow_edit_vote: Boolean(survey.allow_edit_vote),
      is_anonymous: Boolean(survey.is_anonymous),
      created_at: survey.created_at
    },
    totalResponses: parsedResponses.length,
    resultsVisible,
    analytics,
    hasVoted,
    myResponse: userResponse ? { answers: userResponse.answers, updated_at: userResponse.updated_at } : null
  };

  if (isAdmin) {
    payload.responses = parsedResponses;
  }

  return payload;
}

function getSurveysList() {
  const rows = db.prepare('SELECT * FROM surveys ORDER BY created_at DESC').all();
  return rows.map(row => {
    const s = syncSurveyExpiry(row);
    const count = db.prepare('SELECT COUNT(*) as count FROM responses WHERE survey_id = ?').get(s.id).count;
    const questions = JSON.parse(s.questions_json);
    return {
      id: s.id,
      title: s.title,
      description: s.description,
      survey_type: s.survey_type,
      questions_count: questions.length,
      duration_label: s.duration_label,
      starts_at: s.starts_at,
      ends_at: s.ends_at,
      remaining_ms: s.ends_at ? Math.max(0, s.ends_at - Date.now()) : null,
      status: s.status,
      results_visibility: s.results_visibility,
      allow_edit_vote: Boolean(s.allow_edit_vote),
      is_anonymous: Boolean(s.is_anonymous),
      totalResponses: count,
      created_at: s.created_at
    };
  });
}

function broadcastSurvey(surveyId) {
  const publicData = buildSurveyPayload(surveyId, { isAdmin: false });
  const adminData = buildSurveyPayload(surveyId, { isAdmin: true });
  if (publicData) io.to(`survey:${surveyId}`).emit('survey:update', publicData);
  if (adminData) io.to(`admin:${surveyId}`).emit('admin:survey:update', adminData);
  io.emit('surveys:list', getSurveysList());
}

// Background expiry monitor every 5s
setInterval(() => {
  const now = Date.now();
  const expiredRows = db.prepare("SELECT id FROM surveys WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at <= ?").all(now);
  if (expiredRows.length > 0) {
    expiredRows.forEach(row => {
      db.prepare("UPDATE surveys SET status = 'expired' WHERE id = ?").run(row.id);
      broadcastSurvey(row.id);
    });
  }
}, 5000);

// ==================== USER AUTH ROUTES ====================

app.post('/api/auth/register', (req, res) => {
  const fullName = String(req.body.fullName || req.body.displayName || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const rawUsername = String(req.body.username || '').trim();
  const password = String(req.body.password || '');

  if (fullName.length < 3) {
    return res.status(400).json({ error: 'يرجى كتابة الاسم بالكامل (3 أحرف على الأقل)' });
  }
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 4 خانات على الأقل' });
  }

  const existingEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(email);
  if (existingEmail) {
    return res.status(409).json({ error: 'هذا البريد الإلكتروني مسجل بالفعل، سجّل الدخول مباشرة' });
  }

  let username = rawUsername || email;
  if (db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)').get(username)) {
    username = `${email.split('@')[0]}_${crypto.randomBytes(2).toString('hex')}`;
  }

  const userId = 'u_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
  const { salt, hash } = hashPassword(password);
  const now = Date.now();

  db.prepare(`
    INSERT INTO users (id, username, display_name, email, password_hash, password_salt, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, username, fullName, email, hash, salt, now);

  const token = generateToken();
  const expiresAt = now + 30 * 24 * 60 * 60 * 1000;
  db.prepare('INSERT INTO user_sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(token, userId, now, expiresAt);

  res.json({
    token,
    user: { id: userId, username, display_name: fullName, email, created_at: now }
  });
});

app.post('/api/auth/login', (req, res) => {
  const identifier = String(req.body.email || req.body.username || '').trim();
  const password = String(req.body.password || '');

  if (!identifier || !password) {
    return res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني وكلمة المرور' });
  }

  const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)').get(identifier, identifier);
  if (!user || !verifyPassword(password, user.password_salt, user.password_hash)) {
    return res.status(401).json({ error: 'البريد الإلكتروني أو كلمة المرور غير صحيحة' });
  }

  const token = generateToken();
  const now = Date.now();
  const expiresAt = now + 30 * 24 * 60 * 60 * 1000;
  db.prepare('INSERT INTO user_sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(token, user.id, now, expiresAt);

  res.json({
    token,
    user: { id: user.id, username: user.username, display_name: user.display_name, email: user.email || '', created_at: user.created_at }
  });
});

app.post('/api/auth/logout', (req, res) => {
  const token = req.headers['x-user-token'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (token) db.prepare('DELETE FROM user_sessions WHERE token = ?').run(token);
  res.json({ success: true });
});

app.get('/api/auth/me', (req, res) => {
  const user = getUserFromRequest(req);
  res.json({ user });
});

// ==================== PUBLIC SURVEY ROUTES ====================

app.get('/api/surveys', (req, res) => {
  res.json({ surveys: getSurveysList() });
});

app.get('/api/surveys/:id', (req, res) => {
  const user = getUserFromRequest(req);
  const data = buildSurveyPayload(req.params.id, { user, isAdmin: false });
  if (!data) return res.status(404).json({ error: 'الاستبيان غير موجود' });
  res.json(data);
});

app.post('/api/surveys/:id/respond', (req, res) => {
  const user = getUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: 'يجب تسجيل الدخول بحساب مستخدم أولاً للمشاركة في الاستبيان' });
  }

  const surveyId = req.params.id;
  const raw = db.prepare('SELECT * FROM surveys WHERE id = ?').get(surveyId);
  if (!raw) return res.status(404).json({ error: 'الاستبيان غير موجود' });

  const survey = syncSurveyExpiry(raw);
  if (survey.status !== 'active') {
    return res.status(400).json({ error: survey.status === 'expired' ? 'انتهت مدة هذا الاستبيان' : 'تم إغلاق هذا الاستبيان' });
  }

  const existing = db.prepare('SELECT * FROM responses WHERE survey_id = ? AND user_id = ?').get(surveyId, user.id);
  if (existing && !survey.allow_edit_vote) {
    return res.status(409).json({ error: 'لقد قمت بالإجابة على هذا الاستبيان مسبقًا' });
  }

  const questions = JSON.parse(survey.questions_json);
  const submittedAnswers = req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
  const sanitizedAnswers = {};

  for (const q of questions) {
    const val = submittedAnswers[q.id];
    if (q.type === 'single_choice' || q.type === 'yes_no') {
      const allowed = q.type === 'yes_no' ? (q.options && q.options.length === 2 ? q.options : ['نعم', 'لا']) : (q.options || []);
      if (typeof val === 'string' && allowed.includes(val)) {
        sanitizedAnswers[q.id] = val;
      } else if (q.required) {
        return res.status(400).json({ error: `يرجى الإجابة على السؤال: ${q.title}` });
      }
    } else if (q.type === 'multiple_choice') {
      const allowed = q.options || [];
      const arr = Array.isArray(val) ? [...new Set(val.filter(item => typeof item === 'string' && allowed.includes(item)))] : [];
      if (arr.length > 0) {
        sanitizedAnswers[q.id] = arr;
      } else if (q.required) {
        return res.status(400).json({ error: `يرجى اختيار خيار واحد على الأقل في: ${q.title}` });
      }
    } else if (q.type === 'rating') {
      const scaleMax = Number(q.scaleMax) === 10 ? 10 : 5;
      const num = Number(val);
      if (Number.isInteger(num) && num >= 1 && num <= scaleMax) {
        sanitizedAnswers[q.id] = num;
      } else if (q.required) {
        return res.status(400).json({ error: `يرجى تحديد التقييم في: ${q.title}` });
      }
    } else if (q.type === 'text') {
      const str = typeof val === 'string' ? val.trim() : '';
      if (str.length > 0) {
        sanitizedAnswers[q.id] = str.slice(0, 1000);
      } else if (q.required) {
        return res.status(400).json({ error: `يرجى كتابة إجابة في: ${q.title}` });
      }
    }
  }

  const now = Date.now();
  if (existing) {
    db.prepare('UPDATE responses SET answers_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(sanitizedAnswers), now, existing.id);
  } else {
    const respId = 'r_' + now + '_' + crypto.randomBytes(3).toString('hex');
    db.prepare('INSERT INTO responses (id, survey_id, user_id, answers_json, submitted_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(respId, surveyId, user.id, JSON.stringify(sanitizedAnswers), now, now);
  }

  broadcastSurvey(surveyId);
  const updated = buildSurveyPayload(surveyId, { user, isAdmin: false });
  res.json({ success: true, updated: Boolean(existing), data: updated });
});

// ==================== ADMIN ROUTES ====================

app.post('/api/admin/verify', (req, res) => {
  const pin = String(req.body.pin || '');
  if (pin !== ADMIN_PIN) {
    return res.status(401).json({ error: 'رمز الأدمن غير صحيح' });
  }
  const token = generateToken();
  const now = Date.now();
  const expiresAt = now + 7 * 24 * 60 * 60 * 1000;
  db.prepare('INSERT INTO admin_sessions (token, created_at, expires_at) VALUES (?, ?, ?)').run(token, now, expiresAt);
  res.json({ success: true, token });
});

app.get('/api/admin/surveys', adminAuth, (req, res) => {
  const surveys = getSurveysList();
  const users = db.prepare('SELECT id, username, display_name, email, created_at FROM users ORDER BY created_at DESC').all();
  res.json({ surveys, users });
});

app.get('/api/admin/surveys/:id', adminAuth, (req, res) => {
  const data = buildSurveyPayload(req.params.id, { isAdmin: true });
  if (!data) return res.status(404).json({ error: 'الاستبيان غير موجود' });
  res.json(data);
});

function computeDurationFields({ durationPreset, customEndsAt, durationLabel }) {
  const now = Date.now();
  if (durationPreset === 'unlimited') {
    return { endsAt: null, label: durationLabel || 'مفتوح حتى الإغلاق اليدوي' };
  }
  if (durationPreset === 'custom' && customEndsAt) {
    const parsed = Number(customEndsAt);
    if (!Number.isFinite(parsed) || parsed <= now) {
      return { error: 'تاريخ الانتهاء المحدد يجب أن يكون في المستقبل' };
    }
    return { endsAt: parsed, label: durationLabel || 'تاريخ انتهاء محدد' };
  }
  const minutesMap = {
    '15m': { ms: 15 * 60 * 1000, label: '15 دقيقة' },
    '1h': { ms: 60 * 60 * 1000, label: 'ساعة واحدة' },
    '6h': { ms: 6 * 60 * 60 * 1000, label: '6 ساعات' },
    '24h': { ms: 24 * 60 * 60 * 1000, label: '24 ساعة' },
    '48h': { ms: 48 * 60 * 60 * 1000, label: '48 ساعة' },
    '7d': { ms: 7 * 24 * 60 * 60 * 1000, label: 'أسبوع كامل' }
  };
  const preset = minutesMap[durationPreset] || minutesMap['24h'];
  return { endsAt: now + preset.ms, label: durationLabel || preset.label };
}

function validateQuestionsList(questions) {
  if (!Array.isArray(questions) || questions.length === 0) {
    return { error: 'يجب إضافة سؤال واحد على الأقل في الاستبيان' };
  }
  const allowedTypes = new Set(['single_choice', 'multiple_choice', 'yes_no', 'rating', 'text']);
  const cleaned = [];

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const title = String(q.title || '').trim();
    if (!title) return { error: `عنوان السؤال رقم ${i + 1} مطلوب` };
    if (!allowedTypes.has(q.type)) return { error: `نوع السؤال غير مدعوم في السؤال رقم ${i + 1}` };

    const item = {
      id: String(q.id || `q${i + 1}_${crypto.randomBytes(2).toString('hex')}`),
      type: q.type,
      title,
      required: q.required !== false
    };

    if (q.type === 'single_choice' || q.type === 'multiple_choice') {
      const opts = Array.isArray(q.options) ? q.options.map(o => String(o).trim()).filter(Boolean) : [];
      if (opts.length < 2) return { error: `السؤال "${title}" يحتاج خيارين على الأقل` };
      item.options = [...new Set(opts)];
    } else if (q.type === 'yes_no') {
      const opts = Array.isArray(q.options) && q.options.length === 2 ? q.options.map(o => String(o).trim()).filter(Boolean) : ['نعم', 'لا'];
      item.options = opts.length === 2 ? opts : ['نعم', 'لا'];
    } else if (q.type === 'rating') {
      item.scaleMax = Number(q.scaleMax) === 10 ? 10 : 5;
    }

    cleaned.push(item);
  }

  return { questions: cleaned };
}

app.post('/api/admin/surveys', adminAuth, (req, res) => {
  const title = String(req.body.title || '').trim();
  const description = String(req.body.description || '').trim();
  const surveyType = String(req.body.surveyType || 'full_survey');
  const resultsVisibility = ['always', 'after_vote', 'after_close', 'admin_only'].includes(req.body.resultsVisibility)
    ? req.body.resultsVisibility
    : 'always';
  const allowEditVote = req.body.allowEditVote ? 1 : 0;
  const isAnonymous = req.body.isAnonymous ? 1 : 0;

  if (!title) return res.status(400).json({ error: 'عنوان الاستبيان مطلوب' });

  const qCheck = validateQuestionsList(req.body.questions);
  if (qCheck.error) return res.status(400).json({ error: qCheck.error });

  const dur = computeDurationFields({
    durationPreset: req.body.durationPreset || '24h',
    customEndsAt: req.body.customEndsAt,
    durationLabel: req.body.durationLabel
  });
  if (dur.error) return res.status(400).json({ error: dur.error });

  let id = req.body.customId ? slugifyId(req.body.customId) : slugifyId(title);
  if (db.prepare('SELECT id FROM surveys WHERE id = ?').get(id)) {
    id = `${id}-${Date.now().toString(36).slice(-4)}`;
  }

  const now = Date.now();
  db.prepare(`
    INSERT INTO surveys (
      id, title, description, survey_type, questions_json,
      duration_label, starts_at, ends_at, status,
      results_visibility, allow_edit_vote, is_anonymous, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
  `).run(
    id, title, description, surveyType, JSON.stringify(qCheck.questions),
    dur.label, now, dur.endsAt,
    resultsVisibility, allowEditVote, isAnonymous, now
  );

  db.prepare('INSERT INTO admin_logs (survey_id, action, details, timestamp) VALUES (?, ?, ?, ?)').run(
    id, 'إنشاء استبيان', `تم إنشاء "${title}" بمدة (${dur.label})`, now
  );

  io.emit('surveys:list', getSurveysList());
  res.json({ success: true, surveyId: id });
});

app.put('/api/admin/surveys/:id', adminAuth, (req, res) => {
  const surveyId = req.params.id;
  const existing = db.prepare('SELECT * FROM surveys WHERE id = ?').get(surveyId);
  if (!existing) return res.status(404).json({ error: 'الاستبيان غير موجود' });

  const title = String(req.body.title || existing.title).trim();
  const description = req.body.description !== undefined ? String(req.body.description).trim() : existing.description;
  const resultsVisibility = ['always', 'after_vote', 'after_close', 'admin_only'].includes(req.body.resultsVisibility)
    ? req.body.resultsVisibility
    : existing.results_visibility;
  const allowEditVote = req.body.allowEditVote !== undefined ? (req.body.allowEditVote ? 1 : 0) : existing.allow_edit_vote;
  const isAnonymous = req.body.isAnonymous !== undefined ? (req.body.isAnonymous ? 1 : 0) : existing.is_anonymous;

  let questionsJson = existing.questions_json;
  if (Array.isArray(req.body.questions)) {
    const qCheck = validateQuestionsList(req.body.questions);
    if (qCheck.error) return res.status(400).json({ error: qCheck.error });
    questionsJson = JSON.stringify(qCheck.questions);
  }

  let endsAt = existing.ends_at;
  let durationLabel = existing.duration_label;
  let status = existing.status;

  if (req.body.durationPreset) {
    const dur = computeDurationFields({
      durationPreset: req.body.durationPreset,
      customEndsAt: req.body.customEndsAt,
      durationLabel: req.body.durationLabel
    });
    if (dur.error) return res.status(400).json({ error: dur.error });
    endsAt = dur.endsAt;
    durationLabel = dur.label;
    if (status === 'expired') status = 'active';
  }

  db.prepare(`
    UPDATE surveys
    SET title = ?, description = ?, questions_json = ?,
        duration_label = ?, ends_at = ?, status = ?,
        results_visibility = ?, allow_edit_vote = ?, is_anonymous = ?
    WHERE id = ?
  `).run(title, description, questionsJson, durationLabel, endsAt, status, resultsVisibility, allowEditVote, isAnonymous, surveyId);

  broadcastSurvey(surveyId);
  res.json({ success: true });
});

app.post('/api/admin/surveys/:id/status', adminAuth, (req, res) => {
  const surveyId = req.params.id;
  const existing = db.prepare('SELECT * FROM surveys WHERE id = ?').get(surveyId);
  if (!existing) return res.status(404).json({ error: 'الاستبيان غير موجود' });

  const action = req.body.action; // 'close' | 'reopen' | 'extend_1h' | 'extend_24h'
  const now = Date.now();

  if (action === 'close') {
    db.prepare("UPDATE surveys SET status = 'closed' WHERE id = ?").run(surveyId);
  } else if (action === 'reopen') {
    let newEndsAt = existing.ends_at;
    let newLabel = existing.duration_label;
    if (newEndsAt && newEndsAt <= now) {
      newEndsAt = now + 24 * 60 * 60 * 1000;
      newLabel = 'تمديد 24 ساعة';
    }
    db.prepare("UPDATE surveys SET status = 'active', ends_at = ?, duration_label = ? WHERE id = ?").run(newEndsAt, newLabel, surveyId);
  } else if (action === 'extend_1h' || action === 'extend_24h') {
    const addMs = action === 'extend_1h' ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    const base = existing.ends_at && existing.ends_at > now ? existing.ends_at : now;
    const newEndsAt = base + addMs;
    const newLabel = action === 'extend_1h' ? `${existing.duration_label} (+1 ساعة)` : `${existing.duration_label} (+24 ساعة)`;
    db.prepare("UPDATE surveys SET status = 'active', ends_at = ?, duration_label = ? WHERE id = ?").run(newEndsAt, newLabel, surveyId);
  } else {
    return res.status(400).json({ error: 'إجراء غير معروف' });
  }

  broadcastSurvey(surveyId);
  res.json({ success: true });
});

app.delete('/api/admin/surveys/:id', adminAuth, (req, res) => {
  const surveyId = req.params.id;
  db.prepare('DELETE FROM responses WHERE survey_id = ?').run(surveyId);
  db.prepare('DELETE FROM surveys WHERE id = ?').run(surveyId);
  io.emit('surveys:list', getSurveysList());
  io.to(`survey:${surveyId}`).emit('survey:deleted');
  res.json({ success: true });
});

app.delete('/api/admin/surveys/:id/responses/:responseId', adminAuth, (req, res) => {
  db.prepare('DELETE FROM responses WHERE id = ? AND survey_id = ?').run(req.params.responseId, req.params.id);
  broadcastSurvey(req.params.id);
  res.json({ success: true });
});

app.delete('/api/admin/users/:userId', adminAuth, (req, res) => {
  const userId = req.params.userId;
  const affectedSurveys = db.prepare('SELECT DISTINCT survey_id FROM responses WHERE user_id = ?').all(userId);
  db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM responses WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  affectedSurveys.forEach(s => broadcastSurvey(s.survey_id));
  res.json({ success: true });
});

// ==================== PAGE ROUTES ====================

app.get('/s/:id', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/admin/:id', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ==================== SOCKET.IO ====================

io.on('connection', (socket) => {
  socket.emit('surveys:list', getSurveysList());

  socket.on('join:survey', (surveyId) => {
    socket.join(`survey:${surveyId}`);
    const data = buildSurveyPayload(surveyId, { isAdmin: false });
    if (data) socket.emit('survey:update', data);
  });

  socket.on('join:admin', ({ surveyId, pin, token }) => {
    let ok = false;
    if (pin && pin === ADMIN_PIN) ok = true;
    else if (token) {
      const s = db.prepare('SELECT expires_at FROM admin_sessions WHERE token = ?').get(token);
      if (s && s.expires_at > Date.now()) ok = true;
    }

    if (!ok) {
      socket.emit('admin:error', 'صلاحية غير صحيحة');
      return;
    }
    if (surveyId) {
      socket.join(`admin:${surveyId}`);
      const data = buildSurveyPayload(surveyId, { isAdmin: true });
      if (data) socket.emit('admin:survey:update', data);
    }
  });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Survey Hub server running at http://localhost:${PORT}`);
    console.log(`Public Page: http://localhost:${PORT}/`);
    console.log(`Admin Dashboard: http://localhost:${PORT}/admin`);
  });
}

module.exports = { app, server, db };
