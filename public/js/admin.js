// Admin Survey Builder & Analytics Dashboard
let socket;
let adminToken = localStorage.getItem('survey_admin_token') || '';
let adminSurveys = [];
let adminUsers = [];
let selectedSurveyId = null;
let selectedSurveyPayload = null;
let editingSurveyId = null;
let builderQuestions = [];

const Q_TYPE_NAMES = {
  single_choice: 'اختيار واحد',
  multiple_choice: 'اختيار متعدد',
  yes_no: 'نعم / لا',
  rating: 'تقييم / مقياس',
  text: 'نص مفتوح'
};

// Elements
const loginModal = document.getElementById('loginModal');
const adminPinInput = document.getElementById('adminPinInput');
const submitPinBtn = document.getElementById('submitPinBtn');
const pinErrorMsg = document.getElementById('pinErrorMsg');
const adminMainContent = document.getElementById('adminMainContent');
const adminLogoutBtn = document.getElementById('adminLogoutBtn');

const navSurveysTab = document.getElementById('navSurveysTab');
const navUsersTab = document.getElementById('navUsersTab');
const usersCountBadge = document.getElementById('usersCountBadge');
const surveysAdminSection = document.getElementById('surveysAdminSection');
const usersAdminSection = document.getElementById('usersAdminSection');

const adminSurveysList = document.getElementById('adminSurveysList');
const noSurveySelectedBox = document.getElementById('noSurveySelectedBox');
const selectedSurveyPanel = document.getElementById('selectedSurveyPanel');
const admDetailStatus = document.getElementById('admDetailStatus');
const admDetailDuration = document.getElementById('admDetailDuration');
const admDetailTitle = document.getElementById('admDetailTitle');
const admDetailDesc = document.getElementById('admDetailDesc');
const admTotalResponses = document.getElementById('admTotalResponses');
const admAnalyticsList = document.getElementById('admAnalyticsList');
const admResponsesTbody = document.getElementById('admResponsesTbody');
const adminUsersTbody = document.getElementById('adminUsersTbody');

// Action buttons
const openNewSurveyBtn = document.getElementById('openNewSurveyBtn');
const btnCopyShareLink = document.getElementById('btnCopyShareLink');
const btnEditSurvey = document.getElementById('btnEditSurvey');
const btnToggleClose = document.getElementById('btnToggleClose');
const btnExtend24h = document.getElementById('btnExtend24h');
const btnExportCsv = document.getElementById('btnExportCsv');
const btnDeleteSurvey = document.getElementById('btnDeleteSurvey');

// Builder Modal
const builderModal = document.getElementById('builderModal');
const builderModalTitle = document.getElementById('builderModalTitle');
const closeBuilderBtn = document.getElementById('closeBuilderBtn');
const cancelBuilderBtn = document.getElementById('cancelBuilderBtn');
const saveBuilderBtn = document.getElementById('saveBuilderBtn');
const templatesBar = document.getElementById('templatesBar');
const bTitle = document.getElementById('bTitle');
const bType = document.getElementById('bType');
const bDesc = document.getElementById('bDesc');
const bDurationPreset = document.getElementById('bDurationPreset');
const bDurationLabel = document.getElementById('bDurationLabel');
const bCustomEndWrapper = document.getElementById('bCustomEndWrapper');
const bCustomEndInput = document.getElementById('bCustomEndInput');
const bResultsVisibility = document.getElementById('bResultsVisibility');
const bAllowEdit = document.getElementById('bAllowEdit');
const bAnonymous = document.getElementById('bAnonymous');
const builderQuestionsList = document.getElementById('builderQuestionsList');
const builderErrorMsg = document.getElementById('builderErrorMsg');

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function adminHeaders() {
  return {
    'Content-Type': 'application/json',
    'x-admin-token': adminToken
  };
}

// ==================== AUTH ====================

async function verifyPin(pin) {
  pinErrorMsg.classList.add('hidden');
  try {
    const res = await fetch('/api/admin/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin })
    });
    const data = await res.json();
    if (res.ok && data.token) {
      adminToken = data.token;
      localStorage.setItem('survey_admin_token', adminToken);
      onAdminAuthenticated();
    } else {
      pinErrorMsg.classList.remove('hidden');
    }
  } catch (e) {
    pinErrorMsg.textContent = 'خطأ في الاتصال بالخادم';
    pinErrorMsg.classList.remove('hidden');
  }
}

async function checkStoredAdminToken() {
  if (!adminToken) return;
  const res = await fetch('/api/admin/surveys', { headers: { 'x-admin-token': adminToken } });
  if (res.ok) {
    const data = await res.json();
    onAdminAuthenticated(data);
  } else {
    adminToken = '';
    localStorage.removeItem('survey_admin_token');
  }
}

function onAdminAuthenticated(initialData = null) {
  loginModal.classList.add('hidden');
  adminMainContent.classList.remove('hidden');
  adminLogoutBtn.classList.remove('hidden');
  initSocket();
  if (initialData) {
    adminSurveys = initialData.surveys || [];
    adminUsers = initialData.users || [];
    renderSurveysSidebar();
    renderUsersTable();
    if (!selectedSurveyId && adminSurveys.length > 0) {
      selectSurvey(adminSurveys[0].id);
    }
  } else {
    loadAdminOverview();
  }
}

submitPinBtn.addEventListener('click', () => verifyPin(adminPinInput.value.trim()));
adminPinInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') verifyPin(adminPinInput.value.trim()); });
adminLogoutBtn.addEventListener('click', () => {
  adminToken = '';
  localStorage.removeItem('survey_admin_token');
  location.reload();
});

// ==================== TABS ====================

navSurveysTab.addEventListener('click', () => {
  navSurveysTab.className = 'px-4 py-2 rounded-lg font-black bg-emerald-500/20 text-emerald-400 transition';
  navUsersTab.className = 'px-4 py-2 rounded-lg font-bold text-slate-400 hover:text-white transition';
  surveysAdminSection.classList.remove('hidden');
  usersAdminSection.classList.add('hidden');
});

navUsersTab.addEventListener('click', () => {
  navUsersTab.className = 'px-4 py-2 rounded-lg font-black bg-emerald-500/20 text-emerald-400 transition';
  navSurveysTab.className = 'px-4 py-2 rounded-lg font-bold text-slate-400 hover:text-white transition';
  usersAdminSection.classList.remove('hidden');
  surveysAdminSection.classList.add('hidden');
});

// ==================== DATA LOADING ====================

async function loadAdminOverview() {
  const res = await fetch('/api/admin/surveys', { headers: { 'x-admin-token': adminToken } });
  if (!res.ok) return;
  const data = await res.json();
  adminSurveys = data.surveys || [];
  adminUsers = data.users || [];
  renderSurveysSidebar();
  renderUsersTable();

  if (selectedSurveyId && adminSurveys.some(s => s.id === selectedSurveyId)) {
    loadSelectedSurvey(selectedSurveyId);
  } else if (adminSurveys.length > 0) {
    selectSurvey(adminSurveys[0].id);
  } else {
    selectedSurveyId = null;
    selectedSurveyPanel.classList.add('hidden');
    noSurveySelectedBox.classList.remove('hidden');
  }
}

function renderSurveysSidebar() {
  adminSurveysList.innerHTML = '';
  if (adminSurveys.length === 0) {
    adminSurveysList.innerHTML = '<div class="text-xs text-slate-500 p-4 glass-card rounded-xl">لا توجد استبيانات بعد</div>';
    return;
  }

  adminSurveys.forEach(s => {
    const isSel = s.id === selectedSurveyId;
    const statusMap = {
      active: { txt: 'نشط', cls: 'text-emerald-400 bg-emerald-500/15' },
      expired: { txt: 'منتهي', cls: 'text-amber-300 bg-amber-500/15' },
      closed: { txt: 'مغلق', cls: 'text-rose-300 bg-rose-500/15' }
    };
    const st = statusMap[s.status] || statusMap.closed;

    const item = document.createElement('div');
    item.className = `glass-card rounded-xl p-3.5 cursor-pointer border transition ${isSel ? 'border-emerald-500 bg-emerald-500/10' : 'border-slate-800 hover:border-slate-600'}`;
    item.innerHTML = `
      <div class="flex items-center justify-between gap-2 mb-1">
        <span class="text-[10px] font-black px-2 py-0.5 rounded-md ${st.cls}">${st.txt}</span>
        <span class="text-[11px] font-num text-slate-400">${s.totalResponses} إجابة</span>
      </div>
      <div class="font-bold text-sm text-white truncate">${escapeHtml(s.title)}</div>
      <div class="text-[11px] text-slate-400 mt-1">المدة: ${escapeHtml(s.duration_label)}</div>
    `;
    item.addEventListener('click', () => selectSurvey(s.id));
    adminSurveysList.appendChild(item);
  });
}

function selectSurvey(surveyId) {
  selectedSurveyId = surveyId;
  renderSurveysSidebar();
  if (socket && socket.connected) {
    socket.emit('join:admin', { surveyId, token: adminToken });
  }
  loadSelectedSurvey(surveyId);
}

async function loadSelectedSurvey(surveyId) {
  const res = await fetch(`/api/admin/surveys/${surveyId}`, { headers: { 'x-admin-token': adminToken } });
  if (!res.ok) return;
  const payload = await res.json();
  renderSelectedSurvey(payload);
}

function renderSelectedSurvey(payload) {
  selectedSurveyPayload = payload;
  const { survey, totalResponses, analytics, responses } = payload;

  noSurveySelectedBox.classList.add('hidden');
  selectedSurveyPanel.classList.remove('hidden');

  admDetailTitle.textContent = survey.title;
  admDetailDesc.textContent = survey.description || 'بدون وصف';
  admTotalResponses.textContent = totalResponses;

  if (survey.status === 'active') {
    admDetailStatus.className = 'px-2.5 py-0.5 rounded-full text-xs font-black bg-emerald-500/20 text-emerald-400';
    admDetailStatus.textContent = 'نشط ومفتوح';
    btnToggleClose.innerHTML = '<i data-lucide="lock" class="w-3.5 h-3.5"></i><span>إغلاق الاستبيان</span>';
  } else if (survey.status === 'expired') {
    admDetailStatus.className = 'px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-500/20 text-amber-300';
    admDetailStatus.textContent = 'منتهي المدة';
    btnToggleClose.innerHTML = '<i data-lucide="unlock" class="w-3.5 h-3.5"></i><span>إعادة فتح (+24س)</span>';
  } else {
    admDetailStatus.className = 'px-2.5 py-0.5 rounded-full text-xs font-black bg-rose-500/20 text-rose-300';
    admDetailStatus.textContent = 'مغلق يدويًا';
    btnToggleClose.innerHTML = '<i data-lucide="unlock" class="w-3.5 h-3.5"></i><span>إعادة فتح</span>';
  }

  admDetailDuration.textContent = survey.ends_at
    ? `المدة: ${survey.duration_label} (ينتهي ${new Date(survey.ends_at).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })})`
    : `المدة: ${survey.duration_label}`;

  renderAdminAnalytics(analytics);
  renderAdminResponsesTable(survey.questions, responses || []);
  if (window.lucide) lucide.createIcons();
}

function renderAdminAnalytics(analytics) {
  admAnalyticsList.innerHTML = '';
  (analytics.questionStats || []).forEach((stat, idx) => {
    const card = document.createElement('div');
    card.className = 'glass-card rounded-xl p-4 space-y-2.5';
    let html = `
      <div class="flex items-center justify-between text-xs">
        <span class="font-bold text-white">${idx + 1}. ${escapeHtml(stat.title)}</span>
        <span class="text-slate-400">${stat.totalAnswered} إجابة</span>
      </div>
    `;

    if (stat.type === 'single_choice' || stat.type === 'multiple_choice' || stat.type === 'yes_no') {
      html += '<div class="space-y-1.5">';
      (stat.breakdown || []).forEach(b => {
        html += `
          <div class="text-xs space-y-0.5">
            <div class="flex justify-between">
              <span class="text-slate-300">${escapeHtml(b.label)}</span>
              <span class="font-num text-emerald-400 font-bold">${b.percentage}% (${b.count})</span>
            </div>
            <div class="h-2 bg-slate-800 rounded-full overflow-hidden">
              <div class="h-full bg-emerald-500 rounded-full" style="width:${b.percentage}%"></div>
            </div>
          </div>
        `;
      });
      html += '</div>';
    } else if (stat.type === 'rating') {
      html += `<div class="text-xs font-bold text-amber-300">المتوسط: <span class="font-num text-base">${stat.average}</span> / ${stat.scaleMax}</div>`;
    } else if (stat.type === 'text') {
      const texts = stat.texts || [];
      html += texts.length
        ? `<div class="space-y-1.5 max-h-40 overflow-y-auto">${texts.map(t => `<div class="bg-slate-900 p-2 rounded-lg text-xs text-slate-300 border border-slate-800"><b>${escapeHtml(t.author)}:</b> ${escapeHtml(t.text)}</div>`).join('')}</div>`
        : '<div class="text-xs text-slate-500">لا توجد ردود نصية</div>';
    }

    card.innerHTML = html;
    admAnalyticsList.appendChild(card);
  });
}

function renderAdminResponsesTable(questions, responses) {
  admResponsesTbody.innerHTML = '';
  if (responses.length === 0) {
    admResponsesTbody.innerHTML = '<tr><td colspan="5" class="text-center py-6 text-slate-500">لا توجد إجابات مسجلة بعد</td></tr>';
    return;
  }

  responses.forEach((r, idx) => {
    const summaryParts = questions.map(q => {
      const ans = r.answers[q.id];
      if (ans === undefined || ans === null) return null;
      const formatted = Array.isArray(ans) ? ans.join('، ') : String(ans);
      return `${q.title.slice(0, 22)}: <b>${escapeHtml(formatted)}</b>`;
    }).filter(Boolean);

    const tr = document.createElement('tr');
    tr.className = 'border-b border-slate-800/60 hover:bg-slate-900/40';
    tr.innerHTML = `
      <td class="py-2 px-2 font-num text-slate-500">${idx + 1}</td>
      <td class="py-2 px-2">
        <div class="font-bold text-white">${escapeHtml(r.display_name)}</div>
        <div class="text-[10px] text-slate-400" dir="ltr">${escapeHtml(r.email || r.username)}</div>
      </td>
      <td class="py-2 px-2 text-[11px] text-slate-300 max-w-xs">${summaryParts.join(' · ')}</td>
      <td class="py-2 px-2 text-[11px] text-slate-400">${new Date(r.updated_at).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })}</td>
      <td class="py-2 px-2 text-center">
        <button class="del-resp-btn p-1 text-rose-400 hover:text-rose-300" data-rid="${r.id}"><i data-lucide="trash" class="w-3.5 h-3.5"></i></button>
      </td>
    `;
    admResponsesTbody.appendChild(tr);
  });

  document.querySelectorAll('.del-resp-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('هل تريد حذف هذه الإجابة؟')) return;
      await fetch(`/api/admin/surveys/${selectedSurveyId}/responses/${btn.dataset.rid}`, {
        method: 'DELETE',
        headers: adminHeaders()
      });
      loadAdminOverview();
    });
  });
}

function renderUsersTable() {
  usersCountBadge.textContent = adminUsers.length;
  adminUsersTbody.innerHTML = '';
  if (adminUsers.length === 0) {
    adminUsersTbody.innerHTML = '<tr><td colspan="5" class="text-center py-6 text-slate-500">لا يوجد مستخدمون مسجلون بعد</td></tr>';
    return;
  }

  adminUsers.forEach((u, idx) => {
    const tr = document.createElement('tr');
    tr.className = 'border-b border-slate-800/60';
    tr.innerHTML = `
      <td class="py-2.5 px-3 font-num text-slate-500">${idx + 1}</td>
      <td class="py-2.5 px-3 font-bold text-white">${escapeHtml(u.display_name)}</td>
      <td class="py-2.5 px-3 text-slate-300" dir="ltr">${escapeHtml(u.email || u.username)}</td>
      <td class="py-2.5 px-3 text-slate-400">${new Date(u.created_at).toLocaleDateString('ar-EG')}</td>
      <td class="py-2.5 px-3 text-center">
        <button class="del-user-btn px-2 py-1 rounded bg-rose-950/50 text-rose-300 border border-rose-800/40" data-uid="${u.id}">حذف</button>
      </td>
    `;
    adminUsersTbody.appendChild(tr);
  });

  document.querySelectorAll('.del-user-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('حذف المستخدم سيحذف جميع إجاباته أيضًا. هل أنت متأكد؟')) return;
      await fetch(`/api/admin/users/${btn.dataset.uid}`, {
        method: 'DELETE',
        headers: adminHeaders()
      });
      loadAdminOverview();
    });
  });
}

// ==================== SURVEY ACTIONS ====================

btnCopyShareLink.addEventListener('click', () => {
  if (!selectedSurveyId) return;
  const link = `${window.location.origin}/s/${selectedSurveyId}`;
  navigator.clipboard?.writeText(link);
  alert(`تم نسخ رابط الاستبيان:\n${link}`);
});

btnToggleClose.addEventListener('click', async () => {
  if (!selectedSurveyPayload) return;
  const action = selectedSurveyPayload.survey.status === 'active' ? 'close' : 'reopen';
  await fetch(`/api/admin/surveys/${selectedSurveyId}/status`, {
    method: 'POST',
    headers: adminHeaders(),
    body: JSON.stringify({ action })
  });
  loadAdminOverview();
});

btnExtend24h.addEventListener('click', async () => {
  if (!selectedSurveyId) return;
  await fetch(`/api/admin/surveys/${selectedSurveyId}/status`, {
    method: 'POST',
    headers: adminHeaders(),
    body: JSON.stringify({ action: 'extend_24h' })
  });
  loadAdminOverview();
});

btnDeleteSurvey.addEventListener('click', async () => {
  if (!selectedSurveyId || !confirm('هل أنت متأكد من حذف الاستبيان وجميع ردوده نهائيًا؟')) return;
  await fetch(`/api/admin/surveys/${selectedSurveyId}`, {
    method: 'DELETE',
    headers: adminHeaders()
  });
  selectedSurveyId = null;
  loadAdminOverview();
});

btnExportCsv.addEventListener('click', () => {
  if (!selectedSurveyPayload) return;
  const { survey, responses } = selectedSurveyPayload;
  const headers = ['الاسم بالكامل', 'البريد الإلكتروني', 'الوقت', ...survey.questions.map(q => q.title)];
  const rows = (responses || []).map(r => [
    r.display_name,
    r.email || r.username,
    new Date(r.updated_at).toISOString(),
    ...survey.questions.map(q => {
      const v = r.answers[q.id];
      return Array.isArray(v) ? v.join(' | ') : (v ?? '');
    })
  ]);

  const csvContent = '\uFEFF' + [headers, ...rows]
    .map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${survey.id}-responses.csv`;
  a.click();
});

// ==================== SURVEY BUILDER ====================

function openBuilder(existingPayload = null) {
  builderErrorMsg.classList.add('hidden');
  if (existingPayload) {
    const s = existingPayload.survey;
    editingSurveyId = s.id;
    builderModalTitle.textContent = `تعديل الاستبيان: ${s.title}`;
    templatesBar.classList.add('hidden');
    bTitle.value = s.title;
    bType.value = s.survey_type;
    bDesc.value = s.description || '';
    bDurationPreset.value = '';
    bDurationLabel.value = s.duration_label || '';
    bResultsVisibility.value = s.results_visibility;
    bAllowEdit.checked = s.allow_edit_vote;
    bAnonymous.checked = s.is_anonymous;
    builderQuestions = JSON.parse(JSON.stringify(s.questions));
  } else {
    editingSurveyId = null;
    builderModalTitle.textContent = 'إنشاء استبيان جديد';
    templatesBar.classList.remove('hidden');
    bTitle.value = '';
    bType.value = 'full_survey';
    bDesc.value = '';
    bDurationPreset.value = '24h';
    bDurationLabel.value = '';
    bCustomEndWrapper.classList.add('hidden');
    bResultsVisibility.value = 'always';
    bAllowEdit.checked = false;
    bAnonymous.checked = false;
    builderQuestions = [
      { id: 'q1', type: 'single_choice', title: '', required: true, options: ['الخيار الأول', 'الخيار الثاني'] }
    ];
  }
  renderBuilderQuestions();
  builderModal.classList.remove('hidden');
}

openNewSurveyBtn.addEventListener('click', () => openBuilder(null));
btnEditSurvey.addEventListener('click', () => {
  if (selectedSurveyPayload) openBuilder(selectedSurveyPayload);
});
closeBuilderBtn.addEventListener('click', () => builderModal.classList.add('hidden'));
cancelBuilderBtn.addEventListener('click', () => builderModal.classList.add('hidden'));

bDurationPreset.addEventListener('change', () => {
  bCustomEndWrapper.classList.toggle('hidden', bDurationPreset.value !== 'custom');
});

// Templates
document.querySelectorAll('.tpl-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const tpl = btn.dataset.tpl;
    bType.value = tpl;
    if (tpl === 'poll') {
      bTitle.value = 'تصويت سريع: ما هو اختيارك المفضل؟';
      bDesc.value = 'اختر خيارًا واحدًا فقط قبل انتهاء المهلة.';
      builderQuestions = [{ id: 'q1', type: 'single_choice', title: 'اختر الخيار الأنسب لك:', required: true, options: ['الخيار الأول', 'الخيار الثاني', 'الخيار الثالث'] }];
    } else if (tpl === 'yes_no') {
      bTitle.value = 'استطلاع قرار: هل توافق على المقترح؟';
      bDesc.value = 'صوّت بنعم أو لا لحسم القرار.';
      builderQuestions = [{ id: 'q1', type: 'yes_no', title: 'هل توافق على تنفيذ المقترح؟', required: true, options: ['نعم', 'لا'] }];
    } else if (tpl === 'rating') {
      bTitle.value = 'تقييم جودة الخدمة / التنظيم';
      bDesc.value = 'قيّم تجربتك من 1 إلى 5 نجوم.';
      builderQuestions = [
        { id: 'q1', type: 'rating', title: 'التقييم العام (من 5 نجوم):', required: true, scaleMax: 5 },
        { id: 'q2', type: 'text', title: 'ما الذي تقترحه للتحسين؟', required: false }
      ];
    } else if (tpl === 'text') {
      bTitle.value = 'صندوق الآراء والمقترحات';
      bDesc.value = 'اكتب رأيك أو مقترحك بحرية.';
      builderQuestions = [{ id: 'q1', type: 'text', title: 'اكتب مقترحك أو ملاحظتك هنا:', required: true }];
    } else {
      bTitle.value = 'استبيان شامل متعدد الأسئلة';
      bDesc.value = 'استبيان متكامل يجمع كل أنواع الأسئلة.';
      builderQuestions = [
        { id: 'q1', type: 'single_choice', title: 'سؤال اختيار واحد:', required: true, options: ['خيار أ', 'خيار ب'] },
        { id: 'q2', type: 'multiple_choice', title: 'سؤال اختيار متعدد:', required: true, options: ['نقطة 1', 'نقطة 2', 'نقطة 3'] },
        { id: 'q3', type: 'yes_no', title: 'سؤال نعم أو لا:', required: true, options: ['نعم', 'لا'] },
        { id: 'q4', type: 'rating', title: 'سؤال تقييم (1-5):', required: true, scaleMax: 5 },
        { id: 'q5', type: 'text', title: 'ملاحظات إضافية:', required: false }
      ];
    }
    renderBuilderQuestions();
  });
});

// Add question button
document.querySelectorAll('.add-q-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const qtype = btn.dataset.qtype;
    const base = {
      id: 'q_' + Date.now().toString(36).slice(-4),
      type: qtype,
      title: '',
      required: qtype !== 'text'
    };
    if (qtype === 'single_choice' || qtype === 'multiple_choice') {
      base.options = ['خيار 1', 'خيار 2'];
    } else if (qtype === 'yes_no') {
      base.options = ['نعم', 'لا'];
    } else if (qtype === 'rating') {
      base.scaleMax = 5;
    }
    builderQuestions.push(base);
    renderBuilderQuestions();
  });
});

function renderBuilderQuestions() {
  builderQuestionsList.innerHTML = '';
  builderQuestions.forEach((q, idx) => {
    const box = document.createElement('div');
    box.className = 'bg-slate-900/90 border border-slate-700/80 rounded-xl p-3.5 space-y-2.5';

    let extraHtml = '';
    if (q.type === 'single_choice' || q.type === 'multiple_choice') {
      extraHtml = `
        <div class="space-y-1.5">
          <div class="text-[11px] text-slate-400 font-bold">الخيارات:</div>
          ${(q.options || []).map((opt, oIdx) => `
            <div class="flex items-center gap-1.5">
              <input type="text" class="q-opt-input flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white" data-qidx="${idx}" data-oidx="${oIdx}" value="${escapeHtml(opt)}">
              <button type="button" class="del-opt-btn text-rose-400 px-1.5" data-qidx="${idx}" data-oidx="${oIdx}">✕</button>
            </div>
          `).join('')}
          <button type="button" class="add-opt-btn text-[11px] text-emerald-400 font-bold" data-qidx="${idx}">+ إضافة خيار</button>
        </div>
      `;
    } else if (q.type === 'rating') {
      extraHtml = `
        <div class="flex items-center gap-2 text-[11px]">
          <span class="text-slate-400">نطاق التقييم:</span>
          <select class="q-scale-select bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-white" data-qidx="${idx}">
            <option value="5" ${q.scaleMax !== 10 ? 'selected' : ''}>5 نجوم (1 - 5)</option>
            <option value="10" ${q.scaleMax === 10 ? 'selected' : ''}>مقياس رقمي (1 - 10)</option>
          </select>
        </div>
      `;
    }

    box.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <span class="px-2 py-0.5 rounded bg-slate-800 text-emerald-300 font-bold text-[11px]">
          ${idx + 1}. ${Q_TYPE_NAMES[q.type]}
        </span>
        <div class="flex items-center gap-2">
          <label class="flex items-center gap-1 text-[11px] text-slate-300">
            <input type="checkbox" class="q-req-check accent-emerald-500" data-qidx="${idx}" ${q.required ? 'checked' : ''}> إلزامي
          </label>
          <button type="button" class="del-q-btn text-rose-400 hover:text-rose-300 text-xs font-bold" data-qidx="${idx}">حذف</button>
        </div>
      </div>
      <input type="text" class="q-title-input w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white" data-qidx="${idx}" placeholder="اكتب نص السؤال هنا..." value="${escapeHtml(q.title)}">
      ${extraHtml}
    `;
    builderQuestionsList.appendChild(box);
  });

  // Bind listeners
  builderQuestionsList.querySelectorAll('.q-title-input').forEach(inp => {
    inp.addEventListener('input', (e) => {
      builderQuestions[Number(e.target.dataset.qidx)].title = e.target.value;
    });
  });
  builderQuestionsList.querySelectorAll('.q-req-check').forEach(chk => {
    chk.addEventListener('change', (e) => {
      builderQuestions[Number(e.target.dataset.qidx)].required = e.target.checked;
    });
  });
  builderQuestionsList.querySelectorAll('.q-scale-select').forEach(sel => {
    sel.addEventListener('change', (e) => {
      builderQuestions[Number(e.target.dataset.qidx)].scaleMax = Number(e.target.value);
    });
  });
  builderQuestionsList.querySelectorAll('.q-opt-input').forEach(inp => {
    inp.addEventListener('input', (e) => {
      builderQuestions[Number(e.target.dataset.qidx)].options[Number(e.target.dataset.oidx)] = e.target.value;
    });
  });
  builderQuestionsList.querySelectorAll('.add-opt-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const q = builderQuestions[Number(e.target.dataset.qidx)];
      q.options.push(`خيار ${q.options.length + 1}`);
      renderBuilderQuestions();
    });
  });
  builderQuestionsList.querySelectorAll('.del-opt-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const q = builderQuestions[Number(e.target.dataset.qidx)];
      if (q.options.length <= 2) return alert('يجب بقاء خيارين على الأقل');
      q.options.splice(Number(e.target.dataset.oidx), 1);
      renderBuilderQuestions();
    });
  });
  builderQuestionsList.querySelectorAll('.del-q-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      if (builderQuestions.length <= 1) return alert('يجب بقاء سؤال واحد على الأقل');
      builderQuestions.splice(Number(e.target.dataset.qidx), 1);
      renderBuilderQuestions();
    });
  });
}

saveBuilderBtn.addEventListener('click', async () => {
  builderErrorMsg.classList.add('hidden');
  const payload = {
    title: bTitle.value.trim(),
    description: bDesc.value.trim(),
    surveyType: bType.value,
    resultsVisibility: bResultsVisibility.value,
    allowEditVote: bAllowEdit.checked,
    isAnonymous: bAnonymous.checked,
    questions: builderQuestions
  };

  if (bDurationPreset.value) {
    payload.durationPreset = bDurationPreset.value;
    if (bDurationPreset.value === 'custom') {
      if (!bCustomEndInput.value) {
        builderErrorMsg.textContent = 'يرجى تحديد تاريخ وساعة الانتهاء';
        builderErrorMsg.classList.remove('hidden');
        return;
      }
      payload.customEndsAt = new Date(bCustomEndInput.value).getTime();
    }
  }
  if (bDurationLabel.value.trim()) {
    payload.durationLabel = bDurationLabel.value.trim();
  }

  const url = editingSurveyId ? `/api/admin/surveys/${editingSurveyId}` : '/api/admin/surveys';
  const method = editingSurveyId ? 'PUT' : 'POST';

  try {
    const res = await fetch(url, { method, headers: adminHeaders(), body: JSON.stringify(payload) });
    const data = await res.json();
    if (!res.ok) {
      builderErrorMsg.textContent = data.error || 'تعذر حفظ الاستبيان';
      builderErrorMsg.classList.remove('hidden');
      return;
    }

    builderModal.classList.add('hidden');
    if (data.surveyId) selectedSurveyId = data.surveyId;
    await loadAdminOverview();
  } catch (err) {
    builderErrorMsg.textContent = 'خطأ في الاتصال بالخادم';
    builderErrorMsg.classList.remove('hidden');
  }
});

// Socket.io real-time updates
function initSocket() {
  socket = io();
  socket.on('connect', () => {
    if (selectedSurveyId) {
      socket.emit('join:admin', { surveyId: selectedSurveyId, token: adminToken });
    }
  });
  socket.on('admin:survey:update', (payload) => {
    if (payload?.survey?.id === selectedSurveyId) {
      renderSelectedSurvey(payload);
    }
  });
  socket.on('surveys:list', (list) => {
    adminSurveys = list || [];
    renderSurveysSidebar();
  });
}

checkStoredAdminToken();
