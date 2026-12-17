/* Celestrick 3.5 — interface, navegação e ferramentas. */
(() => {
  'use strict';
  const C = window.CelestrickCore;
  const A = window.CelestrickAvatars;
  const R = window.CelestrickReminders;
  const $ = id => document.getElementById(id);
  const fmt = value => C.money.format(Number(value) || 0);
  const num = value => C.decimal.format(Number(value) || 0);
  const esc = C.esc;
  const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const btn = (label, action, symbol, cls = 'secondary', attrs = '') => `<button type="button" class="button ${cls}" data-action="${action}" ${attrs}>${symbol ? icon(symbol) : ''}${label}</button>`;
  const linkView = (label, view, symbol, cls = 'secondary') => `<button type="button" class="button ${cls}" data-go="${view}">${symbol ? icon(symbol) : ''}${label}</button>`;
  const safeDate = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.split('-').reverse().join('/') : 'Sem vencimento';
  const empty = (title, text, action = '') => `<div class="empty-state"><span class="empty-icon">${icon('zap')}</span><h3>${title}</h3><p>${text}</p>${action}</div>`;
  const accessLabel = snap => snap?.access === 'pro' ? (snap.profile?.cortesia ? 'PRO vitalício · sem cobrança' : 'Celestrick PRO ativo') : snap?.access === 'teste' ? 'Teste grátis' : snap?.access === 'expirado' ? 'Teste encerrado' : 'Acesso em verificação';
  const namesOf = record => ({ nomeMe: record?.nomeMe || '', nomeBro: record?.nomeBro || '' });
  const state = { demo: false, snap: null, uid: null, prefix: '', view: 'home', cfg: { nomeMe: '', nomeBro: '', bandMode: 'meio', goal: '' }, history: [], appliances: [], draft: {}, result: null, loaded: false, dataError: '', sync: { phase: 'loading', pending: 0, conflicts: 0, writable: false }, syncConflicts: [], historyBusy: false, filter: 'all', query: '', analyticsTab: 'overview', chartMonths: 6, chartMetric: 'kwh', selectedMonth: '', pendingCheckout: null, payments: [], paymentsError: '', paymentBusy: false, checkingPayments: false, demoTip: '', dirty: false };
  let toastTimer, draftTimer, lastFocused, installPrompt = null, registration = null, updateWaiting = null, applyingUpdate = false;
  let confirmResolver = null, paymentEpoch = 0, checkoutEpoch = 0;
  let historySync = null, historyEpoch = 0, syncTimer = null, offlineRecheck = '';
  const historyControllers = new Set();
  let lastUpdateFocus = null;
  let avatarEpoch = 0, avatarDraft = null, avatarSaving = false, avatarError = '';
  let demoOfferTimer = null, demoOfferOpened = false, demoOfferFocus = null;
  const demoViews = new Set();
  let trialRecheckKey = '', trialRecheckPending = false, trialLastExpired = false;
  const currentAvatar = () => state.demo ? 'volt' : A.normalize(state.snap?.user?.user_metadata?.celestrick_avatar);
  const accountName = () => state.demo ? 'Ana' : C.cleanName(state.snap?.profile?.nome || state.snap?.user?.user_metadata?.nome);
  const trialDeadlineReached = () => state.snap?.access === 'teste' && Number.isFinite(Date.parse(state.snap?.profile?.teste_fim)) && Date.parse(state.snap.profile.teste_fim) <= Date.now();
  const proDeadlineReached = () => state.snap?.access === 'pro' && state.snap?.profile?.cortesia !== true && (!Number.isFinite(Date.parse(state.snap?.profile?.pro_ate)) || Date.parse(state.snap.profile.pro_ate) <= Date.now());
  const active = () => !state.demo && ['pro', 'teste'].includes(state.snap?.access) && state.snap?.phase === 'authenticated' && !trialDeadlineReached() && !proDeadlineReached() && (!state.snap?.offline || (Number.isFinite(state.snap.offlineUntil) && state.snap.offlineUntil > Date.now()));
  const locked = () => !state.demo && Boolean(state.snap?.user) && !active();
  const isTestAccount = () => state.snap?.user?.id === window.CELESTRICK_CONFIG.testAccountId;
  let lastAuthSignature = '', lastHistoryPull = 0, returnHandled = false, importEpoch = 0, pdfReviewUid = null;
  let reminderBusy = false, reminderMessage = '', reminderLast = 0;
  const htmlMemory = new WeakMap();
  function stableHTML(node, html) { if (node && htmlMemory.get(node) !== html) { node.innerHTML = html; htmlMemory.set(node, html); } }
  const writable = () => active() && !state.dataError;
  function toast(message) { const node = $('toast'); node.textContent = message; node.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.remove('show'), 5000); }
  function confirmAction({ title, text, confirm = 'Confirmar', danger = false, iconName = 'info' }) {
    if (confirmResolver) return Promise.resolve(false);
    const dialog = $('confirmDialog'); lastFocused = document.activeElement;
    $('dialogTitle').textContent = title; $('dialogText').textContent = text;
    $('dialogIcon').innerHTML = icon(iconName); $('dialogConfirm').textContent = confirm;
    $('dialogConfirm').className = 'button ' + (danger ? 'danger' : 'primary');
    return new Promise(resolve => { confirmResolver = resolve; dialog.showModal(); $('dialogCancel').focus(); });
  }
  function closeConfirm(value) { if (!confirmResolver) return; const done = confirmResolver; confirmResolver = null; $('confirmDialog').close(); done(value); if (lastFocused?.isConnected) lastFocused.focus(); }
  function syncAccountControls() {
    const signedIn = Boolean(state.snap?.user && !state.demo);
    if ($('headerLogin')) $('headerLogin').hidden = signedIn || state.snap?.phase==='loading' || state.snap?.phase==='error';
    if ($('sidebarLogout')) $('sidebarLogout').hidden = !signedIn;
  }
  function closeDemoOffer(restoreFocus = true) {
    clearTimeout(demoOfferTimer); demoOfferTimer = null;
    const dialog = $('demoOfferDialog');
    if (dialog?.open) dialog.close();
    if (restoreFocus && demoOfferFocus?.isConnected) demoOfferFocus.focus();
  }
  function queueDemoOffer() {
    if (!state.demo || demoOfferOpened || demoOfferTimer) return;
    try { if (sessionStorage.getItem('celestrick.demoOffer.seen') === '1') return; } catch {}
    demoOfferTimer = setTimeout(() => {
      demoOfferTimer = null;
      const dialog = $('demoOfferDialog');
      if (!state.demo || $('workspace').hidden || document.hidden || confirmResolver || !dialog || dialog.open) return;
      demoOfferOpened = true;
      try { sessionStorage.setItem('celestrick.demoOffer.seen', '1'); } catch {}
      demoOfferFocus = document.activeElement;
      $('demoOfferMascot').innerHTML = A.render('volt', '', 'offer-avatar');
      dialog.showModal(); $('demoOfferClose').focus();
    }, 1200);
  }
  async function logout() {
    if (!state.snap?.user || state.demo) { await window.CelestrickAuth.signOut(); return; }
    const uid = state.uid;
    const ok = await confirmAction({ title: 'Deseja sair da sua conta?', text: 'Seus cálculos salvos neste aparelho serão preservados. Você poderá entrar novamente com a mesma conta.', confirm: 'Sim, sair', iconName: 'logout' });
    if (!ok || state.uid !== uid) return;
    const buttons = document.querySelectorAll('#logoutBtn, #sidebarLogout, #profileLogout, #accessGate [data-action="logout"]');
    buttons.forEach(button => button.disabled = true);
    try {
      clearTimeout(draftTimer);
      if (state.dirty && writable()) save('celestrick.draft', state.draft);
      ++paymentEpoch; ++checkoutEpoch; ++avatarEpoch;
      if(R) await Promise.race([R.disconnect(state.uid, window.CelestrickAuth.getClient()),new Promise(resolve=>setTimeout(resolve,2000))]).catch(()=>{});
      await window.CelestrickAuth.signOut();
      $('authPanel').hidden = true; $('landing').hidden = false;
      toast('Você saiu da conta. Seus registros continuam neste aparelho.');
    } finally { buttons.forEach(button => { if (button.isConnected) button.disabled = false; }); }
  }
  function avatarPicker() {
    const selected = avatarDraft ?? currentAvatar();
    const disabled = state.demo || state.snap?.phase !== 'authenticated' || state.snap?.offline || avatarSaving;
    return `<section class="card avatar-card"><div class="card-head"><div><span class="eyebrow">Seu jeito de aparecer</span><h2 class="card-title">Escolha seu avatar</h2></div>${icon('sparkles')}</div><p class="muted text-small">Sua inicial ou um personagem do Celestrick. A escolha acompanha sua conta nos outros aparelhos.</p><div id="avatarPicker" class="avatar-picker" role="group" aria-label="Escolher avatar">${A.choices.map(item => `<button type="button" class="avatar-option" data-avatar="${item.id}" aria-pressed="${selected === item.id}" aria-label="${esc(item.name)}" ${disabled ? 'disabled' : ''}>${A.render(item.id, accountName())}<span class="avatar-name">${esc(item.name)}</span><span class="avatar-check" aria-hidden="true">${selected === item.id ? icon('check-circle') : ''}</span></button>`).join('')}</div><button type="button" id="saveAvatar" data-action="save-avatar" class="button primary" ${disabled || selected === currentAvatar() ? 'disabled' : ''}>${icon('check')}${avatarSaving ? 'Salvando avatar…' : 'Salvar avatar'}</button><p id="avatarFeedback" class="${avatarError ? 'error-text' : 'hint'}" role="status">${esc(avatarError || (state.demo ? 'Crie sua conta para personalizar o perfil.' : state.snap?.offline ? 'Conecte à internet para salvar um avatar na conta.' : 'Escolha uma opção e toque em Salvar avatar.'))}</p></section>`;
  }
  async function saveAvatar() {
    if (avatarSaving || state.demo || !state.uid || state.snap?.phase !== 'authenticated' || state.snap?.offline) return;
    const value = A.normalize(avatarDraft ?? currentAvatar());
    if (value === currentAvatar()) return;
    const uid = state.uid, epoch = ++avatarEpoch;
    avatarSaving = true; avatarError = ''; render();
    try {
      const user = await window.CelestrickAuth.updateAvatar(value);
      if (!user || uid !== state.uid || epoch !== avatarEpoch) return;
      avatarDraft = null; toast('Avatar salvo na sua conta.');
    } catch (error) {
      if (uid === state.uid && epoch === avatarEpoch) avatarError = error.message || 'Não foi possível salvar. Tente novamente.';
    } finally {
      if (uid === state.uid && epoch === avatarEpoch) { avatarSaving = false; if (state.view === 'profile') render(); }
    }
  }
  function save(key, value) { if (state.demo) throw Error('A demonstração usa apenas dados fictícios. Crie sua conta para salvar.'); C.writeJson(localStorage, state.prefix + key, value); }
  function replaceData(entries) {
    const previous = entries.map(([key]) => [state.prefix + key, localStorage.getItem(state.prefix + key)]);
    try { entries.forEach(([key,value]) => save(key,value)); }
    catch (error) {
      try {
        previous.forEach(([key]) => localStorage.removeItem(key));
        previous.forEach(([key,value]) => { if(value !== null) localStorage.setItem(key,value); });
      } catch { state.dataError = 'A restauração não pôde terminar. Exporte seus dados para revisão antes de continuar.'; }
      throw error;
    }
  }
  function requireWrite() { if (writable()) return true; toast(state.demo ? 'Esta é uma demonstração. Crie sua conta para usar seus dados.' : 'Precisamos confirmar um acesso ativo para fazer esta alteração. Seus registros continuam preservados.'); return false; }
  // History writes have one durable source: the per-account sync envelope.
  // A network response can never select a different account for a queued write.
  function closeHistorySync() {
    ++historyEpoch;
    clearTimeout(syncTimer);
    historySync?.close();
    historySync = null;
    historyControllers.forEach(controller => controller.abort());
    historyControllers.clear();
    state.sync = { phase: 'loading', pending: 0, conflicts: 0, writable: false };
    state.syncConflicts = [];
    state.historyBusy = false;
  }
  function canSyncHistory(uid = state.uid, epoch = historyEpoch) {
    return Boolean(uid && uid === state.uid && epoch === historyEpoch && !state.demo &&
      state.snap?.user?.id === uid && state.snap?.phase === 'authenticated' &&
      active() && state.snap?.canSync === true && !state.snap?.offline && navigator.onLine !== false);
  }
  function historyWritable() {
    return writable() && Boolean(historySync && state.sync?.writable) && !state.historyBusy;
  }
  function requireHistoryWrite() {
    if (!requireWrite()) return false;
    if (!historySync || !state.sync?.writable) {
      toast(state.sync?.phase === 'unsupported' ? 'Atualize seu navegador para salvar e sincronizar com segurança. Sua cópia local continua disponível.' : 'Aguarde a preparação do histórico. Seus dados continuam neste aparelho.');
      return false;
    }
    if (state.historyBusy) { toast('Aguarde o salvamento em andamento.'); return false; }
    return true;
  }
  async function historyRequest(uid, epoch, path, options = {}) {
    if (!canSyncHistory(uid, epoch)) throw Error('Sincronização pausada. Entre na conta com conexão para continuar.');
    const client = window.CelestrickAuth.getClient();
    let sessionTimer;
    let sessionResult;
    try {
      sessionResult = await Promise.race([client.auth.getSession(), new Promise((_, reject) => { sessionTimer = setTimeout(() => reject(Error('A conexão da sessão demorou. Tente sincronizar novamente.')), 15000); })]);
    } finally { clearTimeout(sessionTimer); }
    const { data, error } = sessionResult;
    if (error || data?.session?.user?.id !== uid || !data.session.access_token || !canSyncHistory(uid, epoch)) {
      throw Error('Sua sessão mudou. Entre novamente para sincronizar.');
    }
    const controller = new AbortController();
    historyControllers.add(controller);
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(window.CELESTRICK_CONFIG.supabaseUrl + path, {
        ...options,
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          apikey: window.CELESTRICK_CONFIG.publishableKey,
          Authorization: 'Bearer ' + data.session.access_token,
          'Content-Type': 'application/json',
          ...options.headers
        }
      });
      if (!canSyncHistory(uid, epoch)) throw Error('A conta mudou durante a sincronização.');
      let payload;
      try { payload = await response.json(); } catch { throw Error('O servidor não devolveu uma resposta válida. Tente sincronizar novamente.'); }
      if (!canSyncHistory(uid, epoch)) throw Error('A conta mudou durante a sincronização.');
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) throw Error('Sua sessão precisa ser confirmada online para sincronizar.');
        if (/Limite de 50 historicos/i.test(String(payload?.message))) throw Error('Limite de 50 historicos atingido');
        if (response.status === 404 || payload?.code === 'PGRST202' || payload?.code === '42P01') throw Error('A configuração do histórico na nuvem precisa ser concluída. Os dados locais foram mantidos.');
        throw Error(String(payload?.message || 'Não foi possível sincronizar agora. Tente novamente.'));
      }
      return payload;
    } finally { clearTimeout(timer); historyControllers.delete(controller); }
  }
  function historyTransport(uid, epoch) {
    return {
      async list() {
        const rows = [];
        let last = '';
        while (true) {
          const query = new URLSearchParams({ select: 'id,user_id,dados,pago,criado_em,atualizado_em,excluido_em,versao', user_id: 'eq.' + uid, order: 'id.asc', limit: '200' });
          if (last) query.set('id', 'gt.' + last);
          const batch = await historyRequest(uid, epoch, '/rest/v1/historico_calculos?' + query.toString());
          if (!Array.isArray(batch)) throw Error('O histórico da nuvem não pôde ser lido. Sua cópia local foi mantida.');
          if (batch.some(row => row.user_id !== uid)) throw Error('A resposta do histórico não corresponde à sua conta.');
          rows.push(...batch);
          if (batch.length < 200) return rows;
          const next = batch[batch.length - 1]?.id;
          if (typeof next !== 'string' || next <= last) throw Error('A paginação do histórico não pôde ser validada.');
          last = next;
        }
      },
      push(parameters) {
        return historyRequest(uid, epoch, '/rest/v1/rpc/sincronizar_historico', { method: 'POST', body: JSON.stringify(parameters) });
      }
    };
  }
  function queueHistorySync(delay = 400) {
    clearTimeout(syncTimer);
    const engine = historySync, uid = state.uid, epoch = historyEpoch;
    if (!engine || !canSyncHistory(uid, epoch)) { updateSyncUI(); return; }
    syncTimer = setTimeout(() => {
      if (historySync !== engine || !canSyncHistory(uid, epoch)) return;
      engine.sync().catch(error => {
        if (historySync === engine) {
          state.sync = { ...state.sync, phase: 'error', error: error.message };
          updateSyncUI();
        }
      });
    }, delay);
  }
  function acceptHistorySnapshot(snapshot, uid, epoch) {
    if (uid !== state.uid || epoch !== historyEpoch || state.demo) return;
    const changed = JSON.stringify(state.history) !== JSON.stringify(snapshot.history);
    state.history = snapshot.history;
    state.sync = snapshot.status;
    state.syncConflicts = snapshot.conflicts || [];
    // Names inside saved months travel with their calculations. Empty local
    // preferences may start from that most recent month, without renaming it.
    if (!state.cfg.nomeMe && !state.cfg.nomeBro && C.hasNames(state.history[0])) {
      const next = { ...state.cfg, nomeMe: state.history[0].nomeMe, nomeBro: state.history[0].nomeBro };
      try { save('celestrick.cfg', next); state.cfg = next; } catch {}
    }
    updateSyncUI(); updatePendingBanner(); checkReminder();
    const editing = document.activeElement?.closest('#viewRoot form');
    if (changed && state.loaded && !editing && !state.dirty && ['home', 'history', 'analytics'].includes(state.view)) render();
  }
  async function startHistorySync(uid) {
    const epoch = historyEpoch;
    if (historySync || !uid || state.demo || state.dataError) return;
    const engine = window.CelestrickSync.create({
      userId: uid,
      storage: localStorage,
      legacyHistory: state.history,
      config: state.cfg,
      transport: historyTransport(uid, epoch),
      canSync: () => canSyncHistory(uid, epoch),
      onChange: snapshot => acceptHistorySnapshot(snapshot, uid, epoch),
      onStatus: status => { if (uid === state.uid && epoch === historyEpoch) { state.sync = status; updateSyncUI(); } }
    });
    historySync = engine;
    try {
      await engine.open();
      if (historySync !== engine || epoch !== historyEpoch || uid !== state.uid) { engine.close(); return; }
      acceptHistorySnapshot(engine.snapshot(), uid, epoch);
      queueHistorySync(100);
    } catch (error) {
      if (historySync === engine && epoch === historyEpoch) {
        state.sync = { phase: 'error', pending: 0, conflicts: 0, writable: false, error: error.message };
        updateSyncUI();
      }
    }
  }
  function syncPresentation() {
    const sync = state.sync || {}, pending = Number(sync.pending) || 0;
    const conflicts = state.syncConflicts.length;
    const offline = navigator.onLine === false || state.snap?.offline === true;
    if (sync.phase === 'unsupported') return { title: 'Navegador precisa de atualização', detail: 'O histórico pode ser consultado. Atualize o navegador para salvar com segurança.', tone: 'warning', symbol: 'alert' };
    if (sync.phase === 'limit') return { title: 'Limite de 50 históricos na conta', detail: 'As alterações continuam neste aparelho. Exclua um mês da nuvem para liberar espaço.', tone: 'warning', symbol: 'info' };
    if (sync.error || sync.phase === 'error') return { title: 'A sincronização precisa de atenção', detail: sync.error || 'Sua cópia local foi mantida. Tente novamente com conexão.', tone: 'warning', symbol: 'alert' };
    if (conflicts) return { title: `${conflicts} ${conflicts === 1 ? 'mês precisa' : 'meses precisam'} da sua escolha`, detail: 'Há versões diferentes. Revise no Perfil; nenhuma escolha será feita por você.', tone: 'warning', symbol: 'alert' };
    if (offline) return { title: 'Sem conexão · histórico neste aparelho', detail: pending ? `${pending} alteração(ões) aguardando envio. Abra o app com internet para sincronizar.` : 'Você pode consultar os meses já baixados. As alterações ficam guardadas neste aparelho.', tone: 'warning', symbol: 'cloud-off' };
    if (!state.snap?.canSync) return { title: 'Conecte sua conta para sincronizar', detail: 'A cópia local e as alterações pendentes continuam guardadas.', tone: 'warning', symbol: 'lock' };
    if (sync.phase === 'syncing') return { title: 'Sincronizando seu histórico…', detail: 'Conferindo os meses e enviando as alterações salvas.', tone: 'working', symbol: 'refresh' };
    if (pending) return { title: `${pending} alteração(ões) aguardando envio`, detail: 'Já estão salvas neste aparelho. O envio acontece com o aplicativo aberto e conectado.', tone: 'warning', symbol: 'cloud-upload' };
    if (sync.phase === 'synced') return { title: 'Histórico sincronizado', detail: 'Seus meses estão conferidos com a nuvem. Entre na mesma conta nos outros aparelhos.', tone: 'success', symbol: 'cloud-check' };
    return { title: 'Preparando seu histórico…', detail: 'Conservando a cópia local antes de conectar à nuvem.', tone: 'working', symbol: 'cloud-upload' };
  }
  function syncStatusHTML() {
    const status = syncPresentation();
    return `<div class="sync-symbol">${icon(status.symbol)}</div><div class="sync-copy"><strong>${esc(status.title)}</strong><p>${esc(status.detail)}</p></div><div class="sync-actions">${state.syncConflicts.length ? btn('Revisar diferenças', 'review-sync', 'arrow-right', 'secondary small') : btn(state.sync?.phase === 'syncing' ? 'Sincronizando' : 'Sincronizar', 'sync-now', 'refresh', 'secondary small', state.sync?.phase === 'syncing' || !canSyncHistory() ? 'disabled' : '')}</div>`;
  }
  function conflictVersionHTML(record, label) {
    if (!record || record.deleted || record.excluido_em || record._deleted) return `<div class="conflict-version"><span class="eyebrow">${label}</span><strong>Registro excluído</strong><p class="hint">Esta versão mantém o mês apagado.</p></div>`;
    const data = record.dados || record.record || record;
    return `<div class="conflict-version"><span class="eyebrow">${label}</span><strong>${fmt(data.valorTotal)}</strong><p class="hint">${num(data.kwhTotal)} kWh · ${(record.pago ?? data.pago) ? 'Pago' : 'Pendente'}</p><p class="hint">${esc(data.nomeMe || 'Pessoa 1')} ${fmt(data.meuValor)}<br>${esc(data.nomeBro || 'Pessoa 2')} ${fmt(data.irmaoValor)}</p><p class="hint">Leituras ${num(data.leituraAnterior)} → ${num(data.leituraAtual)}<br>Vencimento: ${safeDate(data.vencimento)}</p></div>`;
  }
  function cloudPanel() {
    if (state.demo) return '';
    return `<section class="card cloud-panel" id="cloudPanel"><div class="card-head"><div><span class="eyebrow">Seu histórico acompanha você</span><h2 class="card-title">Celestrick Cloud</h2></div>${icon('cloud-check')}</div><div id="profileSyncStatus" class="sync-notice" data-tone="${syncPresentation().tone}">${syncStatusHTML()}</div><p class="hint">A nuvem sincroniza os meses, os valores, os nomes de cada divisão e a marcação de pago. Preferências, aparelhos, PDFs e rascunhos continuam neste aparelho.</p>${state.snap?.offline ? `<p class="hint">Acesso offline válido até ${esc(new Date(state.snap.offlineUntil).toLocaleString('pt-BR'))}. Conecte para revalidar sua conta.</p>` : ''}<div id="syncConflicts">${conflictsHTML()}</div><div class="cloud-backup-row">${btn('Baixar cópia completa', 'export-backup', 'download', 'secondary small')}<span class="hint">Inclui os registros locais e uma cópia das alterações pendentes.</span></div></section>`;
  }
  function conflictsHTML() {
    return state.syncConflicts.map(conflict => `<article class="sync-conflict"><div><span class="badge warning">Revisão necessária</span><h3>${esc(C.monthName(conflict.month))}</h3><p class="muted text-small">${esc(conflict.message || 'Este mês foi alterado em mais de um aparelho. Compare as versões antes de escolher.')}</p></div><div class="conflict-versions">${conflictVersionHTML(conflict.localDeleted ? null : conflict.local, 'Neste aparelho')}${conflictVersionHTML(conflict.remoteDeleted ? null : conflict.remote, 'Na nuvem')}</div><div class="conflict-buttons">${btn('Usar a versão da nuvem', 'resolve-cloud', 'cloud-check', 'secondary', `data-id="${esc(conflict.id)}" ${!active() || state.historyBusy ? 'disabled' : ''}`)}${btn('Usar a versão deste aparelho', 'resolve-local', 'upload', 'secondary', `data-id="${esc(conflict.id)}" ${!active() || state.historyBusy ? 'disabled' : ''}`)}</div></article>`).join('');
  }
  function updateSyncUI() {
    const visible = Boolean(state.uid && !state.demo && active() && state.loaded);
    const notice = $('syncNotice');
    if (notice) {
      notice.hidden = !visible;
      if (visible) { notice.dataset.tone = syncPresentation().tone; const html = syncStatusHTML(); stableHTML(notice, html); }
    }
    const profileStatus = $('profileSyncStatus');
    if (profileStatus && visible) { profileStatus.dataset.tone = syncPresentation().tone; const html = syncStatusHTML(); stableHTML(profileStatus, html); }
    const conflicts = $('syncConflicts');
    if (conflicts && visible) { const html = conflictsHTML(); stableHTML(conflicts, html); }
    updateConnectivity();
  }
  async function mutateHistory(operation) {
    if (!requireHistoryWrite()) return false;
    const uid = state.uid, engine = historySync, epoch = historyEpoch;
    state.historyBusy = true;
    try {
      await operation(engine);
      if (uid !== state.uid || epoch !== historyEpoch || engine !== historySync) return false;
      acceptHistorySnapshot(engine.snapshot(), uid, epoch);
      queueHistorySync();
      return true;
    } finally { if (uid === state.uid && epoch === historyEpoch) state.historyBusy = false; }
  }
  async function resolveHistoryConflict(id, choice) {
    if (!requireHistoryWrite()) return;
    const conflict = state.syncConflicts.find(item => item.id === id);
    if (!conflict) return;
    const uid = state.uid;
    const deletionNotice = choice === 'local' && conflict.localDeleted ? 'Sua escolha vai manter a exclusão e remover o registro da nuvem quando sincronizar. ' : '';
    const duplicationNotice = conflict.kind === 'duplicate' ? 'A outra versão exibida será excluída; se houver mais versões deste mês, você revisará uma por vez. ' : '';
    const text = deletionNotice + duplicationNotice + (choice === 'cloud' ? 'A versão da nuvem será usada neste aparelho. Se o mês foi excluído na nuvem, ele continuará excluído.' : (conflict.localDeleted ? 'A cópia escolhida é a exclusão, e não os valores anteriores. Uma nova alteração na nuvem poderá exigir outra revisão.' : 'A versão deste aparelho será preparada para envio à nuvem. Se o mês foi excluído em outro aparelho, essa escolha recriará o registro. Uma nova alteração na nuvem poderá exigir outra revisão.'));
    if (!(await confirmAction({ title: 'Confirmar sua escolha?', text, confirm: choice === 'cloud' ? 'Usar versão da nuvem' : 'Usar versão deste aparelho', iconName: 'cloud-check' })) || uid !== state.uid) return;
    if (await mutateHistory(engine => engine.resolve(id, choice, conflict.token))) { render(); toast('Escolha salva. Confira o status da sincronização.'); }
  }

  function freshDraft() {
    const month = C.currentMonth();
    const last = state.history.filter(row => row.id < month).sort((a, b) => b.id.localeCompare(a.id))[0];
    return { mes: month, ant: last ? C.localNumber(last.leituraAtual) : '', atu: '', kwhTot: '', vTot: '', cosip: '', band: '', outros: '', bandMode: state.cfg.bandMode || 'meio', vencimento: '' };
  }
  function loadData(uid) {
    closeHistorySync();
    ++avatarEpoch; avatarDraft = null; avatarSaving = false; avatarError = ''; trialRecheckKey = ''; trialLastExpired = false;
    state.prefix = 'user:' + uid + ':'; state.uid = uid; state.dataError = ''; state.result = null; state.pendingCheckout = null; state.payments = []; state.paymentsError = ''; state.paymentBusy = false; state.checkingPayments = false;
    state.cfg={nomeMe:'',nomeBro:'',bandMode:'meio',goal:''};state.draft={};state.dirty=false;state.history=[];state.appliances=[];
    try {
      const storedCfg = C.readJson(localStorage, state.prefix + 'celestrick.cfg', {});
      state.cfg = { nomeMe: C.cleanName(storedCfg.nomeMe), nomeBro: C.cleanName(storedCfg.nomeBro), bandMode: storedCfg.bandMode === 'prop' ? 'prop' : 'meio', goal: storedCfg.goal || '' };
      const rawHistory = C.readJson(localStorage, state.prefix + 'celestrick.hist', []);
      state.history = C.normalizeHistory(rawHistory, state.cfg);
      const apps = C.readJson(localStorage, state.prefix + 'celestrick.appliances', []);
      if (!Array.isArray(apps)) throw Error('A lista de aparelhos precisa ser revisada. Seus dados foram preservados.');
      if (apps.some(item => !item || !Number.isFinite(item.kwh) || item.kwh < 0 || !Number.isFinite(item.cost) || item.cost < 0)) throw Error('Há um aparelho salvo que precisa ser revisado. Exporte uma cópia para conservar todos os dados.');
      state.appliances = apps.map((item, i) => ({ ...item, id: String(item.id || 'anterior-' + i), name: C.cleanName(item.name) || 'Aparelho salvo' }));
      try { localStorage.removeItem(state.prefix + 'celestrick.checkout'); } catch {}
      state.draft = { ...freshDraft(), ...C.readJson(localStorage, state.prefix + 'celestrick.draft', {}) };
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(state.draft.mes)) state.draft.mes = C.currentMonth();
    } catch (error) { state.dataError = error.message; state.history = []; state.appliances = []; state.draft = freshDraft(); }
    state.loaded = true; state.selectedMonth = ''; state.filter = 'all'; state.query = ''; state.view = 'home';
    try { const theme = localStorage.getItem(state.prefix + 'celestrick.theme'); if (theme) applyTheme(JSON.parse(theme), false); } catch {}
  }
  function makeDemo() {
    if (state.snap?.user) return;
    $('bootScreen').hidden = true; $('accessGate').hidden = true;
    closeHistorySync();
    closeDemoOffer(false); demoViews.clear(); demoViews.add('home');
    state.demo = true; state.uid = null; state.prefix = ''; state.dataError = ''; state.loaded = true; state.view = 'home';
    state.cfg = { nomeMe: 'Ana', nomeBro: 'Lucas', bandMode: 'meio', goal: 200 };
    let reading = 11400;
    state.history = [220, 198, 240, 212, 205, 180].map((kwh, i) => {
      const raw = { mes: C.shiftMonth(C.currentMonth(), i - 5), ant: reading, atu: reading + kwh, kwhTot: kwh + 230, vTot: (kwh + 230) * .83 + 50.5, cosip: 32.1, band: 18.4, outros: 0, bandMode: 'meio' };
      reading += kwh; const record = C.recordFromResult(C.calculate(raw, state.cfg)); record.pago = i < 5; return record;
    }).sort((a,b) => b.id.localeCompare(a.id));
    state.draft = C.draftFromRecord(state.history[0]); state.result = C.calculate(state.draft, state.cfg);
    state.appliances = [{ id:'demo-1', name:'Chuveiro', kwh:82.5,cost:78.38 },{id:'demo-2',name:'Ventilador',kwh:16.8,cost:15.96},{id:'demo-3',name:'Lâmpada LED',kwh:1.35,cost:1.28}];
    $('landing').hidden = true; $('authPanel').hidden = true; $('workspace').hidden = false;
    updateAccount(); render(); syncAccountControls(); window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function updateAccount() {
    const snap = state.snap || {}, user = snap.user;
    syncAccountControls();
    $('demoBanner').hidden = !state.demo;
    $('accountFooter').hidden = false;
    $('footerName').textContent = state.demo ? 'Modo demonstração' : C.cleanName(snap.profile?.nome || user?.user_metadata?.nome) || 'Minha conta';
    $('footerEmail').textContent = state.demo ? 'Dados fictícios. Nada é salvo neste modo.' : user?.email || '';
    $('footerPlan').textContent = state.demo ? 'Conheça antes de criar sua conta' : accessLabel(snap);
    $('logoutBtn').hidden = state.demo; $('backToLanding').hidden = !state.demo;
    $('accessBadge').textContent = state.demo ? 'DEMONSTRAÇÃO' : snap.access === 'pro' ? 'PRO' : snap.access === 'teste' ? 'TESTE GRÁTIS' : 'CONSULTA';
    $('accessBadge').className = 'badge ' + (snap.access === 'pro' ? 'success' : 'warning');
    const footerAvatar = document.querySelector('.footer-avatar');
    if (footerAvatar) stableHTML(footerAvatar, A.render(currentAvatar(), accountName(), 'avatar-small'));
    const notice = $('accessNotice');
    notice.hidden = state.demo || (active() && !state.dataError);
    if (!notice.hidden) notice.innerHTML = `<div>${icon('info')}<strong>${state.dataError ? 'Seus dados precisam de atenção' : snap.access === 'expirado' ? 'Seu período de teste terminou' : 'Não foi possível confirmar seu acesso'}</strong><p>${esc(state.dataError || 'Seu histórico continua disponível para consulta e exportação. Novos cálculos e alterações precisam de acesso ativo.')}</p></div>${btn('Ver meu perfil', 'profile', 'user', 'secondary small')}${btn('Tentar novamente', 'refresh-access', 'refresh', 'ghost small')}`;
    updateConnectivity();
  }
  function gate(reason) {
    $('bootScreen').hidden = true; $('landing').hidden = true; $('authPanel').hidden = true; $('workspace').hidden = true;
    $('accessGate').hidden = false; $('headerLogin').hidden = true;
    closeDemoOffer(false);
    if ($('pdfDialog').open) { ++importEpoch; $('pdfDialog').close(); }
    if (historySync) closeHistorySync();
    if(state.dirty&&state.loaded&&state.uid===state.snap?.user?.id){try{save('celestrick.draft',state.draft);}catch{}state.dirty=false;}
    $('viewRoot').replaceChildren();
    const expired = reason === 'expired';
    const message = expired ? 'Seu período de acesso terminou. Ative o PRO para continuar utilizando o aplicativo. Seus registros permanecem guardados na sua conta.' : (state.snap?.error || 'Conecte-se à internet e confirme seu acesso para continuar.');
    stableHTML($('gateContent'), `<div class="gate-icon">${icon(expired?'lock':'shield')}</div><h1 id="gateHeading">${expired?'Seu acesso terminou.':'Vamos confirmar seu acesso.'}</h1><p class="muted">${esc(message)}</p>${expired?paymentPanel():''}<div class="gate-actions">${btn(state.checkingPayments?'Verificando…':'Já paguei · verificar acesso','refresh-payments','refresh','secondary',state.checkingPayments?'disabled':'')}${btn('Sair da conta','logout','logout','ghost')}</div>${state.paymentsError?`<p class="error-text">${esc(state.paymentsError)}</p>`:''}${state.payments.some(row=>row.status==='aprovado'&&row.pro_liberado!==true)?'<p class="hint">Pagamento registrado. Aguardando liberação pelo servidor.</p>':''}`);
  }
  function onAuthState(snapshot) {
    const previous = state.snap;
    const nextUid = snapshot.user?.id || null;
    const changedAccount = Boolean(state.uid && state.uid !== nextUid);
    if (changedAccount) {
      closeHistorySync(); closeConfirm(false); closeDemoOffer(false); clearTimeout(draftTimer); ++paymentEpoch; ++checkoutEpoch; ++avatarEpoch; ++importEpoch;
      if ($('pdfDialog').open) $('pdfDialog').close();
      const oldUid=state.uid; if(R)R.disconnect(oldUid,window.CelestrickAuth.getClient()).catch(()=>{});
      state.uid=null; state.loaded=false; state.history=[]; state.appliances=[]; state.result=null; state.payments=[]; state.paymentBusy=false; state.checkingPayments=false; state.paymentsError=''; reminderMessage=''; lastHistoryPull=0;
    }
    state.snap = snapshot;
    syncAccountControls();
    const signature = JSON.stringify([snapshot.phase,nextUid,snapshot.access,snapshot.offline,snapshot.canSync,snapshot.error,snapshot.profile,snapshot.user?.email,snapshot.user?.user_metadata]);
    const same = signature === lastAuthSignature;
    lastAuthSignature = signature;
    if (snapshot.phase === 'loading' && !state.demo) {
      $('workspace').hidden=true; $('landing').hidden=true; $('accessGate').hidden=true; $('bootScreen').hidden=false;
      return;
    }
    $('bootScreen').hidden=true;
    if (snapshot.phase === 'recovery') { state.demo=false; $('accessGate').hidden=true; $('workspace').hidden=true; $('landing').hidden=true; $('authPanel').hidden=false; return; }
    if (snapshot.phase === 'authenticated' || (snapshot.phase === 'error' && snapshot.user)) {
      closeDemoOffer(false); state.demo=false;
      const expired = snapshot.access === 'expirado' || trialDeadlineReached() || proDeadlineReached();
      if (!active()) {
        state.uid=nextUid; state.prefix='user:'+nextUid+':';
        if (!same || $('accessGate').hidden) { closeConfirm(false); gate(expired?'expired':'verify'); }
        handlePaymentReturn(); return;
      }
      const accountChanged = state.uid!==nextUid || !state.loaded || $('accessGate').hidden===false;
      if (accountChanged) loadData(nextUid);
      $('accessGate').hidden=true; $('landing').hidden=true; $('authPanel').hidden=true; $('workspace').hidden=false;
      if (new URLSearchParams(location.search).has('pagamento') && !returnHandled) state.view='profile';
      if(accountChanged&&new URLSearchParams(location.search).get('lembrete')==='pendente'){state.view='history';state.filter='pending';}
      if (!historySync && !state.dataError) { lastHistoryPull=Date.now(); startHistorySync(nextUid); }
      else if (canSyncHistory() && (previous?.offline || Date.now()-lastHistoryPull>=60000)) { lastHistoryPull=Date.now(); queueHistorySync(250); }
      if (accountChanged || (!same && !document.activeElement?.closest('#viewRoot form'))) render();
      else { updateCountdown(); updatePendingBanner(); }
      handlePaymentReturn(); checkReminder(); return;
    }
    if (snapshot.phase==='error' && !snapshot.user && !state.demo) {
      $('workspace').hidden=true; $('landing').hidden=true; $('authPanel').hidden=true; $('accessGate').hidden=false;
      stableHTML($('gateContent'), `<div class="gate-icon">${icon('cloud-off')}</div><h1 id="gateHeading">Não foi possível conectar.</h1><p>${esc(snapshot.error || 'Verifique sua internet.')}</p>${btn('Tentar novamente','refresh-access','refresh','primary')}${btn('Voltar para o início','logout','logout','ghost')}`); return;
    }
    if (snapshot.phase === 'anonymous' && !state.demo) {
      $('accessGate').hidden=true; $('workspace').hidden=true;
      $('trialBanner').hidden=true; $('syncNotice').hidden=true; $('pendingBanner').hidden=true;
      if ($('authPanel').hidden) $('landing').hidden=false;
    }
  }
  function handlePaymentReturn() {
    if (returnHandled || !new URLSearchParams(location.search).has('pagamento')) return;
    returnHandled=true;
    const uid=state.uid;
    // O retorno não concede acesso. Verifica o servidor algumas vezes e encerra.
    [300,3500,10000].forEach(delay=>setTimeout(()=>{if(state.uid===uid&&!state.demo&&!state.snap?.offline)loadPayments();},delay));
    try { const url=new URL(location.href); ['pagamento','collection_id','collection_status','payment_id','status','external_reference','payment_type','merchant_order_id','preference_id','site_id','processing_mode','merchant_account_id','order_id'].forEach(k=>url.searchParams.delete(k)); history.replaceState(null,'',url.href); } catch {}
  }
  function go(view, options = {}) {
    if(!state.demo && !active()) return;
    if (!['home','history','calc','analytics','profile'].includes(view)) return;
    state.view = view; render();
    if (options.scroll !== false) window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    $('pageHeading').focus({ preventScroll: true });
    if (state.demo) { demoViews.add(view); if (demoViews.size >= 3) queueDemoOffer(); }
  }
  function nameForm() {
    return `<section class="card name-card"><div class="card-head"><div><span class="eyebrow">A divisão começa por aqui</span><h2 class="card-title">Quem divide a conta?</h2></div><span class="metric-icon">${icon('user')}</span></div><p class="muted text-small">Cadastre as duas pessoas. A primeira usa o medidor individual; a segunda fica com o consumo restante.</p><form data-name-form class="name-form"><div class="form-grid"><label class="field">Pessoa do medidor individual<input name="nomeMe" maxlength="40" autocomplete="off" placeholder="Digite o nome" value="${esc(state.cfg.nomeMe)}" required ${!writable()?'disabled':''}></label><label class="field">Outra pessoa<input name="nomeBro" maxlength="40" autocomplete="off" placeholder="Digite o nome" value="${esc(state.cfg.nomeBro)}" required ${!writable()?'disabled':''}></label></div><button class="button ${C.hasNames(state.cfg)?'secondary':'primary'}" ${!writable()?'disabled':''}>${icon('check')}${C.hasNames(state.cfg)?'Salvar nomes':'Adicionar pessoas'}</button><p class="hint">${C.hasNames(state.cfg)?'Mudar esses nomes não altera os nomes dos meses já salvos.':'O cálculo será liberado depois de salvar os dois nomes.'}</p></form></section>`;
  }
  function chart(history, months = 6, metric = 'kwh', end = C.currentMonth()) {
    const series = C.series(history, months, end), values = series.map(item => metric === 'kwh' ? item.kwh : item.value), max = Math.max(...values, 1);
    const chosen = series.find(item => item.id === state.selectedMonth) || series[series.length - 1];
    const total = series.reduce((sum, item) => sum + (metric === 'kwh' ? item.kwh : item.value), 0);
    const display = item => metric === 'kwh' ? num(item.kwh) + ' kWh' : fmt(item.value);
    return `<div class="chart-summary"><div><strong>${metric === 'kwh'?num(total)+' <small>kWh</small>':fmt(total)}</strong><span class="muted text-small">somados no período · parte do medidor individual</span></div><span class="chip">${months} meses</span></div><div class="chart-wrap"><div class="chart-guides" aria-hidden="true"><i></i><i></i><i></i><i></i></div><div class="chart-bars" style="--columns:${months}">${series.map((item,i) => `<button type="button" class="chart-column ${item.exists?'has-data':'no-data'} ${item.id===chosen.id?'is-selected':''}" data-chart="${item.id}" aria-label="${esc(C.monthName(item.id))}: ${item.exists?display(item):'sem registro'}" aria-pressed="${item.id===chosen.id}"><span class="chart-value">${item.exists? (metric==='kwh'?num(item.kwh):fmt(item.value)):'—'}</span><span class="chart-slot"><span class="chart-bar" style="height:${item.exists&&values[i]>0?Math.max(2,values[i]/max*100):0}%;--bar-i:${i}"></span></span><span class="chart-label">${esc(item.label)}</span></button>`).join('')}</div></div><div class="chart-detail" id="chartDetail"><span>${C.monthName(chosen.id)}</span><strong>${chosen.exists?display(chosen):'0 · Sem registro'}</strong></div><p class="hint">${history.length?'Toque em um mês para ver os valores. Meses sem registro não entram na média.':'Seu gráfico começa em zero. Salve o primeiro cálculo para acompanhar sua evolução.'}</p>`;
  }
  function home() {
    const now = C.currentMonth(), latest = state.history.find(row => row.id === now) || state.history[0];
    const previous = latest ? state.history.find(row => row.id === C.shiftMonth(latest.id, -1)) : null;
    const change = previous && previous.meuKwh > 0 ? (latest.meuKwh / previous.meuKwh - 1) * 100 : null;
    const due = state.history.filter(row => !row.pago), outstanding = due.reduce((sum,row)=>sum+row.irmaoValor,0);
    const greeting = state.demo ? 'Ana' : C.cleanName(state.snap?.profile?.nome || state.snap?.user?.user_metadata?.nome).split(' ')[0];
    $('pageHeading').textContent = greeting ? `Olá, ${greeting}.` : 'Boas-vindas ao Celestrick.';
    $('pageSubtitle').textContent = 'Sua energia em dia. Sua divisão sem complicação.';
    return `<div class="view-stack"><section class="hero-card"><div class="hero-copy"><span class="eyebrow">${latest?esc(C.monthName(latest.id)):'Seu ponto de partida'}</span><h2>${latest?'Mais clareza.<br>Menos contas na cabeça.':'Cada kWh conta.<br>Comece pelo primeiro.'}</h2><p>${latest?'Acompanhe o consumo, organize os repasses e saiba quanto cada pessoa deve pagar.':'Adicione quem divide a conta e registre seu consumo. O resto fica organizado aqui.'}</p>${linkView(latest?'Fazer novo cálculo':'Calcular minha conta','calc','arrow-right','primary')}</div><div class="hero-stat">${A.render(currentAvatar()==='initial'?'volt':currentAvatar(),accountName(),'hero-mascot')}<span class="stat-label">${latest?'Sua parte na última conta':'Sua parte na conta'}</span><strong>${fmt(latest?.meuValor)}</strong><span class="text-small">${latest?num(latest.meuKwh)+' kWh registrados':'0 kWh · Nenhum registro ainda'}</span></div></section><section class="stat-grid"><article class="stat-card"><span class="metric-icon blue">${icon('zap')}</span><span class="stat-label">Seu consumo</span><strong class="stat-value">${num(latest?.meuKwh)} <small>kWh</small></strong><span class="stat-caption">${latest?esc(C.monthName(latest.id,true))+' · medidor individual':'Comece salvando um cálculo'}</span></article><article class="stat-card"><span class="metric-icon">${icon('wallet')}</span><span class="stat-label">Total da conta</span><strong class="stat-value">${fmt(latest?.valorTotal)}</strong><span class="stat-caption">${latest?'Valor da fatura registrada':'Nenhuma fatura cadastrada'}</span></article><article class="stat-card"><span class="metric-icon ${due.length?'amber':'green'}">${icon('clock')}</span><span class="stat-label">Repasses pendentes</span><strong class="stat-value">${fmt(outstanding)}</strong><span class="stat-caption">${due.length?due.length+' registro(s) em aberto':'Nenhum repasse pendente'}</span></article><article class="stat-card"><span class="metric-icon green">${icon('trend')}</span><span class="stat-label">Variação de consumo</span><strong class="stat-value">${change===null?'0%':(change>0?'+':'')+num(change)+'%'}</strong><span class="stat-caption">${change===null?'Aguardando dois meses consecutivos':'Em relação ao mês anterior'}</span></article></section><div class="page-grid"><section class="card"><div class="card-head"><div><span class="eyebrow">Sua energia ao longo do tempo</span><h2 class="card-title">Seu consumo nos últimos meses</h2></div>${linkView('Análises','analytics','arrow-right','ghost small')}</div>${chart(state.history)}</section><section class="card next-action"><div class="card-head"><h2 class="card-title">Tudo no seu ritmo</h2>${icon('target')}</div><div class="progress-orbit"><strong>${state.history.length}<small>/ 50</small></strong><span>registros salvos</span></div><p class="muted">${state.history.length>=50?'Seu histórico chegou ao limite. Exporte uma cópia e escolha quais registros deseja apagar.':'Cada mês salvo deixa sua visão de consumo mais completa.'}</p>${linkView('Organizar histórico','history','history','secondary')}</section></div>${!C.hasNames(state.cfg)||state.history.length===0?nameForm():`<section class="card people-summary"><div><span class="eyebrow">Quem divide a conta</span><h2 class="card-title">${esc(state.cfg.nomeMe)} <span class="muted">&</span> ${esc(state.cfg.nomeBro)}</h2></div>${linkView('Editar pessoas','profile','user','ghost small')}</section>`}<section><div class="section-heading"><div><span class="eyebrow">Pequenas escolhas, bons hábitos</span><h2>Energia bem aproveitada</h2></div><button class="mini-link" data-tips>Ver todas as dicas ${icon('arrow-right')}</button></div>${tipsHTML(3)}</section></div>`;
  }
  function calc() {
    const names = C.hasNames(state.cfg), disabled = !names || (!active() && !state.demo);
    const d = state.draft;
    const field = (name, label, unit, hint = '', required = false) => `<label class="field">${label}<span class="input-wrap"><input name="${name}" id="input-${name}" inputmode="decimal" autocomplete="off" value="${esc(d[name]||'')}" placeholder="${required?'0':'0,00'}" ${required?'required':''}><span class="input-unit">${unit}</span></span>${hint?`<span class="hint">${hint}</span>`:''}</label>`;
    return `<div class="view-stack">${!names?nameForm():`<div class="people-summary card compact"><span>${icon('user')} ${esc(state.cfg.nomeMe)} <span class="muted">&</span> ${esc(state.cfg.nomeBro)}</span>${linkView('Editar nomes','profile','settings','ghost small')}</div>`}<div class="calculator-layout"><form id="calculatorForm" class="view-stack"><fieldset ${disabled?'disabled':''} class="view-stack fieldset-reset"><section class="card"><div class="card-head"><div><span class="step-label">01 · Leitura</span><h2 class="card-title">Quanto você consumiu?</h2></div>${icon('calculator')}</div><div class="form-grid date-row"><label class="field date-field"><span class="field-label">Mês de referência</span><input type="month" name="mes" value="${esc(d.mes)}" required></label><label class="field date-field"><span class="field-label">Vencimento <span class="optional">opcional</span></span><input type="date" name="vencimento" value="${esc(d.vencimento||'')}"></label></div><div class="form-grid">${field('ant','Leitura anterior','kWh','O número do seu medidor no início do período.',true)}${field('atu','Leitura atual','kWh','O número do mesmo medidor agora.',true)}</div><div class="meter-preview"><span>${icon('zap')} Consumo do seu medidor</span><strong id="meterPreview">${Number.isFinite(C.parse(d.atu))&&Number.isFinite(C.parse(d.ant))?num(Math.max(0,C.parse(d.atu)-C.parse(d.ant))):'0'} <small>kWh</small></strong></div></section><section class="card"><div class="card-head"><div><span class="step-label">02 · Fatura</span><h2 class="card-title">Os números da conta de luz</h2></div>${icon('file')}</div><div class="form-grid">${field('kwhTot','Consumo total da fatura','kWh','É o consumo do mês, não a leitura do relógio.',true)}${field('vTot','Valor total da fatura','R$','O total com taxas que aparece na conta.',true)}${field('cosip','Iluminação pública · COSIP','R$')}${field('band','Bandeira tarifária','R$')}${field('outros','Outros valores','R$','Multa, juros ou outros acréscimos.')}</div><p class="hint">Informe cada taxa uma vez. Elas serão retiradas do total para calcular o preço médio da energia.</p><label class="field">Como dividir a bandeira?<select name="bandMode"><option value="meio" ${d.bandMode!=='prop'?'selected':''}>Metade para cada pessoa</option><option value="prop" ${d.bandMode==='prop'?'selected':''}>Proporcional ao consumo</option></select></label><p class="hint">Energia proporcional ao consumo; COSIP e outros valores divididos igualmente.</p></section><div id="calcFeedback" class="error-text" role="alert"></div><button class="button primary calculate-button" type="submit">${icon('zap')} Calcular divisão</button></fieldset></form><div class="view-stack result-column"><section id="calculationResult" aria-live="polite">${resultHTML()}</section><section class="card compact"><h3>Importar conta de luz</h3><p class="muted text-small">Leia o PDF da sua fatura e confira os valores para preencher o cálculo. O arquivo fica neste aparelho.</p><div class="pdf-actions">${btn('Importar fatura PDF','import-pdf','upload','primary',!writable()?'disabled':'')}${btn('Compartilhar PDF','share-pdf','share','secondary',state.demo?'disabled':'')}</div></section></div></div></div>`;
  }
  function resultHTML() {
    const r = state.result;
    if (!r?.ok) return `<div class="card result-empty">${empty('Sua divisão aparece aqui',C.hasNames(state.cfg)?'Preencha os dados da fatura e toque em Calcular divisão.':'Primeiro, adicione os dois nomes. Depois, preencha a conta para calcular.')}</div>`;
    const person = (p,index) => `<article class="person-card ${index?'second':''}"><div class="person-header"><span class="person-avatar">${esc(p.name.charAt(0).toUpperCase())}</span><div><h3>${esc(p.name)}</h3><span class="muted text-small">${index?'Consumo restante':'Medidor individual'} · ${num(p.kwh)} kWh</span></div></div><strong class="person-value">${fmt(p.total)}</strong><div class="breakdown">${[['Energia',p.energia],['COSIP · metade',p.cosip],[r.mode==='prop'?'Bandeira · proporcional':'Bandeira · metade',p.band],['Outros · metade',p.outros]].map(([label,value])=>`<div class="line-item"><span>${label}</span><strong>${fmt(value)}</strong></div>`).join('')}</div></article>`;
    const existing = state.history.some(row=>row.id===r.mes);
    return `<div class="card result-card"><div class="card-head"><div><span class="eyebrow">${esc(C.monthName(r.mes))}</span><h2 class="card-title">Divisão pronta</h2></div><span class="badge success">${icon('check')} Conferido</span></div><div class="result-total"><span>Total da fatura</span><strong>${fmt(r.total)}</strong></div><div class="split-grid">${person(r.me,0)}${person(r.bro,1)}</div><p class="hint">Energia: R$ ${r.tarifa.toLocaleString('pt-BR',{minimumFractionDigits:4,maximumFractionDigits:4})}/kWh. Os centavos são distribuídos para que as duas partes somem exatamente o total.</p>${r.vencimento?`<p class="due-badge">${icon('calendar')} Vencimento: ${safeDate(r.vencimento)}</p>`:''}<div class="stack">${state.demo?`<button type="button" class="button primary" data-auth="signup">Usar meus dados · teste grátis ${icon('arrow-right')}</button><p class="hint">Demonstração: os valores podem ser explorados, mas não são salvos na sua conta.</p>`:`${btn(existing?'Atualizar mês salvo':'Salvar no histórico','save-record','check','primary',(!writable()||!C.canSave(state.history,r.mes))?'disabled':'')}${btn('Compartilhar resumo','share-result','share','secondary')}`}</div>${!C.canSave(state.history,r.mes)?'<p class="error-text">Limite de 50 registros atingido. Apague um mês no Histórico para liberar espaço.</p>':''}</div>`;
  }
  function historyView() {
    const query = state.query.toLocaleLowerCase('pt-BR');
    const list = state.history.filter(row => (state.filter==='all'||(state.filter==='paid'?row.pago:!row.pago)) && (!query || `${C.monthName(row.id)} ${row.id} ${row.nomeMe} ${row.nomeBro}`.toLocaleLowerCase('pt-BR').includes(query)));
    const rows = list.map(row => {
      const late = !row.pago && row.vencimento && row.vencimento < C.today();
      return `<article class="history-card" data-record="${row.id}"><div class="history-top"><div class="month-tile"><span>${esc(C.monthName(row.id,true))}</span><small>${row.id.slice(0,4)}</small></div><div class="history-title"><h3>${esc(C.monthName(row.id))}</h3><div class="history-meta"><span>${num(row.kwhTotal)} kWh no total</span><span>${row.vencimento?'Vence em '+safeDate(row.vencimento):'Sem vencimento informado'}</span></div></div><div class="history-total"><strong>${fmt(row.valorTotal)}</strong><span class="badge ${row.pago?'success':late?'danger':'warning'}">${row.pago?'Pago':late?'Atrasado':'Pendente'}</span></div></div><div class="history-people"><span><i class="status-dot blue"></i>${esc(row.nomeMe||'Nome não informado')} <strong>${fmt(row.meuValor)}</strong></span><span><i class="status-dot amber"></i>${esc(row.nomeBro||'Nome não informado')} <strong>${fmt(row.irmaoValor)}</strong></span></div><div class="history-actions">${btn(row.pago?'Marcar não pago':'Marcar como pago','toggle-paid',row.pago?'refresh':'check',row.pago?'secondary small':'primary small',`data-id="${row.id}" ${!writable()?'disabled':''}`)}${btn('Abrir','open-record','file','ghost small',`data-id="${row.id}"`)}${btn('Resumo','share-record','share','ghost small',`data-id="${row.id}" ${state.demo?'disabled':''}`)}${btn('Excluir','delete-record','trash','ghost small danger-text',`data-id="${row.id}" ${!writable()?'disabled':''}`)}</div></article>`;
    }).join('');
    return `<div class="view-stack"><section class="card history-overview"><div><span class="eyebrow">Sua memória de consumo</span><h2>${state.history.length} <span class="muted">de 50 registros</span></h2><p class="muted text-small">Guarde os meses que importam. Você escolhe o que apagar.</p></div><div class="history-capacity"><div class="progress-track"><div class="progress-fill" style="width:${Math.min(100,state.history.length/50*100)}%"></div></div><span class="hint">${state.history.length>=50?'Limite atingido. Novos meses precisam de espaço.':(50-state.history.length)+' espaços disponíveis'}</span></div></section><div class="toolbar"><div class="segmented" aria-label="Filtrar histórico">${[['all','Todos'],['pending','Pendentes'],['paid','Pagos']].map(([value,label])=>`<button type="button" data-filter="${value}" aria-pressed="${state.filter===value}">${label}</button>`).join('')}</div><label class="search-field">${icon('search')}<input id="historySearch" aria-label="Buscar mês ou nome" placeholder="Buscar mês ou nome" value="${esc(state.query)}"></label></div><p class="hint history-explanation">O status indica o repasse da segunda pessoa. É um controle manual e não confirma o pagamento à distribuidora.</p><div class="history-list">${rows||empty(state.history.length?'Nenhum resultado':'Seu histórico começa aqui',state.history.length?'Experimente outro nome, mês ou filtro.':'Faça uma divisão e salve o mês. Nenhum exemplo será incluído no seu histórico.',state.history.length?'':linkView('Fazer primeiro cálculo','calc','plus','primary'))}</div><div class="history-bottom"><div class="row">${btn('Exportar CSV','export-csv','download','secondary small',!state.history.length||state.demo?'disabled':'')}${btn('Baixar cópia de segurança','export-backup','download','ghost small',state.demo?'disabled':'')}</div>${btn('Apagar todo o histórico','delete-all','trash','ghost small danger-text',!state.history.length||!writable()?'disabled':'')}</div></div>`;
  }
  function tipsHTML(limit) {
    const tips = window.CELESTRICK_TIPS;
    if (!tips) return '';
    const all = tips.cards.slice(0,limit||tips.cards.length);
    const icons = { banho:'zap',clima:'plug',geladeira:'plug',luz:'lightbulb',espera:'clock',comparar:'calculator' };
    return `<div class="tip-grid">${all.map((tip,index)=>`<article class="tip-card">${A.render(({banho:'chuveirao',clima:'lumi',geladeira:'frost',luz:'volt',espera:'lumi',comparar:'lumi'})[tip.id]||'lumi','','tip-mascot')}<span class="eyebrow">${esc(tip.tag)}</span><h3>${esc(tip.title)}</h3><p>${esc(tip.text)}</p><a class="mini-link" href="${esc(tips.sources[tip.source].url)}" target="_blank" rel="noopener noreferrer">${esc(tips.sources[tip.source].name.split(' — ')[0])} ${icon('arrow-right')}</a></article>`).join('')}</div>`;
  }
  function analytics() {
    const tabs = [['overview','Consumo'],['appliances','Aparelhos'],['forecast','Previsão'],['tips','Dicas']];
    const nav = `<div class="segmented analytics-tabs" aria-label="Ferramentas de análise">${tabs.map(([id,label])=>`<button type="button" data-analysis="${id}" aria-pressed="${id===state.analyticsTab}">${label}</button>`).join('')}</div>`;
    let content = '';
    if(state.analyticsTab==='overview') {
      const series = C.series(state.history,state.chartMonths), real = series.filter(row=>row.exists), sum = real.reduce((s,r)=>s+r.kwh,0), average = real.length?sum/real.length:0;
      const max = real.length?real.reduce((best,row)=>row.kwh>best.kwh?row:best,real[0]):null;
      const goal = C.parse(state.cfg.goal), latest = state.history.find(row=>row.id===C.currentMonth()), progress = Number.isFinite(goal)&&goal>0?(latest?.meuKwh||0)/goal*100:0;
      content = `<section class="card"><div class="card-head"><div><span class="eyebrow">Decisões com dados reais</span><h2 class="card-title">Seu consumo nos últimos meses</h2></div><div class="row"><label class="field compact-field"><span class="sr-only">Métrica do gráfico</span><select id="chartMetric"><option value="kwh" ${state.chartMetric==='kwh'?'selected':''}>Consumo · kWh</option><option value="value" ${state.chartMetric==='value'?'selected':''}>Sua parte · R$</option></select></label><label class="field compact-field"><span class="sr-only">Período do gráfico</span><select id="chartMonths"><option value="6" ${state.chartMonths===6?'selected':''}>6 meses</option><option value="12" ${state.chartMonths===12?'selected':''}>12 meses</option></select></label></div></div>${chart(state.history,state.chartMonths,state.chartMetric)}</section><div class="grid-3"><article class="card"><span class="stat-label">Média dos meses registrados</span><strong class="stat-value">${num(average)} <small>kWh</small></strong><p class="hint">${real.length} mês(es) com dados no período</p></article><article class="card"><span class="stat-label">Maior consumo registrado</span><strong class="stat-value">${num(max?.kwh)} <small>kWh</small></strong><p class="hint">${max?C.monthName(max.id):'Aguardando seu primeiro registro'}</p></article><article class="card"><span class="stat-label">Total da sua parte</span><strong class="stat-value">${fmt(real.reduce((s,row)=>s+row.value,0))}</strong><p class="hint">Somente os meses do período selecionado</p></article></div><section class="card"><div class="card-head"><div><span class="eyebrow">Um objetivo de cada vez</span><h2 class="card-title">Sua meta de consumo</h2></div>${icon('target')}</div><p class="muted">Defina um limite mensal para o medidor individual. O acompanhamento usa o mês atual salvo no histórico.</p><form id="goalForm" class="row"><label class="field grow">Meta mensal em kWh<input name="goal" inputmode="decimal" placeholder="Ex.: 200" value="${esc(state.cfg.goal)}" required ${!writable()?'disabled':''}></label><button class="button secondary" ${!writable()?'disabled':''}>${icon('check')} Salvar meta</button></form>${Number.isFinite(goal)&&goal>0?`<div class="line-item"><span>${num(latest?.meuKwh)} de ${num(goal)} kWh</span><strong>${num(progress)}%</strong></div><div class="progress-track"><div class="progress-fill ${progress>100?'over':''}" style="width:${Math.min(100,progress)}%"></div></div><p class="hint">${latest?(progress>100?'O consumo registrado ultrapassou sua meta.':'Seu consumo registrado está dentro da meta.'):'Ainda não há conta salva para este mês.'}</p>`:''}</section>`;
    } else if(state.analyticsTab==='appliances') content = appliancesView();
    else if(state.analyticsTab==='forecast') content = forecastView();
    else content = `<section class="card tips-intro"><span class="eyebrow">Conhecimento que vira hábito</span><h2>O que pesa na sua energia?</h2><p class="muted">Potência e tempo de uso precisam andar juntos. Um aparelho potente usado por minutos pode consumir menos que outro ligado o dia inteiro.</p><p class="hint">Orientações com fontes oficiais. O Celestrick é independente e não representa as distribuidoras.</p></section>${tipsHTML()}<section class="card"><h3>Compare na prática</h3><p class="muted">Adicione seus aparelhos para ver uma lista do maior para o menor consumo estimado.</p><button class="button primary" data-analysis="appliances">${icon('calculator')} Abrir simulador de aparelhos</button></section>`;
    return `<div class="view-stack">${nav}${content}</div>`;
  }
  function appliancesView() {
    const apps = state.appliances.slice().sort((a,b)=>b.kwh-a.kwh), max=Math.max(...apps.map(x=>x.kwh),1), latest=state.history[0];
    return `<div class="calculator-layout"><section class="card"><div class="card-head"><div><span class="eyebrow">Simulador de aparelhos</span><h2 class="card-title">Quem consome mais por aí?</h2></div>${icon('plug')}</div><p class="muted text-small">Informe os dados do aparelho. A lista é ordenada pelo consumo estimado, do maior para o menor.</p><form id="applianceForm" class="view-stack"><fieldset class="fieldset-reset view-stack" ${!writable()?'disabled':''}><label class="field">Começar com um exemplo<select id="appliancePreset"><option value="">Preencher manualmente</option>${(window.CELESTRICK_TIPS?.examples||[]).map((item,i)=>`<option value="${i}">${esc(item.name)} · exemplo</option>`).join('')}</select></label><label class="field">Nome do aparelho<input name="name" placeholder="Ex.: Chuveiro do banheiro" maxlength="40" required></label><label class="field">Como estimar<select name="mode" id="applianceMode"><option value="power">Potência e tempo de uso</option><option value="label">Consumo mensal da etiqueta</option></select></label><div class="form-grid" id="powerFields"><label class="field">Potência (W)<input name="watts" inputmode="decimal" placeholder="Ex.: 5500"></label><label class="field">Horas por dia<input name="hours" inputmode="decimal" placeholder="Ex.: 0,5 = 30 min"></label><label class="field">Dias de uso no mês<input name="days" type="number" min="1" max="31" value="30"></label></div><label class="field" id="labelKwhField" hidden>Consumo da etiqueta (kWh/mês)<input name="labelKwh" inputmode="decimal" placeholder="Copie da etiqueta do aparelho"></label><label class="field">Tarifa estimada (R$/kWh)<input name="tariff" inputmode="decimal" placeholder="Informe sua tarifa" value="${latest?esc(C.localNumber(Math.round(latest.tarifa*10000)/10000)):''}" required></label><p class="hint">Para geladeira e aparelhos com potência variável, prefira o consumo mensal da etiqueta ou uma medição.</p><div id="applianceFeedback" role="alert" class="error-text"></div><button class="button primary">${icon('plus')} Adicionar aparelho</button></fieldset></form></section><section class="card"><div class="card-head"><div><span class="eyebrow">Do maior para o menor consumo</span><h2 class="card-title">Seus aparelhos</h2></div><span class="chip">${apps.length}</span></div>${apps.length?`<div class="appliance-list">${apps.map((a,i)=>`<article class="appliance-item"><div class="row"><span class="rank-number">${String(i+1).padStart(2,'0')}</span><div class="grow"><strong>${esc(a.name)}</strong><p class="hint">${num(a.kwh)} kWh/mês · ${fmt(a.cost)}</p></div>${btn('','remove-appliance','trash','ghost small',`data-id="${esc(a.id)}" aria-label="Remover ${esc(a.name)}" ${!writable()?'disabled':''}`)}</div><div class="cost-track"><div class="cost-bar" style="width:${a.kwh/max*100}%"></div></div></article>`).join('')}</div><div class="result-total"><span>Total estimado</span><strong>${fmt(apps.reduce((s,a)=>s+a.cost,0))}</strong></div><div class="line-item"><span>Consumo somado</span><strong>${num(apps.reduce((s,a)=>s+a.kwh,0))} kWh</strong></div>`:empty('Descubra seus maiores consumos','Adicione o primeiro aparelho para comparar. Sua lista começa vazia, sem gastos inventados.')}<p class="hint">Estimativa: W × horas/dia × dias ÷ 1.000. O custo usa a tarifa informada e não inclui taxas. Os aparelhos não medem seu consumo real.</p></section></div>`;
  }
  function forecastView() {
    const latest=state.history[0];
    return `<div class="grid-2"><section class="card"><div><span class="eyebrow">Olhe para o próximo mês</span><h2 class="card-title">Previsão da conta</h2></div><p class="muted text-small">Uma projeção baseada no consumo registrado até agora, mantendo o mesmo ritmo até o fim do ciclo.</p><form id="forecastForm" class="view-stack"><fieldset class="fieldset-reset view-stack" ${!writable()?'disabled':''}><div class="form-grid"><label class="field">Dias decorridos<input name="elapsed" type="number" min="1" max="62" placeholder="Ex.: 15" required></label><label class="field">Dias do ciclo<input name="days" type="number" min="1" max="62" value="30" required></label><label class="field">Consumo até agora (kWh)<input name="consumed" inputmode="decimal" placeholder="Ex.: 90" required></label><label class="field">Tarifa estimada (R$/kWh)<input name="tariff" inputmode="decimal" value="${latest?esc(C.localNumber(Math.round(latest.tarifa*10000)/10000)):''}" placeholder="Informe sua tarifa" required></label><label class="field">Taxas estimadas (R$)<input name="fees" inputmode="decimal" placeholder="0,00"></label></div><div id="forecastFeedback" class="error-text" role="alert"></div><button class="button primary">${icon('trend')} Projetar consumo</button></fieldset></form></section><section class="card forecast-result" id="forecastResult" aria-live="polite">${empty('Sua previsão aparece aqui','Preencha os dados para estimar consumo e valor. Essa previsão não é uma fatura nem garantia de economia.')}</section></div>`;
  }
  function paymentPanel() {
    const p = state.snap?.profile, access = state.snap?.access;
    if(state.demo) return `<section class="card" id="proPlan">${A.render('volt','','offer-avatar')}<span class="eyebrow">O próximo passo é seu</span><h3>Experimente com a sua conta de luz.</h3><p class="muted">Saiba quanto cada pessoa paga, guarde os meses e compartilhe uma divisão clara.</p><button type="button" class="button primary" data-auth="signup">Começar teste grátis ${icon('arrow-right')}</button><p class="hint">1 dia após confirmar o e-mail. Sem cartão de crédito.</p></section>`;
    if(access==='pro'&&active()) return `<section class="plan-card pro-active" id="proPlan"><span class="badge success">${icon('check')} PRO ATIVO</span><h2>${p?.cortesia?'Seu PRO é vitalício.':'Seu acesso está ativo.'}</h2><p>${p?.cortesia?'Todas as funções desta versão, sem cobrança e sem renovação.':'Validade: '+(p?.pro_ate?new Date(p.pro_ate).toLocaleDateString('pt-BR'):'consulte seu perfil')+'.'}</p></section>`;
    return `<section class="plan-card" id="proPlan"><div class="card-head"><span class="badge warning">AMBIENTE DE TESTES</span>${icon('zap')}</div><span class="eyebrow">Celestrick PRO · plano anual</span><h2>Mais controle, o ano inteiro.</h2><div class="plan-price">${fmt(window.CELESTRICK_CONFIG.annualPrice)}<small>/ 12 meses</small></div><ul class="feature-list"><li>${icon('check')} Divisão, análises e ferramentas de consumo</li><li>${icon('check')} Até 50 meses de histórico sincronizado</li><li>${icon('check')} Importação de faturas PDF e lembretes</li></ul><div class="warning-box">${icon('info')} <p>Pagamentos reais ainda não estão disponíveis. Somente a conta autorizada pode testar a integração.</p></div>${isTestAccount()?btn(state.paymentBusy?'Abrindo…':'Testar pagamento do PRO','checkout','arrow-right','primary',state.paymentBusy?'disabled':''):'<p class="hint">Aguarde a disponibilidade do pagamento oficial.</p>'}<p class="hint">O Mercado Pago abre em sua própria página. A verificação do plano continua sendo feita pelo servidor.</p><div id="checkoutFeedback" role="status"></div></section>`;
  }
  function paymentsHTML() {
    const rows=state.payments;
    return `<section class="card"><div class="card-head"><div><span class="eyebrow">Acompanhamento no servidor</span><h2 class="card-title">Pagamentos do PRO</h2></div>${btn('Verificar','refresh-payments','refresh','ghost small',state.checkingPayments?'disabled':'')}</div>${new URLSearchParams(location.search).has('pagamento')?'<p class="warning-box">Você retornou do Mercado Pago. O retorno, por si só, não confirma uma aprovação. Verifique o status abaixo.</p>':''}${state.paymentsError?`<p class="error-text">${esc(state.paymentsError)}</p>`:''}<div class="payment-list">${rows.length?rows.map(row=>`<article class="payment-item"><div><strong>${fmt(row.valor)} · ${row.ambiente==='teste'?'Teste':'PRO anual'}</strong><p class="hint">${new Date(row.criado_em).toLocaleString('pt-BR')}</p></div><span class="badge ${row.status==='aprovado'?'success':row.status==='erro'?'danger':'warning'}">${row.status==='aprovado'?'Aprovado':row.status==='erro'?'Não concluído':'Aguardando confirmação'}</span>${row.status==='aprovado'&&row.ambiente==='teste'?'<p class="hint">Pagamento de teste aprovado. A liberação depende da confirmação do servidor.</p>':''}</article>`).join(''):'<p class="muted text-small">Toque em Verificar para consultar seus pagamentos. Não exibimos uma aprovação sem confirmação do servidor.</p>'}</div></section>`;
  }
  function profile() {
    const snap = state.snap || {}, name = accountName(), email = state.demo ? 'Demonstração sem cadastro' : snap.user?.email || '';
    let legacy = false; try { legacy = !!localStorage.getItem('celestrick.hist'); } catch {}
    return `<div class="view-stack">
      ${cloudPanel()}
      ${reminderPanel()}
      <div class="account-grid">
        <div class="view-stack">
          <section class="card account-card">
            <div class="card-head"><div class="person-header">${A.render(currentAvatar(),name,'profile-avatar')}<div><span class="eyebrow">Sua conta</span><h2>${esc(name||'Minha conta')}</h2><p class="muted account-email">${esc(email)}</p></div></div></div>
            ${!state.demo?`<button type="button" id="profileLogout" data-action="logout" class="button secondary profile-logout">${icon('logout')} Sair da conta</button>`:''}
            <form id="profileForm" class="view-stack"><label class="field">Como podemos chamar você?<input name="name" value="${esc(name)}" maxlength="60" autocomplete="name" required ${state.demo||state.snap?.offline?'disabled':''}></label><button class="button secondary" ${state.demo||state.snap?.offline?'disabled':''}>${icon('check')} Atualizar meu nome</button><p class="hint">Este é o nome usado nas boas-vindas do início.</p></form>
            <div class="setting-row"><span>Plano atual</span><strong>${state.demo?'Demonstração':accessLabel(snap)}</strong></div>
            ${snap.access==='teste'&&!state.demo?'<div class="trial-countdown"><span>Tempo restante do teste grátis</span><strong id="trialCountdown" aria-live="off">Conferindo prazo…</strong><small>Prazo da sua conta, contado a partir da confirmação do e-mail</small></div>':''}
          </section>
          ${avatarPicker()}
          ${nameForm()}
        </div>
        <div class="view-stack">${paymentPanel()}${!state.demo?paymentsHTML():''}</div>
      </div>
      <section class="card"><div class="card-head"><div><span class="eyebrow">Seus dados, sob seu controle</span><h2 class="card-title">Preferências e cópia de segurança</h2></div>${icon('settings')}</div>
        <div class="settings-list">
          <div class="setting-row"><div><strong>Aparência</strong><p class="hint">Alterne entre claro e escuro.</p></div>${btn('Trocar tema','theme','moon','secondary small')}</div>
          <div class="setting-row"><div><strong>Histórico e aparelhos</strong><p class="hint">Históricos sincronizados com sua conta. Aparelhos e preferências continuam locais e são incluídos na cópia.</p></div>${btn('Baixar cópia','export-backup','download','secondary small',state.demo?'disabled':'')}</div>
          <div class="setting-row"><div><strong>Restaurar uma cópia</strong><p class="hint">Importe um backup do Celestrick. Você confirma antes de substituir os meses carregados e sincronizar as mudanças.</p></div>${btn('Importar arquivo','import-backup','upload','secondary small',!writable()?'disabled':'')}<input type="file" id="backupInput" accept="application/json,.json" hidden></div>
          ${legacy?`<div class="setting-row"><div><strong>Histórico de versões antigas</strong><p class="hint">Foi encontrado um histórico anterior ao login neste aparelho.</p></div>${btn('Importar histórico antigo','import-legacy','history','secondary small',!writable()?'disabled':'')}</div>`:''}
          <div class="setting-row"><div><strong>Atualizações</strong><p class="hint">Celestrick ${esc(window.CELESTRICK_CONFIG.version)}</p></div>${btn('Verificar atualização','update-check','refresh','secondary small')}</div>
          <div class="setting-row"><div><strong>Leve o Celestrick com você</strong><p class="hint">Adicione o aplicativo à tela inicial do celular.</p></div>${btn('Instalar aplicativo','install','download','secondary small')}</div>
        </div>
      </section>
      <section class="card help-card"><h3>Precisa de uma referência oficial?</h3><p class="muted text-small">Consulte o site da sua distribuidora para a fatura e os serviços de energia. O Celestrick é independente, sem vínculo com a Celesc.</p><a href="https://www.celesc.com.br/" target="_blank" rel="noopener noreferrer" class="mini-link">Acessar o site oficial da Celesc ${icon('arrow-right')}</a></section>
    </div>`;
  }
  function render() {
    if(!state.demo && !active()) { if (state.snap?.user) gate(state.snap.access==='expirado'||trialDeadlineReached()||proDeadlineReached()?'expired':'verify'); return; }
    if(!state.loaded) return;
    const headings={home:['',''],history:['Seu histórico.','Organizado por mês, com cada repasse no seu lugar.'],calc:['Vamos dividir a conta.','Duas pessoas. Um cálculo transparente.'],analytics:['Conheça sua energia.','Compare, simule e encontre hábitos que fazem diferença.'],profile:['Do seu jeito.','Sua conta, seu plano e suas preferências.']};
    $('pageHeading').textContent=headings[state.view][0]; $('pageSubtitle').textContent=headings[state.view][1];
    document.querySelectorAll('[data-view]').forEach(node=>{node.setAttribute('aria-current',node.dataset.view===state.view?'page':'false');node.classList.toggle('active',node.dataset.view===state.view);});
    $('viewRoot').innerHTML=({home,history:historyView,calc,analytics,profile}[state.view])();
    updateAccount(); updateCountdown(); updateSyncUI(); updatePendingBanner();
  }
  function updateCountdown() {
    if (!state.demo && state.snap?.user && (trialDeadlineReached() || proDeadlineReached() || (state.snap.offline && state.snap.offlineUntil<=Date.now()))) {
      if ($('accessGate').hidden) { closeConfirm(false); const key=state.uid+':'+state.snap.access; gate(trialDeadlineReached()||proDeadlineReached()?'expired':'verify'); if(trialRecheckKey!==key){trialRecheckKey=key;window.CelestrickAuth.refreshAccess();} }
      return;
    }
    if (state.snap?.offline && state.snap.offlineUntil <= Date.now()) {
      const key = state.uid + ':' + state.snap.offlineUntil;
      if (offlineRecheck !== key) { offlineRecheck = key; window.CelestrickAuth.refreshAccess(); updateAccount(); }
    }
    const banner = $('trialBanner'), profileClock = $('trialCountdown');
    if (!banner) return;
    const visible = !state.demo && Boolean(state.uid) && state.snap?.access === 'teste';
    banner.hidden = !visible;
    if (!visible) { trialLastExpired = false; return; }
    if (!banner.querySelector('[data-trial-unit]')) {
      banner.innerHTML = `<div class="trial-copy"><span class="eyebrow">Seu teste grátis</span><strong id="trialMessage">Aproveite seus dias de teste.</strong><p class="hint" id="trialHint">Conheça os recursos com seus próprios dados.</p></div><div class="trial-clock" aria-label="Tempo restante" aria-live="off">${[['days','Dias'],['hours','Horas'],['minutes','Minutos'],['seconds','Segundos']].map(([unit,label])=>`<span class="trial-unit"><strong data-trial-unit="${unit}">00</strong><small>${label}</small></span>`).join('')}</div><div class="trial-action"><button type="button" class="button primary small" data-action="view-pro">Conhecer o PRO ${icon('arrow-right')}</button><small>Sem cobrança automática</small></div>`;
    }
    const end = Date.parse(state.snap?.profile?.teste_fim || '');
    if (!Number.isFinite(end)) {
      $('trialMessage').textContent = 'Estamos conferindo seu prazo.';
      $('trialHint').textContent = 'Atualize seu acesso no Perfil para consultar o período.';
      banner.querySelectorAll('[data-trial-unit]').forEach(node=>node.textContent='—');
      if (profileClock) profileClock.textContent = 'Prazo em verificação';
      return;
    }
    const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    const units = { days: Math.floor(seconds / 86400), hours: Math.floor(seconds / 3600) % 24, minutes: Math.floor(seconds / 60) % 60, seconds: seconds % 60 };
    Object.entries(units).forEach(([unit,value]) => { const node=banner.querySelector(`[data-trial-unit="${unit}"]`); const label=String(value).padStart(2,'0'); if(node.textContent!==label)node.textContent=label; });
    banner.classList.toggle('is-ending', seconds > 0 && seconds <= 86400);
    banner.classList.toggle('is-expired', seconds === 0);
    const message = seconds === 0 ? 'Seu prazo chegou ao fim. Conferindo acesso…' : seconds <= 86400 ? 'Você está no último dia do teste.' : 'Aproveite seus dias de teste.';
    if ($('trialMessage').textContent !== message) $('trialMessage').textContent = message;
    $('trialHint').textContent = seconds === 0 ? 'Seus registros continuam disponíveis para consulta e exportação.' : 'O período começa após a confirmação do e-mail.';
    if (profileClock) profileClock.textContent = `${units.days} ${units.days === 1 ? 'dia' : 'dias'} · ${String(units.hours).padStart(2,'0')}:${String(units.minutes).padStart(2,'0')}:${String(units.seconds).padStart(2,'0')}`;
    // Somente o servidor concede acesso. O relógio nunca renova o teste nem libera PRO.
    if (seconds === 0) {
      if (!trialLastExpired) { trialLastExpired = true; render(); }
      const key = state.uid + ':' + end;
      if (!trialRecheckPending && trialRecheckKey !== key) {
        trialRecheckPending = true; trialRecheckKey = key;
        window.CelestrickAuth.refreshAccess().finally(() => { trialRecheckPending = false; });
      }
    } else trialLastExpired = false;
  }
  async function saveRecord() {
    if (!requireHistoryWrite() || !state.result?.ok) return;
    const result = state.result, uid = state.uid;
    const previous = state.history.find(row => row.id === result.mes);
    if (!C.canSave(state.history, result.mes)) { toast('Limite de 50 registros. Apague um mês no Histórico para liberar espaço.'); return; }
    if (previous && !(await confirmAction({ title: 'Atualizar este mês?', text: `Já existe um registro de ${C.monthName(result.mes)}. Os valores serão substituídos e o repasse voltará a ficar pendente. A alteração será sincronizada com sua conta.`, confirm: 'Atualizar registro', iconName: 'refresh' }))) return;
    if (uid !== state.uid) return;
    const record = C.recordFromResult(result);
    if (await mutateHistory(engine => engine.upsert(record))) {
      state.dirty = false;
      render();
      toast('Conta salva neste aparelho. Acompanhe o envio no indicador da nuvem.');
    }
  }
  async function togglePaid(id) {
    if (!requireHistoryWrite()) return;
    const record = state.history.find(row => row.id === id), uid = state.uid;
    if (!record) return;
    const nextValue = !record.pago;
    const ok = await confirmAction({ title: nextValue ? 'Confirmar repasse como pago?' : 'Marcar como não pago?', text: nextValue ? `Você confirma o recebimento de ${fmt(record.irmaoValor)} de ${record.nomeBro || 'quem divide a conta'}, referente a ${C.monthName(record.id)}? A marcação será sincronizada com seus aparelhos.` : `O repasse de ${C.monthName(record.id)} voltará a aparecer como pendente nos seus aparelhos.`, confirm: nextValue ? 'Sim, marcar pago' : 'Sim, marcar não pago', iconName: nextValue ? 'check' : 'refresh' });
    if (!ok || uid !== state.uid) return;
    if (await mutateHistory(engine => engine.setPaid(id, nextValue))) { render(); toast(nextValue ? 'Repasse marcado como pago. Alteração salva para sincronizar.' : 'Repasse marcado como não pago. Alteração salva para sincronizar.'); }
  }
  async function deleteRecord(id) {
    if (!requireHistoryWrite() || !state.history.some(row => row.id === id)) return;
    const uid = state.uid;
    if (!(await confirmAction({ title: 'Excluir este registro?', text: `A conta de ${C.monthName(id)} será excluída desta conta e dos demais aparelhos quando sincronizarem. O aplicativo não oferece desfazer.`, confirm: 'Excluir registro', danger: true, iconName: 'trash' })) || uid !== state.uid) return;
    if (await mutateHistory(engine => engine.remove(id))) { render(); toast('Registro excluído neste aparelho. A exclusão aguarda sincronização.'); }
  }
  async function deleteAll() {
    if (!requireHistoryWrite() || !state.history.length) return;
    const uid = state.uid;
    if (!(await confirmAction({ title: 'Apagar todo o histórico?', text: `Tem certeza de que deseja apagar os ${state.history.length} registros carregados nesta conta? As exclusões serão enviadas à nuvem e aos outros aparelhos.`, confirm: 'Sim, continuar', danger: true, iconName: 'trash' })) || uid !== state.uid) return;
    if (!(await confirmAction({ title: 'Você não poderá recuperar novamente', text: 'O aplicativo não oferece desfazer essa exclusão. Baixe uma cópia antes, se quiser guardar os registros. Meses novos ainda não recebidos de outro aparelho poderão aparecer na próxima sincronização.', confirm: 'Apagar todo o histórico', danger: true, iconName: 'trash' })) || uid !== state.uid) return;
    if (await mutateHistory(engine => engine.clear())) { state.result = null; state.filter = 'all'; state.query = ''; render(); toast('Exclusões salvas para sincronizar. Seus nomes e aparelhos foram mantidos.'); }
  }
  function openRecord(id) {
    const row=state.history.find(item=>item.id===id);if(!row)return;
    state.draft=C.draftFromRecord(row);
    // Usa os nomes daquele registro, sem renomear contas antigas.
    state.result=C.calculate(state.draft,namesOf(row)); go('calc');
  }
  async function shareRecord(id) {
    if(state.demo)return;const record=id?state.history.find(row=>row.id===id):state.result?.ok?C.recordFromResult(state.result):null;
    const sharingUid=state.uid;
    if(!record){toast('Faça um cálculo válido antes de compartilhar.');return;}
    toast('Preparando seu resumo em imagem…');
    const file=await window.CelestrickExports.receiptFile(record);
    if(state.uid!==sharingUid||!state.uid)return;
    const result=await window.CelestrickExports.shareFile(file);
    if(result==='downloaded')toast('Resumo baixado em PNG. Você pode anexar a imagem no WhatsApp.');
    else if(result==='shared')toast('Resumo compartilhado.');
  }
  function backupFile() {
    const recovery = historySync?.exportRecovery() || null;
    if (state.dataError) {
      const raw = { version: '3.4-recovery', createdAt: new Date().toISOString(), raw: {}, cloudRecovery: recovery };
      for (const key of ['celestrick.hist', 'celestrick.cfg', 'celestrick.appliances', 'celestrick.cloud.v1']) raw.raw[key] = localStorage.getItem(state.prefix + key);
      return new File([JSON.stringify(raw, null, 2)], 'Celestrick-recuperacao-' + C.today() + '.json', { type: 'application/json' });
    }
    return new File([JSON.stringify({ app: 'Celestrick', version: 2, sourceVersion: '3.5.0', createdAt: new Date().toISOString(), cfg: state.cfg, history: state.history, appliances: state.appliances, cloudRecovery: recovery }, null, 2)], 'Celestrick-backup-' + C.today() + '.json', { type: 'application/json' });
  }
  async function replaceImportedHistory(history, settings) {
    const prefix = state.prefix;
    const previous = settings.map(([key]) => [prefix + key, localStorage.getItem(prefix + key)]);
    return mutateHistory(async engine => {
      // Preferences are local. If the atomic history commit fails, restore them.
      replaceData(settings);
      try { await engine.replace(history); }
      catch (error) {
        try { previous.forEach(([key, raw]) => raw === null ? localStorage.removeItem(key) : localStorage.setItem(key, raw)); }
        catch { if (state.prefix === prefix) state.dataError = 'A importação precisa de revisão. Baixe uma cópia de recuperação antes de continuar.'; }
        throw error;
      }
    });
  }
  async function importBackup(file) {
    if (!requireHistoryWrite() || !file) return;
    const uid = state.uid;
    if (file.size > 8e6) throw Error('Escolha um backup JSON de até 8 MB.');
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw Error('Este arquivo não é um backup JSON válido.'); }
    if (uid !== state.uid || !requireHistoryWrite()) return;
    if (data.app !== 'Celestrick' || data.version !== 2 || !data.cfg || !Array.isArray(data.history) || !Array.isArray(data.appliances)) throw Error('Escolha uma cópia de segurança exportada pelo Celestrick 3.2, 3.3, 3.4 ou 3.5.');
    const cfg = { nomeMe: C.cleanName(data.cfg.nomeMe), nomeBro: C.cleanName(data.cfg.nomeBro), bandMode: data.cfg.bandMode === 'prop' ? 'prop' : 'meio', goal: Math.max(0, C.parse(data.cfg.goal, true)) || '' };
    const history = C.normalizeHistory(data.history, cfg);
    if (history.length > 50) throw Error('O arquivo contém mais de 50 registros. A importação não pode exceder esse limite.');
    if (data.appliances.length > 100 || data.appliances.some(item => !item || !Number.isFinite(item.kwh) || item.kwh < 0 || !Number.isFinite(item.cost) || item.cost < 0)) throw Error('A lista de aparelhos desse backup não é válida.');
    const appliances = data.appliances.map((item, i) => ({ ...item, id: String(item.id || 'import-' + i), name: C.cleanName(item.name) || 'Aparelho' }));
    if (!(await confirmAction({ title: 'Restaurar esta cópia?', text: `Serão restaurados ${history.length} meses e ${appliances.length} aparelhos. Os meses carregados atualmente serão substituídos, e as alterações seguirão para a nuvem. Baixe sua cópia atual antes. Informações internas de sessão e de sincronização do arquivo não serão aplicadas.`, confirm: 'Restaurar cópia', iconName: 'upload' })) || uid !== state.uid) return;
    if (await replaceImportedHistory(history, [['celestrick.cfg', cfg], ['celestrick.appliances', appliances]])) {
      state.cfg = cfg; state.appliances = appliances; state.draft = freshDraft(); state.result = null; render();
      toast('Cópia restaurada neste aparelho. Confira o envio à nuvem.');
    }
  }
  async function importLegacy() {
    if (!requireHistoryWrite()) return;
    const uid = state.uid;
    const cfg = C.readJson(localStorage, 'celestrick.cfg', {});
    const old = C.normalizeHistory(C.readJson(localStorage, 'celestrick.hist', []), cfg);
    const unique = old.filter(row => !state.history.some(saved => saved.id === row.id));
    if (state.history.length + unique.length > 50) throw Error('A importação ultrapassaria 50 registros. Exporte e organize o histórico antes de importar.');
    if (!(await confirmAction({ title: 'Importar histórico antigo?', text: `Serão adicionados ${unique.length} meses que ainda não estão nesta conta. Os dados originais serão mantidos e os meses importados serão enviados à nuvem.`, confirm: 'Importar registros', iconName: 'history' })) || uid !== state.uid) return;
    const next = [...state.history, ...unique].sort((a, b) => b.id.localeCompare(a.id));
    const cfgNext = !C.hasNames(state.cfg) && C.hasNames(cfg) ? { ...state.cfg, nomeMe: C.cleanName(cfg.nomeMe), nomeBro: C.cleanName(cfg.nomeBro) } : state.cfg;
    if (await replaceImportedHistory(next, [['celestrick.cfg', cfgNext]])) { state.cfg = cfgNext; render(); toast('Histórico antigo importado. Os registros originais foram mantidos.'); }
  }
  function validCheckout(url) {
    try { const u=new URL(url);return u.protocol==='https:'&&['www.mercadopago.com.br','mercadopago.com.br','sandbox.mercadopago.com.br'].includes(u.hostname)&&!u.username&&!u.password; }catch{return false;}
  }
  async function checkout() {
    if(state.demo||state.paymentBusy||!isTestAccount())return;if(state.snap?.offline){toast('Conecte à internet para abrir o pagamento de teste.');return;}if(state.snap?.access==='pro'&&active()){toast('Seu PRO já está ativo. Não é necessário pagar.');return;}
    const client=window.CelestrickAuth.getClient();if(!client||!state.snap?.user)return;
    const checkoutUid=state.uid, generation=checkoutEpoch;
    if(!(await confirmAction({title:'Abrir pagamento de teste?',text:'Esta etapa é para testar a integração do Celestrick. Use somente os dados de teste do Mercado Pago. O pagamento aprovado poderá liberar o PRO somente na conta de teste autorizada.',confirm:'Continuar teste',iconName:'wallet'})))return;
    if(state.uid!==checkoutUid||generation!==checkoutEpoch||(state.snap?.access==='pro'&&active()))return;
    state.pendingCheckout=null; try{localStorage.removeItem(state.prefix+'celestrick.checkout');}catch{}
    state.paymentBusy=true;render();
    try {
      const {data,error}=await client.functions.invoke('criar-pagamento',{body:{}});
      if(state.uid!==checkoutUid||generation!==checkoutEpoch)return;
      if(error){let message='Não foi possível abrir o pagamento de teste. Tente novamente.';try{const details=await error.context?.json();if(details?.erro)message=details.erro;}catch{}if(/Credencial de teste/i.test(message))message='A função de pagamento precisa de um ajuste nas credenciais de teste. Nenhuma cobrança foi aberta. O uso do aplicativo continua disponível conforme seu plano.';throw Error(message);}
      if(!data?.sucesso||data.ambiente!=='teste'||!data.referencia||!validCheckout(data.checkout_url))throw Error('A resposta do pagamento não pôde ser validada. Nenhuma página de cobrança foi aberta.');
      
      location.assign(data.checkout_url);
    }catch(error){if(state.uid===checkoutUid&&generation===checkoutEpoch){const el=$('checkoutFeedback');if(el){el.textContent=error.message;el.className='error-text';}toast(error.message);}}
    finally{if(state.uid===checkoutUid&&generation===checkoutEpoch){state.paymentBusy=false;document.querySelectorAll('[data-action="checkout"]').forEach(el=>el.disabled=false);}}
  }
  async function loadPayments() {
    if(state.demo||state.checkingPayments||!state.snap?.user)return;if(state.snap?.offline){toast('Conecte à internet para verificar os pagamentos.');return;}
    const epoch=++paymentEpoch,uid=state.snap.user.id;state.checkingPayments=true;state.paymentsError='';
    document.querySelectorAll('[data-action="refresh-payments"]').forEach(el=>el.disabled=true);
    try {
      const {data,error}=await window.CelestrickAuth.getClient().from('pagamentos').select('referencia,mercado_pago_id,valor,moeda,status,ambiente,criado_em,aprovado_em,pro_liberado').eq('usuario_id',uid).order('criado_em',{ascending:false}).limit(10);
      if(epoch!==paymentEpoch||uid!==state.snap?.user?.id)return;
      if(error){await window.CelestrickAuth.refreshAccess();throw Error('Não foi possível consultar os pagamentos. Verifique sua conexão e tente novamente.');}
      state.payments=data||[];
      await window.CelestrickAuth.refreshAccess();
    }catch(error){if(epoch===paymentEpoch&&uid===state.uid)state.paymentsError=error.message;}
    finally{if(epoch===paymentEpoch&&uid===state.uid){state.checkingPayments=false;if(locked()||state.view==='profile')render();}}
  }
  function applyTheme(theme, persist=true) {
    theme=theme==='light'?'light':'dark';document.documentElement.dataset.theme=theme;
    const button=$('themeToggle');button.innerHTML=icon(theme==='dark'?'sun':'moon')+`<span>${theme==='dark'?'Acender luz':'Apagar luz'}</span>`;button.setAttribute('aria-label',theme==='dark'?'Acender luz: usar tema claro':'Apagar luz: usar tema escuro');button.setAttribute('aria-pressed',String(theme==='dark'));
    document.querySelector('meta[name="theme-color"]').content=theme==='dark'?'#0b111b':'#f4f6fa';
    if(persist)try{localStorage.setItem('celestrick.appearance',theme);if(state.uid)save('celestrick.theme',theme);}catch{}
  }
  function updateConnectivity() {
    const offline=navigator.onLine===false || state.snap?.offline === true;
    $('offlineBanner').hidden=!offline||Boolean(state.uid&&!state.demo);
    $('offlineBanner').textContent=active()?'Você está usando o acesso offline deste aparelho. As alterações ficam salvas para enviar quando a conexão voltar.':'Sem conexão. Consulte os registros deste aparelho e conecte para confirmar seu acesso.';
    const label=offline?'Sem conexão':state.uid&&!state.demo?(state.sync?.phase==='synced'?'Nuvem conectada':state.sync?.phase==='syncing'?'Sincronizando…':'Histórico local + nuvem'):'Pronto para começar';
    stableHTML($('connectionStatus'),`<i class="status-dot ${offline?'amber':'green'}"></i><span>${label}</span>`);
  }
  async function install() {
    if(installPrompt){const prompt=installPrompt;installPrompt=null;await prompt.prompt();await prompt.userChoice;$('installApp').hidden=true;return;}
    const ios=/iphone|ipad|ipod/i.test(navigator.userAgent);
    await confirmAction({title:'Instalar o Celestrick',text:ios?'No Safari, toque em Compartilhar e depois em Adicionar à Tela de Início. O aplicativo aparecerá junto aos seus outros apps.':'Abra o menu do navegador e escolha Instalar aplicativo ou Adicionar à tela inicial, se essa opção estiver disponível.',confirm:'Entendi',iconName:'download'});
  }
  async function checkUpdate() {
    if(!registration){toast('Abra o aplicativo pelo endereço publicado para verificar atualizações.');return;}
    try{await registration.update();if(registration.waiting){updateWaiting=registration.waiting;$('updateNotice').hidden=false;}else toast('Verificação concluída. Nenhuma atualização pronta para instalar.');}catch{toast('Não foi possível verificar agora. Tente com a internet conectada.');}
  }
  function openUpdateDialog() {
    if (!updateWaiting) return;
    const dialog = $('updateDialog');
    const count = Number(state.sync?.pending) || 0;
    $('updatePending').textContent = count ? `${count} alteração(ões) aguardando envio estão guardadas neste aparelho. Elas continuarão pendentes após a atualização. Não é necessário limpar os dados do navegador.` : 'O aplicativo será reaberto. Seu rascunho de cálculo será salvo antes de atualizar.';
    $('updateFeedback').textContent = '';
    if (!dialog.open) { lastUpdateFocus = document.activeElement; dialog.showModal(); $('laterUpdate').focus(); }
  }
  function closeUpdateDialog() {
    $('updateDialog')?.close();
    if (lastUpdateFocus?.isConnected) lastUpdateFocus.focus();
  }
  function persistDraftBeforeLeaving() {
    if (!state.uid || state.demo || !state.dirty) return;
    clearTimeout(draftTimer);
    save('celestrick.draft', state.draft);
  }
  function applyReadyUpdate() {
    if (!updateWaiting) { closeUpdateDialog(); return; }
    if (state.historyBusy) { $('updateFeedback').textContent = 'Aguarde o salvamento terminar antes de atualizar.'; return; }
    try { persistDraftBeforeLeaving(); }
    catch (error) { $('updateFeedback').textContent = error.message + ' A atualização foi pausada para você conservar seu rascunho.'; return; }
    applyingUpdate = true;
    $('confirmUpdate').disabled = true;
    $('confirmUpdate').textContent = 'Atualizando…';
    updateWaiting.postMessage({ type: 'SKIP_WAITING' });
    // If activation does not occur, do not silently discard the current page.
    setTimeout(() => {
      if (!applyingUpdate) return;
      $('confirmUpdate').disabled = false;
      $('confirmUpdate').innerHTML = 'Atualizar agora' + icon('refresh');
      $('updateFeedback').textContent = 'A atualização ainda não terminou. Tente novamente ou continue usando esta versão.';
    }, 15000);
  }

  function updatePendingBanner() {
    const node=$('pendingBanner');
    const rows=state.history.filter(row=>!row.pago);
    node.hidden=state.demo||!active()||!rows.length;
    if(!node.hidden)stableHTML(node,`<div class="pending-symbol">${icon('clock')}</div><div><strong>PAGAMENTO PENDENTE</strong><p>${rows.length===1?'1 repasse aguardando pagamento':rows.length+' repasses aguardando pagamento'}</p></div>${btn('Ver pendências','pending-history','arrow-right','secondary small')}`);
  }
  function reminderPanel(){
    if(state.demo)return '';
    const pref=R.read(state.uid);
    const perm=R.supported()?Notification.permission:'unsupported';
    const status=pref.push&&perm==='granted'?'Notificações em segundo plano ativadas':pref.enabled&&perm==='granted'?'Ativo com o aplicativo aberto':pref.enabled?'Aviso no aplicativo · permissão não concedida':'Desativado';
    return `<section class="card reminder-card"><div class="card-head"><div><h2 class="card-title">Lembretes de pagamento</h2><p class="muted text-small">Escolha o dia do mês e a hora. Depois dessa data, os repasses pendentes geram um lembrete por dia até serem marcados como pagos.</p></div>${icon('clock')}</div><span class="badge ${pref.enabled?'success':'neutral'}">${esc(status)}</span><form id="reminderForm" class="view-stack"><div class="form-grid"><label class="field">Dia do mês<input name="day" type="number" min="1" max="31" value="${pref.day}" required></label><label class="field">Hora (Brasília)<input name="time" type="time" value="${esc(pref.time)}" required></label></div><div class="row"><button class="button primary" ${reminderBusy?'disabled':''}>${icon('check')}${reminderBusy?'Salvando…':pref.enabled?'Salvar lembrete':'Permitir notificações'}</button>${pref.enabled?btn('Desativar','reminder-off','close','secondary',reminderBusy?'disabled':''):''}</div><p class="hint">Se o mês tiver menos dias, usamos o último dia. Não é uma cobrança automática. Em iPhone/iPad, adicione o app à tela inicial para receber notificações push.</p><p class="hint" role="status">${esc(reminderMessage||(!window.CELESTRICK_CONFIG.pushPublicKey?'O aviso no topo funciona sem instalar. Notificações com o app fechado precisam da configuração de envio em segundo plano.':''))}</p></form></section>`;
  }
  async function saveReminder(data){
    if(!active()||reminderBusy)return;
    reminderBusy=true;const uid=state.uid;
    try{
      const saved=await R.enable(uid,Number(data.day),data.time,window.CelestrickAuth.getClient());
      if(uid!==state.uid||!active()){await R.disconnect(uid,window.CelestrickAuth.getClient());return;}
      reminderMessage=saved.message;toast(saved.message);checkReminder(true);
    }finally{reminderBusy=false;if(uid===state.uid&&state.view==='profile'&&active())render();}
  }
  async function disableReminder(){
    const uid=state.uid;if(!active()||reminderBusy)return;reminderBusy=true;
    try{const pref=R.read(uid);R.write(uid,{...pref,enabled:false,push:false});await R.disconnect(uid,window.CelestrickAuth.getClient());reminderMessage='Lembretes desativados. O aviso de pendência permanece no painel.';toast('Lembretes desativados.');}
    finally{reminderBusy=false;if(uid===state.uid&&active())render();}
  }
  function checkReminder(force=false){
    if(!R||!active()||!state.loaded||state.demo||document.hidden||(!force&&Date.now()-reminderLast<15000))return;
    reminderLast=Date.now();R.check(state.uid,state.history,registration,()=>{state.filter='pending';go('history');}).catch(()=>{});
  }
  async function importPdf(file){
    const uid=state.uid,epoch=++importEpoch,dialog=$('pdfDialog');
    $('pdfStatus').textContent='Lendo sua fatura…';$('pdfReview').hidden=true;pdfReviewUid=null;
    if(!dialog.open)dialog.showModal();
    try{
      const result=await window.CelestrickBill.read(file,progress=>{if(epoch===importEpoch&&dialog.open)$('pdfStatus').textContent=progress;});
      if(uid!==state.uid||epoch!==importEpoch||!active()||!dialog.open)return;
      const fields=[['mes','Mês de referência','month'],['vencimento','Vencimento','date'],['vTot','Valor total da fatura (R$)','text'],['kwhTot','Consumo total (kWh)','text'],['cosip','Iluminação pública (R$)','text'],['band','Bandeira tarifária (R$)','text']];
      $('pdfStatus').textContent=(Object.keys(result.fields).length?'Confira os valores encontrados. ':'Nenhum valor identificado com segurança. Preencha os campos disponíveis. ')+result.notes.join(' ');
      $('pdfFields').innerHTML=fields.map(([key,label,type])=>`<label class="field">${label}<input name="${key}" type="${type}" ${type==='text'?'inputmode="decimal"':''} placeholder="Não identificado" value="${esc(result.fields[key]===undefined?'':type==='text'?String(result.fields[key]):result.fields[key])}"></label>`).join('');
      pdfReviewUid=uid;$('pdfReview').hidden=false;
    }catch(error){if(epoch===importEpoch&&dialog.open)$('pdfStatus').textContent='Não foi possível ler a fatura. '+(error.message||'Tente outro PDF ou preencha manualmente.');}
  }
  $('pdfClose').addEventListener('click',()=>{++importEpoch;$('pdfDialog').close();});
  $('pdfDialog').addEventListener('cancel',()=>{++importEpoch;});
  $('pdfReview').addEventListener('submit',event=>{
    event.preventDefault();if(!active()||state.uid!==pdfReviewUid)return;
    try{
      const next={...state.draft};let count=0;
      for(const [key,value] of new FormData(event.currentTarget)){
        if(!value.trim())continue;
        if(['mes','vencimento'].includes(key)){if(key==='mes'&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(value))throw Error('Mês inválido.');next[key]=value;count++;continue;}
        const parsed=C.parse(value);if(!Number.isFinite(parsed)||parsed<0||(['kwhTot','vTot'].includes(key)&&parsed<=0))throw Error('Confira os valores numéricos antes de continuar.');
        next[key]=C.localNumber(parsed);count++;
      }
      if(!count){toast('Preencha pelo menos um campo.');return;}
      save('celestrick.draft',next);state.draft=next;state.dirty=true;state.result=null;pdfReviewUid=null; $('pdfDialog').close();go('calc');toast('Fatura preenchida. Confira as leituras do seu medidor e calcule.');
    }catch(error){$('pdfStatus').textContent=error.message;}
  });

  async function action(name,node) {
    const id=node?.dataset.id;
    if(!state.demo&&!active()&&!['checkout','logout','refresh-access','refresh-payments','theme','install','update-check'].includes(name))return;
    switch(name){
      case 'profile':go('profile');break;
      case 'review-sync':go('profile');$('cloudPanel')?.scrollIntoView({behavior:'smooth',block:'start'});break;
      case 'sync-now':if(historySync&&canSyncHistory()&&state.sync.phase!=='syncing'){lastHistoryPull=Date.now();queueHistorySync(0);}break;
      case 'resolve-cloud':await resolveHistoryConflict(id,'cloud');break;
      case 'resolve-local':await resolveHistoryConflict(id,'local');break;
      case 'view-pro':go('profile');$('proPlan')?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});break;
      case 'logout':await logout();break;
      case 'save-avatar':await saveAvatar();break;
      case 'save-record':await saveRecord();break;
      case 'toggle-paid':await togglePaid(id);break;
      case 'delete-record':await deleteRecord(id);break;
      case 'delete-all':await deleteAll();break;
      case 'open-record':openRecord(id);break;
      case 'share-result':await shareRecord();break;
      case 'share-record':await shareRecord(id);break;
      case 'import-pdf':if(requireWrite())$('pdfInput').click();break;
      case 'share-pdf':$('sharePdfInput').click();break;
      case 'pending-history':state.filter='pending';state.query='';go('history');break;
      case 'reminder-off':await disableReminder();break;
      case 'export-csv':if(!state.demo)window.CelestrickExports.download(window.CelestrickExports.csvFile(state.history));break;
      case 'export-backup':if(!state.demo)window.CelestrickExports.download(backupFile());break;
      case 'import-backup':$('backupInput').click();break;
      case 'import-legacy':await importLegacy();break;
      case 'remove-appliance':if(requireWrite()&&await confirmAction({title:'Remover aparelho?',text:'Este aparelho sairá da lista de estimativas. O histórico das contas não será alterado.',confirm:'Remover',danger:true,iconName:'trash'})&&requireWrite()){const next=state.appliances.filter(row=>row.id!==id);save('celestrick.appliances',next);state.appliances=next;render();}break;
      case 'theme':applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');break;
      case 'install':await install();break;
      case 'update-check':await checkUpdate();break;
      case 'refresh-access':await window.CelestrickAuth.refreshAccess();break;
      case 'checkout':await checkout();break;
      case 'refresh-payments':await loadPayments();break;
    }
  }
  document.addEventListener('click',event=>{
    const node=event.target.closest('button,a');if(!node||node.disabled)return;
    if(node.dataset.avatar){
      if(state.demo||avatarSaving||state.snap?.phase!=='authenticated'||state.snap?.offline)return;
      avatarDraft=A.normalize(node.dataset.avatar);avatarError='';
      document.querySelectorAll('[data-avatar]').forEach(button=>{const selected=button.dataset.avatar===avatarDraft;button.setAttribute('aria-pressed',String(selected));const check=button.querySelector('.avatar-check');if(check)check.innerHTML=selected?icon('check-circle'):'';});
      $('saveAvatar').disabled=avatarDraft===currentAvatar();$('avatarFeedback').className='hint';$('avatarFeedback').textContent='Prévia selecionada. Toque em Salvar avatar para confirmar.';return;
    }
    if(node.dataset.view){go(node.dataset.view);return;}
    if(node.dataset.go){go(node.dataset.go);return;}
    if(node.hasAttribute('data-tips')){state.analyticsTab='tips';go('analytics');return;}
    if(node.dataset.analysis){state.analyticsTab=node.dataset.analysis;render();return;}
    if(node.dataset.filter){state.filter=node.dataset.filter;render();return;}
    if(node.dataset.chart){state.selectedMonth=node.dataset.chart;const metric=state.view==='analytics'?state.chartMetric:'kwh',row=state.history.find(r=>r.id===state.selectedMonth);$('chartDetail').innerHTML=`<span>${C.monthName(state.selectedMonth)}</span><strong>${row?(metric==='kwh'?num(row.meuKwh)+' kWh':fmt(row.meuValor)):'0 · Sem registro'}</strong>`;document.querySelectorAll('[data-chart]').forEach(el=>{el.classList.toggle('is-selected',el===node);el.setAttribute('aria-pressed',String(el===node));});return;}
    if(node.dataset.action)action(node.dataset.action,node).catch(error=>toast(error.message||'Não foi possível concluir. Tente novamente.'));
    if(node.dataset.auth && !state.snap?.user){$('accessGate').hidden=true;closeDemoOffer(false);state.demo=false;$('workspace').hidden=true;syncAccountControls();}
  });
  document.addEventListener('submit',async event=>{
    const form=event.target;if(!form.closest('#viewRoot'))return;event.preventDefault();if(!state.demo&&!active())return;
    const data=Object.fromEntries(new FormData(form));
    try {
      if(form.id==='reminderForm'){await saveReminder(data);return;}
      if(form.matches('[data-name-form]')){
        if(!requireWrite())return;const next={...state.cfg,nomeMe:C.cleanName(data.nomeMe),nomeBro:C.cleanName(data.nomeBro)};
        if(!C.hasNames(next)){toast('Preencha os nomes das duas pessoas.');return;}
        // Persiste os nomes antigos nos registros antes de mudar os nomes atuais.
        save('celestrick.cfg',next);state.cfg=next;state.result=null;render();toast('Pessoas adicionadas. Seu cálculo está liberado.');
      } else if(form.id==='calculatorForm'){
        if(!state.demo&&!requireWrite())return;state.draft=data;if(!state.demo)save('celestrick.draft',data);const result=C.calculate(data,state.cfg);
        if(!result.ok){$('calcFeedback').textContent=result.errors.join(' ');state.result=null;$('calculationResult').innerHTML=resultHTML();return;}
        $('calcFeedback').textContent='';state.result=result;state.dirty=false;$('calculationResult').innerHTML=resultHTML();
        if(matchMedia('(max-width: 760px)').matches)$('calculationResult').scrollIntoView({behavior:'smooth',block:'start'});
        if(state.demo)queueDemoOffer();
      } else if(form.id==='applianceForm'){
        if(!requireWrite())return;if(state.appliances.length>=100)throw Error('Você já adicionou 100 aparelhos. Remova algum para incluir outro.');
        const item=C.estimateAppliance(data),next=[...state.appliances,item];save('celestrick.appliances',next);state.appliances=next;render();toast('Aparelho adicionado à comparação.');
      } else if(form.id==='forecastForm'){
        if(!requireWrite())return;const result=C.forecast(data);$('forecastFeedback').textContent='';$('forecastResult').innerHTML=`<span class="eyebrow">Se o ritmo continuar</span><h2>Sua projeção para o ciclo</h2><div class="forecast-orb">${icon('trend')}</div><strong class="forecast-value">${fmt(result.cost)}</strong><p class="stat-value">${num(result.kwh)} <small>kWh estimados</small></p><p class="hint">Projeção para ${esc(data.days)} dias. Inclui apenas as taxas informadas. Seu consumo pode variar ao longo do mês.</p>`;
      } else if(form.id==='goalForm'){
        if(!requireWrite())return;const goal=C.parse(data.goal);if(!Number.isFinite(goal)||goal<=0)throw Error('Digite uma meta maior que zero.');const cfg={...state.cfg,goal};save('celestrick.cfg',cfg);state.cfg=cfg;render();toast('Meta mensal salva.');
      } else if(form.id==='profileForm'){
        const button=form.querySelector('button');button.disabled=true;try{await window.CelestrickAuth.updateName(C.cleanName(data.name));toast('Seu nome foi atualizado.');}finally{if(button.isConnected)button.disabled=false;}
      }
    }catch(error){const target=form.id==='applianceForm'?$('applianceFeedback'):form.id==='forecastForm'?$('forecastFeedback'):form.id==='calculatorForm'?$('calcFeedback'):null;if(target)target.textContent=error.message;else toast(error.message);}
  });
  document.addEventListener('input',event=>{
    const el=event.target;
    if(el.id==='historySearch'){const position=el.selectionStart;state.query=el.value;render();const search=$('historySearch');search.focus();search.setSelectionRange(position,position);return;}
    if(el.closest('#calculatorForm')){state.draft=Object.fromEntries(new FormData($('calculatorForm')));state.result=null;state.dirty=!state.demo;$('calculationResult').innerHTML=resultHTML();const consumed=C.parse(state.draft.atu)-C.parse(state.draft.ant);$('meterPreview').innerHTML=(Number.isFinite(consumed)?num(Math.max(0,consumed)):'0')+' <small>kWh</small>';clearTimeout(draftTimer);if(!state.demo){const prefix=state.prefix,draft={...state.draft};draftTimer=setTimeout(()=>{if(prefix===state.prefix&&writable())try{save('celestrick.draft',draft);}catch(error){toast(error.message);}},450);}}
  });
  document.addEventListener('change',async event=>{
    const el=event.target;
    try {
      if(el.id==='chartMetric'){state.chartMetric=el.value;render();}
      if(el.id==='chartMonths'){state.chartMonths=Number(el.value)===12?12:6;render();}
      if(el.id==='applianceMode'){$('powerFields').hidden=el.value==='label';$('labelKwhField').hidden=el.value!=='label';}
      if(el.id==='appliancePreset'&&el.value!==''){const item=window.CELESTRICK_TIPS.examples[Number(el.value)],form=$('applianceForm');form.elements.name.value=item.name;form.elements.watts.value=C.localNumber(item.watts);form.elements.hours.value=C.localNumber(item.hoursPerDay);form.elements.days.value=item.days;form.elements.mode.value='power';$('powerFields').hidden=false;$('labelKwhField').hidden=true;toast('Valores de exemplo. Ajuste a potência e o uso ao seu aparelho.');}
      if(el.id==='backupInput'){const file=el.files[0];el.value='';await importBackup(file);}
      if(el.id==='pdfInput'){const file=el.files[0];el.value='';if(file&&requireWrite())await importPdf(file);}
      if(el.id==='sharePdfInput'){const file=el.files[0];el.value='';if(!file)return;if(file.size>20*1024*1024)throw Error('Escolha um PDF de até 20 MB.');const signature=await file.slice(0,5).text();if(signature!=='%PDF-')throw Error('Selecione um arquivo PDF válido.');const result=await window.CelestrickExports.shareFile(new File([file],file.name,{type:'application/pdf'}));if(result==='downloaded')toast('PDF baixado. Anexe o arquivo no aplicativo que preferir.');}
    }catch(error){toast(error.message);}
  });
  $('dialogCancel').addEventListener('click',()=>closeConfirm(false));$('dialogConfirm').addEventListener('click',()=>closeConfirm(true));
  $('confirmDialog').addEventListener('cancel',event=>{event.preventDefault();closeConfirm(false);});
  $('demoButton').addEventListener('click',makeDemo);
  $('backToLanding').addEventListener('click',()=>{closeDemoOffer(false);state.demo=false;state.loaded=false;$('workspace').hidden=true;$('landing').hidden=false;syncAccountControls();window.scrollTo(0,0);});
  $('themeToggle').addEventListener('click',()=>applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark'));
  $('installApp').addEventListener('click',()=>install().catch(()=>toast('Use o menu do navegador para instalar.')));
  ['logoutBtn','sidebarLogout'].forEach(id=>$(id)?.addEventListener('click',()=>logout().catch(error=>toast(error.message||'Não foi possível sair agora. Tente novamente.'))));
  ['demoOfferClose','demoOfferLater'].forEach(id=>$(id)?.addEventListener('click',()=>closeDemoOffer()));
  $('demoOfferDialog')?.addEventListener('cancel',event=>{event.preventDefault();closeDemoOffer();});
  $('demoOfferDialog')?.addEventListener('click',event=>{if(event.target===event.currentTarget)closeDemoOffer();});
  addEventListener('online',()=>updateSyncUI());addEventListener('offline',()=>{clearTimeout(syncTimer);updateSyncUI();});
  addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;$('installApp').hidden=false;});
  addEventListener('appinstalled',()=>{$('installApp').hidden=true;toast('Celestrick adicionado à sua tela inicial.');});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.uid&&!state.demo)window.CelestrickAuth.refreshAccess();});
  setInterval(()=>{if(!document.hidden&&state.uid&&!state.demo)window.CelestrickAuth.refreshAccess();},60000);
  setInterval(()=>{updateCountdown();},1000);
  setInterval(()=>{if(!document.hidden)checkReminder();},30000);
  addEventListener('storage',event=>{
    if(!state.uid||!event.key?.startsWith(state.prefix)||state.demo)return;
    if(event.key===state.prefix+'celestrick.cfg'||event.key===state.prefix+'celestrick.appliances'){
      if(document.activeElement?.closest('#viewRoot form'))return;
      try{const cfg=C.readJson(localStorage,state.prefix+'celestrick.cfg',state.cfg);state.cfg={...state.cfg,...cfg};const apps=C.readJson(localStorage,state.prefix+'celestrick.appliances',state.appliances);if(Array.isArray(apps))state.appliances=apps;if(!state.dirty)render();}catch(error){toast(error.message);}
    }
  });
  $('applyUpdate').addEventListener('click',openUpdateDialog);
  $('confirmUpdate').addEventListener('click',applyReadyUpdate);
  $('laterUpdate').addEventListener('click',closeUpdateDialog);
  $('updateDialog').addEventListener('cancel',event=>{event.preventDefault();closeUpdateDialog();});
  addEventListener('pagehide',()=>{try{persistDraftBeforeLeaving();}catch{}});
  $('dismissUpdate').addEventListener('click',()=>{$('updateNotice').hidden=true;});
  if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol)){
    let refreshing=false;
    navigator.serviceWorker.addEventListener('message',event=>{if(event.data?.type==='OPEN_PENDING'&&active()){state.filter='pending';state.query='';go('history');}});
    navigator.serviceWorker.addEventListener('controllerchange',()=>{if(refreshing||!applyingUpdate)return;refreshing=true;location.reload();});
    addEventListener('load',async()=>{try{registration=await navigator.serviceWorker.register('sw.js',{updateViaCache:'none'});const ready=()=>{if(registration.waiting){updateWaiting=registration.waiting;$('updateNotice').hidden=false;}};ready();registration.addEventListener('updatefound',()=>{const worker=registration.installing;worker?.addEventListener('statechange',()=>{if(worker.state==='installed'&&navigator.serviceWorker.controller)ready();});});}catch{}});
  }
  try{applyTheme(localStorage.getItem('celestrick.appearance')||'dark',false);}catch{applyTheme('dark',false);}
  updateConnectivity();
  window.CelestrickAuth.init({onState:onAuthState}).catch(()=>onAuthState({phase:'error',user:null,access:'sem_acesso',error:'Não foi possível conectar sua conta agora. Tente novamente.'}));
})();
