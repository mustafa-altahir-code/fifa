// Public Survey Hub Client
let socket;
let currentUser = null;
let userToken = localStorage.getItem('survey_user_token') || '';
let activeSurveyId = null;
let currentSurveyPayload = null;
let surveysList = [];
let draftAnswers = {};
let authMode = 'login'; // 'login' | 'register'
let countdownInterval = null;

// Detect /s/:id from URL
function parseRoute() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  if (parts.length >= 2 && parts[0] === 's') {
    return parts[1];
  }
  return null;
}

const TYPE_LABELS = {
  poll: 'تصويت سريع',
  yes_no: 'قرار نعم / لا',
  rating: 'تقييم ومقياس',
  text: 'رأي مفتوح',
  full_survey: 'استبيان شامل'
};

// DOM refs
const connectionBar = document.getElementById('connectionBar');
const directoryView = document.getElementById('directoryView');
const surveyDetailView = document.getElementById('surveyDetailView');
const surveysGrid = document.getElementById('surveysGrid');
const noSurveysMsg = document.getElementById('noSurveysMsg');
const activeCountPill = document.getElementById('activeCountPill');

const openUserAuthBtn = document.getElementById('openUserAuthBtn');
const userBadgeBox = document.getElementById('userBadgeBox');
const userDisplayBadge = document.getElementById('userDisplayBadge');
const userLogoutBtn = document.getElementById('userLogoutBtn');
const noticeLoginBtn = document.getElementById('noticeLoginBtn');
const authNoticeCard = document.getElementById('authNoticeCard');

const userAuthModal = document.getElementById('userAuthModal');
const closeUserAuthBtn = document.getElementById('closeUserAuthBtn');
const tabLoginBtn = document.getElementById('tabLoginBtn');
const tabRegisterBtn = document.getElementById('tabRegisterBtn');
const displayNameGroup = document.getElementById('displayNameGroup');
const userAuthForm = document.getElementById('userAuthForm');
const authUsername = document.getElementById('authUsername');
const authDisplayName = document.getElementById('authDisplayName');
const authPassword = document.getElementById('authPassword');
const authErrorMsg = document.getElementById('authErrorMsg');
const authSubmitBtn = document.getElementById('authSubmitBtn');

const backToListBtn = document.getElementById('backToListBtn');
const shareSurveyBtn = document.getElementById('shareSurveyBtn');
const detailTypeBadge = document.getElementById('detailTypeBadge');
const detailStatusBadge = document.getElementById('detailStatusBadge');
const detailResponseCount = document.getElementById('detailResponseCount');
const detailTitle = document.getElementById('detailTitle');
const detailDescription = document.getElementById('detailDescription');
const detailDurationLabel = document.getElementById('detailDurationLabel');
const detailEndTimeText = document.getElementById('detailEndTimeText');
const detailCountdown = document.getElementById('detailCountdown');

const votedBanner = document.getElementById('votedBanner');
const votedBannerText = document.getElementById('votedBannerText');
const surveyForm = document.getElementById('surveyForm');
const questionsContainer = document.getElementById('questionsContainer');
const formErrorMsg = document.getElementById('formErrorMsg');
const submitWrapper = document.getElementById('submitWrapper');
const submitSurveyBtn = document.getElementById('submitSurveyBtn');
const submitBtnLabel = document.getElementById('submitBtnLabel');

const resultsHiddenBox = document.getElementById('resultsHiddenBox');
const resultsHiddenReason = document.getElementById('resultsHiddenReason');
const resultsList = document.getElementById('resultsList');

function showToast(msg) {
  const toast = document.getElementById('toast');
  document.getElementById('toastMsg').textContent = msg;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), 3500);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatRemaining(ms) {
  if (ms === null || ms === undefined) return 'غير محدد';
  if (ms <= 0) return '00:00:00';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hrs = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const hms = `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return days > 0 ? `${days} يوم · ${hms}` : hms;
}

function getStatusBadgeInfo(status) {
  if (status === 'active') {
    return {
      text: 'نشط ومفتوح',
      cls: 'px-3 py-0.5 rounded-full text-xs font-extrabold inline-flex items-center gap-1.5 bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
    };
  }
  if (status === 'expired') {
    return {
      text: 'انتهت المدة',
      cls: 'px-3 py-0.5 rounded-full text-xs font-extrabold inline-flex items-center gap-1.5 bg-amber-500/20 text-amber-300 border border-amber-500/40'
    };
  }
  return {
    text: 'مغلق',
    cls: 'px-3 py-0.5 rounded-full text-xs font-extrabold inline-flex items-center gap-1.5 bg-rose-500/20 text-rose-300 border border-rose-500/40'
  };
}

// ==================== AUTH ====================

async function checkCurrentUser() {
  if (!userToken) {
    currentUser = null;
    updateAuthHeader();
    return;
  }
  try {
    const res = await fetch('/api/auth/me', { headers: { 'x-user-token': userToken } });
    if (res.ok) {
      const data = await res.json();
      currentUser = data.user;
      if (!currentUser) {
        userToken = '';
        localStorage.removeItem('survey_user_token');
      }
    }
  } catch (e) {
    console.error(e);
  }
  updateAuthHeader();
}

function updateAuthHeader() {
  if (currentUser) {
    openUserAuthBtn.classList.add('hidden');
    userBadgeBox.classList.remove('hidden');
    userDisplayBadge.textContent = currentUser.display_name;
    authNoticeCard.classList.add('hidden');
  } else {
    openUserAuthBtn.classList.remove('hidden');
    userBadgeBox.classList.add('hidden');
    if (activeSurveyId && currentSurveyPayload?.survey?.status === 'active') {
      authNoticeCard.classList.remove('hidden');
    }
  }
}

function openAuthModal(mode = 'login') {
  authMode = mode;
  authErrorMsg.classList.add('hidden');
  if (mode === 'login') {
    tabLoginBtn.className = 'py-2 rounded-lg font-black bg-emerald-500/20 text-emerald-400 transition';
    tabRegisterBtn.className = 'py-2 rounded-lg font-bold text-slate-400 hover:text-white transition';
    displayNameGroup.classList.add('hidden');
    authSubmitBtn.textContent = 'تسجيل الدخول';
  } else {
    tabRegisterBtn.className = 'py-2 rounded-lg font-black bg-emerald-500/20 text-emerald-400 transition';
    tabLoginBtn.className = 'py-2 rounded-lg font-bold text-slate-400 hover:text-white transition';
    displayNameGroup.classList.remove('hidden');
    authSubmitBtn.textContent = 'إنشاء حساب والدخول';
  }
  userAuthModal.classList.remove('hidden');
}

openUserAuthBtn.addEventListener('click', () => openAuthModal('login'));
noticeLoginBtn.addEventListener('click', () => openAuthModal('register'));
closeUserAuthBtn.addEventListener('click', () => userAuthModal.classList.add('hidden'));
tabLoginBtn.addEventListener('click', () => openAuthModal('login'));
tabRegisterBtn.addEventListener('click', () => openAuthModal('register'));

userAuthForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  authErrorMsg.classList.add('hidden');
  const username = authUsername.value.trim();
  const displayName = authDisplayName.value.trim();
  const password = authPassword.value;

  const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
  const payload = authMode === 'login' ? { username, password } : { username, displayName: displayName || username, password };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      authErrorMsg.textContent = data.error || 'تعذر تسجيل الدخول';
      authErrorMsg.classList.remove('hidden');
      return;
    }

    userToken = data.token;
    currentUser = data.user;
    localStorage.setItem('survey_user_token', userToken);
    userAuthModal.classList.add('hidden');
    userAuthForm.reset();
    updateAuthHeader();
    showToast(`أهلاً بك يا ${currentUser.display_name}!`);
    if (activeSurveyId) loadSurveyDetail(activeSurveyId, true);
  } catch (err) {
    authErrorMsg.textContent = 'حدث خطأ في الاتصال';
    authErrorMsg.classList.remove('hidden');
  }
});

userLogoutBtn.addEventListener('click', async () => {
  if (userToken) {
    await fetch('/api/auth/logout', { method: 'POST', headers: { 'x-user-token': userToken } }).catch(() => {});
  }
  userToken = '';
  currentUser = null;
  localStorage.removeItem('survey_user_token');
  updateAuthHeader();
  if (activeSurveyId) loadSurveyDetail(activeSurveyId, true);
  showToast('تم تسجيل الخروج');
});

// ==================== SURVEYS DIRECTORY ====================

async function loadSurveysList() {
  try {
    const res = await fetch('/api/surveys');
    if (res.ok) {
      const data = await res.json();
      surveysList = data.surveys || [];
      renderSurveysDirectory();
    }
  } catch (e) {
    console.error(e);
  }
}

function renderSurveysDirectory() {
  surveysGrid.innerHTML = '';
  const activeCount = surveysList.filter(s => s.status === 'active').length;
  activeCountPill.textContent = `${activeCount} استبيان نشط`;

  if (surveysList.length === 0) {
    noSurveysMsg.classList.remove('hidden');
    return;
  }
  noSurveysMsg.classList.add('hidden');

  surveysList.forEach(s => {
    const badge = getStatusBadgeInfo(s.status);
    const card = document.createElement('div');
    card.className = 'glass-card rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-emerald-500/40 cursor-pointer';
    const remainingText = s.status === 'active'
      ? (s.ends_at ? `متبقي: ${formatRemaining(s.ends_at - Date.now())}` : 'مفتوح')
      : (s.status === 'expired' ? 'انتهت المدة' : 'مغلق');

    card.innerHTML = `
      <div class="space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <span class="px-2.5 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[11px] font-bold">
            ${escapeHtml(TYPE_LABELS[s.survey_type] || 'استبيان')}
          </span>
          <span class="${badge.cls}">${badge.text}</span>
        </div>
        <h3 class="font-black text-lg text-white">${escapeHtml(s.title)}</h3>
        <p class="text-xs text-slate-400 line-clamp-2">${escapeHtml(s.description || 'شارك برأيك في هذا الاستبيان')}</p>
      </div>
      <div class="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
        <div class="flex items-center gap-3">
          <span class="flex items-center gap-1"><i data-lucide="clock" class="w-3.5 h-3.5 text-amber-400"></i> ${escapeHtml(s.duration_label)}</span>
          <span class="flex items-center gap-1"><i data-lucide="users" class="w-3.5 h-3.5 text-emerald-400"></i> ${s.totalResponses}</span>
        </div>
        <span class="text-emerald-400 font-bold">${remainingText} ←</span>
      </div>
    `;

    card.addEventListener('click', () => openSurvey(s.id));
    surveysGrid.appendChild(card);
  });

  if (window.lucide) lucide.createIcons();
}

// ==================== SINGLE SURVEY VIEW ====================

function openSurvey(surveyId) {
  activeSurveyId = surveyId;
  draftAnswers = {};
  history.pushState({ surveyId }, '', `/s/${surveyId}`);
  directoryView.classList.add('hidden');
  surveyDetailView.classList.remove('hidden');
  if (socket && socket.connected) {
    socket.emit('join:survey', surveyId);
  }
  loadSurveyDetail(surveyId, true);
}

backToListBtn.addEventListener('click', () => {
  activeSurveyId = null;
  currentSurveyPayload = null;
  if (countdownInterval) clearInterval(countdownInterval);
  history.pushState({}, '', '/');
  surveyDetailView.classList.add('hidden');
  directoryView.classList.remove('hidden');
  loadSurveysList();
});

document.getElementById('brandHomeLink').addEventListener('click', (e) => {
  e.preventDefault();
  backToListBtn.click();
});

async function loadSurveyDetail(surveyId, resetDraft = false) {
  try {
    const headers = userToken ? { 'x-user-token': userToken } : {};
    const res = await fetch(`/api/surveys/${surveyId}`, { headers });
    if (!res.ok) {
      showToast('الاستبيان غير موجود');
      backToListBtn.click();
      return;
    }
    const payload = await res.json();
    renderSurveyDetail(payload, resetDraft);
  } catch (err) {
    console.error(err);
  }
}

function renderSurveyDetail(payload, resetDraft = false) {
  currentSurveyPayload = payload;
  const { survey, totalResponses, resultsVisible, analytics, hasVoted, myResponse } = payload;

  if (resetDraft && myResponse && myResponse.answers) {
    draftAnswers = JSON.parse(JSON.stringify(myResponse.answers));
  }

  detailTypeBadge.textContent = TYPE_LABELS[survey.survey_type] || 'استبيان';
  const badge = getStatusBadgeInfo(survey.status);
  detailStatusBadge.className = badge.cls;
  detailStatusBadge.textContent = badge.text;

  detailResponseCount.textContent = totalResponses;
  detailTitle.textContent = survey.title;
  detailDescription.textContent = survey.description || '';
  detailDurationLabel.textContent = survey.duration_label;

  if (survey.ends_at) {
    const d = new Date(survey.ends_at);
    detailEndTimeText.textContent = `ينتهي في: ${d.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' })}`;
  } else {
    detailEndTimeText.textContent = 'يستمر حتى يغلقه الأدمن يدويًا';
  }

  startCountdownTimer(survey);
  updateAuthHeader();

  const isActive = survey.status === 'active';
  const canEdit = isActive && currentUser && (!hasVoted || survey.allow_edit_vote);

  if (!currentUser && isActive) {
    authNoticeCard.classList.remove('hidden');
  } else {
    authNoticeCard.classList.add('hidden');
  }

  if (hasVoted) {
    votedBanner.classList.remove('hidden');
    votedBannerText.textContent = survey.allow_edit_vote && isActive
      ? 'تم تسجيل إجابتك! يمكنك تعديل اختياراتك قبل انتهاء مدة الاستبيان.'
      : 'تم تسجيل إجابتك بنجاح. شكرًا لمشاركتك!';
  } else {
    votedBanner.classList.add('hidden');
  }

  renderQuestions(survey.questions, !canEdit);

  if (!isActive || (hasVoted && !survey.allow_edit_vote) || !currentUser) {
    submitSurveyBtn.disabled = true;
    submitBtnLabel.textContent = !isActive
      ? (survey.status === 'expired' ? 'انتهت مدة الاستبيان' : 'الاستبيان مغلق')
      : (!currentUser ? 'سجل الدخول أولاً للإرسال' : 'تم التصويت مسبقًا');
  } else {
    submitSurveyBtn.disabled = false;
    submitBtnLabel.textContent = hasVoted ? 'تحديث إجابتي' : 'إرسال الإجابة';
  }

  // Results
  if (!resultsVisible) {
    resultsHiddenBox.classList.remove('hidden');
    resultsList.innerHTML = '';
    if (survey.results_visibility === 'after_vote') {
      resultsHiddenReason.textContent = 'تظهر النتائج المباشرة فور إرسال إجابتك.';
    } else if (survey.results_visibility === 'after_close') {
      resultsHiddenReason.textContent = 'ستظهر النتائج بعد انتهاء مدة الاستبيان أو إغلاقه.';
    } else {
      resultsHiddenReason.textContent = 'النتائج خاصة بإدارة الاستبيان فقط.';
    }
  } else {
    resultsHiddenBox.classList.add('hidden');
    renderResults(analytics);
  }

  if (window.lucide) lucide.createIcons();
}

function startCountdownTimer(survey) {
  if (countdownInterval) clearInterval(countdownInterval);

  function tick() {
    if (survey.status !== 'active') {
      detailCountdown.textContent = survey.status === 'expired' ? 'انتهى الوقت' : 'مغلق';
      detailCountdown.className = 'font-num font-black text-base text-amber-400';
      return;
    }
    if (!survey.ends_at) {
      detailCountdown.textContent = 'مفتوح';
      detailCountdown.className = 'font-num font-black text-base text-emerald-400';
      return;
    }
    const rem = survey.ends_at - Date.now();
    if (rem <= 0) {
      detailCountdown.textContent = '00:00:00';
      clearInterval(countdownInterval);
      loadSurveyDetail(survey.id, false);
      return;
    }
    detailCountdown.textContent = formatRemaining(rem);
    detailCountdown.className = rem < 5 * 60 * 1000
      ? 'font-num font-black text-base sm:text-lg text-rose-400 animate-pulse'
      : 'font-num font-black text-base sm:text-lg text-emerald-400';
  }

  tick();
  countdownInterval = setInterval(tick, 1000);
}

function renderQuestions(questions, disabled) {
  questionsContainer.innerHTML = '';
  questions.forEach((q, idx) => {
    const card = document.createElement('div');
    card.className = 'glass-card rounded-2xl p-5 space-y-3.5';

    const reqBadge = q.required ? '<span class="text-rose-400">*</span>' : '<span class="text-[11px] text-slate-400 font-normal">(اختياري)</span>';
    const header = `
      <div class="flex items-start justify-between gap-2">
        <h4 class="font-extrabold text-sm sm:text-base text-white">
          <span class="text-emerald-400 font-num ml-1">${idx + 1}.</span>
          ${escapeHtml(q.title)} ${reqBadge}
        </h4>
      </div>
    `;

    const body = document.createElement('div');
    const currentVal = draftAnswers[q.id];

    if (q.type === 'single_choice' || q.type === 'yes_no') {
      const opts = q.type === 'yes_no' ? (q.options?.length === 2 ? q.options : ['نعم', 'لا']) : (q.options || []);
      body.className = q.type === 'yes_no' ? 'grid grid-cols-2 gap-2.5' : 'space-y-2';

      opts.forEach(opt => {
        const isSel = currentVal === opt;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.disabled = disabled;
        btn.className = `option-btn w-full text-right px-4 py-3 rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-between ${
          isSel ? 'selected text-white' : 'bg-slate-900/75 border-slate-800 text-slate-300 hover:border-slate-600'
        } ${disabled ? 'opacity-75 cursor-not-allowed' : ''}`;
        btn.innerHTML = `
          <span>${escapeHtml(opt)}</span>
          <span class="w-4 h-4 rounded-full border ${isSel ? 'border-emerald-400 bg-emerald-400' : 'border-slate-600'}"></span>
        `;
        btn.addEventListener('click', () => {
          draftAnswers[q.id] = opt;
          renderQuestions(questions, disabled);
        });
        body.appendChild(btn);
      });
    } else if (q.type === 'multiple_choice') {
      const selectedArr = Array.isArray(currentVal) ? currentVal : [];
      body.className = 'space-y-2';
      (q.options || []).forEach(opt => {
        const isSel = selectedArr.includes(opt);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.disabled = disabled;
        btn.className = `option-btn w-full text-right px-4 py-3 rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-between ${
          isSel ? 'selected text-white' : 'bg-slate-900/75 border-slate-800 text-slate-300 hover:border-slate-600'
        } ${disabled ? 'opacity-75 cursor-not-allowed' : ''}`;
        btn.innerHTML = `
          <span>${escapeHtml(opt)}</span>
          <span class="w-4 h-4 rounded border flex items-center justify-center ${isSel ? 'border-emerald-400 bg-emerald-400 text-slate-950' : 'border-slate-600'}">
            ${isSel ? '✓' : ''}
          </span>
        `;
        btn.addEventListener('click', () => {
          const next = new Set(Array.isArray(draftAnswers[q.id]) ? draftAnswers[q.id] : []);
          if (next.has(opt)) next.delete(opt);
          else next.add(opt);
          draftAnswers[q.id] = [...next];
          renderQuestions(questions, disabled);
        });
        body.appendChild(btn);
      });
    } else if (q.type === 'rating') {
      const max = Number(q.scaleMax) === 10 ? 10 : 5;
      const val = Number(currentVal) || 0;
      body.className = 'flex flex-wrap items-center gap-2';

      for (let i = 1; i <= max; i++) {
        const active = i <= val;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.disabled = disabled;
        if (max === 5) {
          btn.className = `star-btn px-3.5 py-2 rounded-xl border text-sm font-bold flex items-center gap-1 ${
            active ? 'bg-amber-500/20 border-amber-400 text-amber-300' : 'bg-slate-900/80 border-slate-800 text-slate-400'
          }`;
          btn.innerHTML = `<span>★</span> <span class="font-num">${i}</span>`;
        } else {
          btn.className = `star-btn w-9 h-9 rounded-xl border text-xs font-num font-black ${
            val === i ? 'bg-emerald-500 border-emerald-400 text-slate-950' : active ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300' : 'bg-slate-900/80 border-slate-800 text-slate-400'
          }`;
          btn.textContent = i;
        }
        btn.addEventListener('click', () => {
          draftAnswers[q.id] = i;
          renderQuestions(questions, disabled);
        });
        body.appendChild(btn);
      }
    } else if (q.type === 'text') {
      const textarea = document.createElement('textarea');
      textarea.rows = 3;
      textarea.disabled = disabled;
      textarea.placeholder = 'اكتب رأيك أو مقترحك هنا...';
      textarea.className = 'w-full bg-slate-900/90 border border-slate-700 rounded-xl p-3 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500';
      textarea.value = typeof currentVal === 'string' ? currentVal : '';
      textarea.addEventListener('input', (e) => {
        draftAnswers[q.id] = e.target.value;
      });
      body.appendChild(textarea);
    }

    card.innerHTML = header;
    card.appendChild(body);
    questionsContainer.appendChild(card);
  });
}

// Submit survey response
surveyForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  formErrorMsg.classList.add('hidden');

  if (!currentUser || !userToken) {
    openAuthModal('register');
    return;
  }

  submitSurveyBtn.disabled = true;
  try {
    const res = await fetch(`/api/surveys/${activeSurveyId}/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-token': userToken
      },
      body: JSON.stringify({ answers: draftAnswers })
    });

    const data = await res.json();
    if (!res.ok) {
      formErrorMsg.textContent = data.error || 'تعذر إرسال الإجابة';
      formErrorMsg.classList.remove('hidden');
      submitSurveyBtn.disabled = false;
      return;
    }

    showToast(data.updated ? 'تم تحديث إجابتك بنجاح!' : 'تم تسجيل إجابتك بنجاح! 🎉');
    renderSurveyDetail(data.data, true);
  } catch (err) {
    formErrorMsg.textContent = 'خطأ في الاتصال بالخادم';
    formErrorMsg.classList.remove('hidden');
    submitSurveyBtn.disabled = false;
  }
});

// Render Live Results
function renderResults(analytics) {
  resultsList.innerHTML = '';
  if (!analytics || !analytics.questionStats) return;

  analytics.questionStats.forEach((stat, idx) => {
    const card = document.createElement('div');
    card.className = 'glass-card rounded-2xl p-5 space-y-3';

    let content = `
      <div class="flex items-center justify-between gap-2">
        <h4 class="font-bold text-sm text-white"><span class="text-cyan-400 font-num ml-1">${idx + 1}.</span> ${escapeHtml(stat.title)}</h4>
        <span class="text-[11px] text-slate-400 font-bold shrink-0">${stat.totalAnswered} إجابة</span>
      </div>
    `;

    if (stat.type === 'single_choice' || stat.type === 'multiple_choice' || stat.type === 'yes_no') {
      content += '<div class="space-y-2.5">';
      (stat.breakdown || []).forEach(b => {
        content += `
          <div class="space-y-1">
            <div class="flex items-center justify-between text-xs">
              <span class="font-semibold text-slate-200">${escapeHtml(b.label)}</span>
              <span class="font-num font-bold text-emerald-400">${b.percentage}% <span class="text-slate-500">(${b.count})</span></span>
            </div>
            <div class="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
              <div class="progress-fill h-full bg-gradient-to-r from-emerald-500 to-cyan-400 rounded-full" style="width:${b.percentage}%"></div>
            </div>
          </div>
        `;
      });
      content += '</div>';
    } else if (stat.type === 'rating') {
      content += `
        <div class="flex items-center gap-3 bg-slate-900/70 p-3 rounded-xl border border-slate-800">
          <div class="text-2xl font-black font-num text-amber-400">${stat.average} <span class="text-xs text-slate-400">/ ${stat.scaleMax}</span></div>
          <div class="text-xs text-slate-400">متوسط التقييم العام</div>
        </div>
        <div class="space-y-1.5">
      `;
      (stat.distribution || []).slice().reverse().forEach(d => {
        content += `
          <div class="flex items-center gap-2 text-xs">
            <span class="w-8 font-num text-amber-300 font-bold">${d.score} ★</span>
            <div class="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
              <div class="progress-fill h-full bg-amber-400 rounded-full" style="width:${d.percentage}%"></div>
            </div>
            <span class="w-12 text-left font-num text-slate-400">${d.count}</span>
          </div>
        `;
      });
      content += '</div>';
    } else if (stat.type === 'text') {
      const texts = stat.texts || [];
      if (texts.length === 0) {
        content += '<p class="text-xs text-slate-500">لا توجد ردود نصية بعد.</p>';
      } else {
        content += '<div class="space-y-2 max-h-56 overflow-y-auto">';
        texts.forEach(t => {
          content += `
            <div class="bg-slate-900/70 border border-slate-800 rounded-xl p-3 text-xs space-y-1">
              <div class="text-slate-200">${escapeHtml(t.text)}</div>
              <div class="text-[10px] text-slate-500">— ${escapeHtml(t.author)}</div>
            </div>
          `;
        });
        content += '</div>';
      }
    }

    card.innerHTML = content;
    resultsList.appendChild(card);
  });
}

// Share link on WhatsApp
shareSurveyBtn.addEventListener('click', () => {
  const url = window.location.href;
  const title = currentSurveyPayload?.survey?.title || 'استبيان';
  const text = `📊 شارك برأيك في: ${title}\n${url}`;
  if (navigator.clipboard) {
    navigator.clipboard.writeText(url).then(() => showToast('تم نسخ رابط الاستبيان! 📋'));
  }
  if (/Android|iPhone/i.test(navigator.userAgent)) {
    window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`, '_blank');
  }
});

// Socket.io setup
function initSocket() {
  socket = io();
  socket.on('connect', () => {
    connectionBar.classList.add('hidden');
    if (activeSurveyId) socket.emit('join:survey', activeSurveyId);
  });
  socket.on('disconnect', () => connectionBar.classList.remove('hidden'));

  socket.on('surveys:list', (list) => {
    surveysList = list || [];
    if (!activeSurveyId) renderSurveysDirectory();
  });

  socket.on('survey:update', (payload) => {
    if (activeSurveyId && payload?.survey?.id === activeSurveyId) {
      // Preserve user's personal voted/results state accurately via authenticated GET if signed in
      if (userToken) {
        loadSurveyDetail(activeSurveyId, false);
      } else {
        renderSurveyDetail(payload, false);
      }
    }
  });

  socket.on('survey:deleted', () => {
    if (activeSurveyId) {
      showToast('تم حذف هذا الاستبيان');
      backToListBtn.click();
    }
  });
}

window.addEventListener('popstate', () => {
  const id = parseRoute();
  if (id) openSurvey(id);
  else {
    activeSurveyId = null;
    surveyDetailView.classList.add('hidden');
    directoryView.classList.remove('hidden');
    loadSurveysList();
  }
});

// Boot
(async function init() {
  await checkCurrentUser();
  initSocket();
  const initialId = parseRoute();
  if (initialId) {
    activeSurveyId = initialId;
    directoryView.classList.add('hidden');
    surveyDetailView.classList.remove('hidden');
    await loadSurveyDetail(initialId, true);
  } else {
    await loadSurveysList();
  }
})();
