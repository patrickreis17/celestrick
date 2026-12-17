/* Celestrick 3.4 — autenticação e acesso local temporário. Contém somente configurações públicas. */
(function (global) {
  'use strict';

  const initialURL = new URL(global.location.href);
  const initialHash = new URLSearchParams(initialURL.hash.slice(1));
  const initialType = initialHash.get('type') || initialURL.searchParams.get('type');
  const initialLinkError = initialHash.get('error_description') || initialURL.searchParams.get('error_description') || initialHash.get('error') || initialURL.searchParams.get('error');
  const recoveryFromURL = !initialLinkError && ['recovery', 'invite'].includes(initialType);
  const PROFILE_FIELDS = 'id,nome,plano,cortesia,pro_ate,teste_inicio,teste_fim';
  const ALLOWED_ACCESS = new Set(['pro', 'teste', 'expirado', 'email_pendente', 'sem_acesso']);
  // Preferência visual editável pelo usuário; nunca participa da autorização do plano.
  const ALLOWED_AVATARS = new Set(['initial', 'volt', 'lumi', 'chuveirao', 'furacao', 'frost']);

  let client = null;
  let configuration = null;
  let listener = null;
  let observer = function () {};
  let initialized = false;
  let destroyed = false;
  let mode = 'login';
  let busy = false;
  let refreshEpoch = 0;
  let formEpoch = 0;
  let recoveryPending = recoveryFromURL;
  let linkErrorPending = Boolean(initialLinkError);
  let captchaWidget = null;
  let captchaPromise = null;
  let captchaLoadTimer = null;
  let captchaPollTimer = null;
  let authEventTimer = null;
  let lastVerifiedAt = 0;
  let refreshInProgress = 0;
  let captchaUIEpoch = 0;
  let observedUserId = null;
  let avatarUpdateEpoch = 0;
  const listeners = [];
  // A cópia local autoriza apenas ferramentas locais. Nunca é usada nas regras
  // do Supabase nem para conceder PRO. Revogações remotas só chegam online.
  const OFFLINE_MAX_MS = 7 * 24 * 60 * 60 * 1000;
  const CLOCK_TOLERANCE_MS = 2 * 60 * 1000;
  let authStorageKey = '';
  let permitStorageKey = '';
  let offlineTimer = null;
  let state = { user: null, profile: null, access: 'sem_acesso', phase: 'loading', error: null, offline: false, canSync: false, offlineUntil: null };

  function storageRead(key) {
    try { return JSON.parse(global.localStorage.getItem(key) || 'null'); }
    catch (_) { return null; }
  }

  function clearOfflinePermit() {
    try { if (permitStorageKey) global.localStorage.removeItem(permitStorageKey); }
    catch (_) { /* Armazenamento indisponível: nenhuma permissão será gravada. */ }
  }

  // Só extraímos a identidade da sessão para compará-la com a última consulta
  // válida. Decodificar este JWT não valida assinatura nem concede acesso.
  function sessionIdentity(session) {
    try {
      const token = session?.access_token;
      if (typeof token !== 'string' || token.length > 32768) return null;
      const encoded = token.split('.')[1];
      if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
      const padded = encoded.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(encoded.length / 4) * 4, '=');
      const claims = JSON.parse(global.atob(padded));
      if (!session.user?.id || claims.sub !== session.user.id || typeof claims.session_id !== 'string' || !/^[a-f0-9-]{36}$/i.test(claims.session_id)) return null;
      return { uid: session.user.id, sessionId: claims.session_id };
    } catch (_) { return null; }
  }

  function storedSession() {
    return authStorageKey ? storageRead(authStorageKey) : null;
  }

  function safeUser(user) {
    return {
      id: user.id,
      email: typeof user.email === 'string' ? user.email : '',
      email_confirmed_at: user.email_confirmed_at,
      user_metadata: {
        nome: String(user.user_metadata?.nome || '').slice(0, 60),
        celestrick_avatar: ALLOWED_AVATARS.has(user.user_metadata?.celestrick_avatar) ? user.user_metadata.celestrick_avatar : 'initial'
      }
    };
  }

  function persistOfflinePermit(session, user, profile, access) {
    const identity = sessionIdentity(session);
    const stored = sessionIdentity(storedSession());
    const now = Date.now();
    let deadline = NaN;
    if (access === 'teste') deadline = Date.parse(profile?.teste_fim);
    if (access === 'pro' && profile?.plano === 'pro') deadline = profile.cortesia === true ? now + OFFLINE_MAX_MS : Date.parse(profile.pro_ate);
    if (!identity || !stored || identity.uid !== user.id || stored.uid !== user.id || identity.sessionId !== stored.sessionId || profile?.id !== user.id || !user.email_confirmed_at || !Number.isFinite(deadline) || deadline <= now) {
      clearOfflinePermit();
      return;
    }
    const permit = { schema: 1, uid: user.id, sessionId: identity.sessionId, verifiedAt: now, lastSeenAt: now, validUntil: Math.min(now + OFFLINE_MAX_MS, deadline), access, user: safeUser(user), profile: { ...profile } };
    try { global.localStorage.setItem(permitStorageKey, JSON.stringify(permit)); }
    catch (_) { clearOfflinePermit(); }
  }

  function updateCachedIdentity() {
    const permit = storageRead(permitStorageKey);
    if (!permit || permit.uid !== state.user?.id || permit.profile?.id !== state.profile?.id) return;
    permit.user = safeUser(state.user);
    // Nome/avatar são cosméticos: nunca renovam o prazo ou o plano da permissão.
    permit.profile.nome = state.profile.nome;
    try { global.localStorage.setItem(permitStorageKey, JSON.stringify(permit)); } catch (_) {}
  }

  function useOfflinePermit(expectedUserId) {
    if (recoveryPending || linkErrorPending) return false;
    const session = storedSession();
    const identity = sessionIdentity(session);
    const permit = storageRead(permitStorageKey);
    if (!identity || !permit) return false;
    if (permit.schema !== 1 || permit.uid !== identity.uid || permit.sessionId !== identity.sessionId || (expectedUserId && expectedUserId !== identity.uid) || permit.user?.id !== identity.uid || permit.profile?.id !== identity.uid || !permit.user.email_confirmed_at) {
      clearOfflinePermit();
      return false;
    }
    if (!['pro', 'teste'].includes(permit.access) || ![permit.verifiedAt, permit.lastSeenAt, permit.validUntil].every(Number.isFinite) || permit.validUntil > permit.verifiedAt + OFFLINE_MAX_MS || permit.lastSeenAt < permit.verifiedAt) {
      clearOfflinePermit();
      return false;
    }
    const now = Date.now();
    const clockOK = now + CLOCK_TOLERANCE_MS >= Math.max(permit.verifiedAt, permit.lastSeenAt);
    const originalExpiry = permit.access === 'teste' ? Date.parse(permit.profile.teste_fim) : permit.profile.cortesia === true ? permit.validUntil : Date.parse(permit.profile.pro_ate);
    const valid = clockOK && now < permit.validUntil && Number.isFinite(originalExpiry) && now < originalExpiry;
    const expires = Math.min(permit.validUntil, originalExpiry);
    if (now - permit.lastSeenAt >= 60000) {
      permit.lastSeenAt = now;
      try { global.localStorage.setItem(permitStorageKey, JSON.stringify(permit)); } catch (_) {}
    }
    observedUserId = identity.uid;
    notify({ user: permit.user, profile: permit.profile, access: valid ? permit.access : 'sem_acesso', phase: 'authenticated', offline: true, canSync: false, offlineUntil: Number.isFinite(expires) ? expires : null, error: valid ? null : clockOK ? 'Conecte-se à internet para confirmar seu acesso. Seus registros locais continuam disponíveis.' : 'O relógio do aparelho mudou. Ajuste a data e conecte-se para confirmar seu acesso.' });
    return true;
  }

  function connectivityError(error) {
    if (Number(error?.status) === 401 || Number(error?.status) === 403) return false;
    if (/invalid|expired|revoked|not_found|not_confirmed|already_used/.test(String(error?.code || ''))) return false;
    const name = String(error?.name || '');
    const message = String(error?.message || error || '').toLowerCase();
    return name === 'AuthRetryableFetchError' || /network|fetch|timeout|timed out|failed to load|connection|offline|load failed/.test(message);
  }

  function authDenied(error) {
    return [401, 403].includes(Number(error?.status)) || /session|refresh_token|invalid_jwt|bad_jwt|email_not_confirmed|user_not_found|not_authenticated/.test(String(error?.code || ''));
  }

  const el = id => document.getElementById(id);
  const snapshot = () => ({ ...state, user: state.user ? { ...state.user, user_metadata: { ...(state.user.user_metadata || {}) } } : null, profile: state.profile ? { ...state.profile } : null });

  function notify(patch) {
    if (destroyed) return;
    if ((patch.phase && patch.phase !== 'authenticated') || patch.user === null) patch = { offline: false, canSync: false, offlineUntil: null, ...patch };
    state = { ...state, ...patch };
    try { observer(snapshot()); } catch (error) { console.error('Não foi possível atualizar a interface da conta.', error); }
  }

  function bind(element, event, action) {
    if (!element) return;
    element.addEventListener(event, action);
    listeners.push(() => element.removeEventListener(event, action));
  }

  function translateError(error) {
    const code = String(error && error.code || '').toLowerCase();
    const message = String(error && error.message || error || '').toLowerCase();
    const known = {
      invalid_credentials: 'E-mail ou senha incorretos. Confira os dados e tente novamente.',
      email_not_confirmed: 'Confirme seu e-mail antes de entrar. Confira também a pasta de spam.',
      user_already_exists: 'Este e-mail já possui uma conta. Entre ou use “Esqueci minha senha”.',
      email_exists: 'Este e-mail já possui uma conta. Entre ou use “Esqueci minha senha”.',
      signup_disabled: 'Os novos cadastros estão temporariamente indisponíveis.',
      over_email_send_rate_limit: 'Aguarde um pouco antes de solicitar outro e-mail.',
      over_request_rate_limit: 'Muitas tentativas em pouco tempo. Aguarde alguns minutos.',
      weak_password: 'Escolha uma senha mais forte, com pelo menos 8 caracteres.',
      same_password: 'Escolha uma senha diferente da senha atual.',
      captcha_failed: 'A verificação de segurança expirou ou não foi aceita. Faça o desafio novamente.',
      otp_expired: 'Este link expirou ou já foi utilizado. Solicite um novo link.',
      session_not_found: 'Sua sessão terminou. Entre novamente para continuar.',
      refresh_token_not_found: 'Sua sessão terminou. Entre novamente para continuar.',
      refresh_token_already_used: 'Sua sessão terminou. Entre novamente para continuar.',
      user_not_found: 'Não foi possível encontrar a conta. Confira o e-mail.',
      email_address_invalid: 'Digite um endereço de e-mail válido.',
      email_address_not_authorized: 'Não foi possível enviar o e-mail. O envio desta conta precisa ser verificado.',
      unexpected_failure: 'Não foi possível concluir agora. Tente novamente em instantes.'
    };
    if (known[code]) return known[code];
    if (/invalid login credentials|invalid credentials/.test(message)) return known.invalid_credentials;
    if (/email not confirmed/.test(message)) return known.email_not_confirmed;
    if (/already registered|already been registered|already exists/.test(message)) return known.user_already_exists;
    if (/captcha|hcaptcha/.test(message)) return known.captcha_failed;
    if (/expired|invalid.*token|token.*invalid|access_denied/.test(message)) return known.otp_expired;
    if (/rate limit|too many|for security purposes/.test(message)) return known.over_request_rate_limit;
    if (/same password|different from the old/.test(message)) return known.same_password;
    if (/weak password|password should|password.*least/.test(message)) return known.weak_password;
    if (/fetch|network|timeout|timed out|conexão|internet/.test(message)) return 'Não foi possível conectar. Confira sua internet e tente novamente.';
    if (/database error saving new user/.test(message)) return 'O cadastro não pôde ser concluído. Tente novamente mais tarde.';
    return 'Não foi possível concluir esta ação. Tente novamente em instantes.';
  }

  function feedback(message, type) {
    const output = el('authFeedback');
    if (!output) return;
    output.textContent = message || '';
    output.hidden = !message;
    output.dataset.tone = type || 'error';
    output.setAttribute('role', type === 'success' ? 'status' : 'alert');
  }

  function setBusy(value) {
    busy = value;
    const form = el('authForm');
    if (form) form.setAttribute('aria-busy', String(value));
    ['authSubmit', 'authBack', 'forgotPassword', 'authSwitch'].forEach(id => {
      const node = el(id);
      if (node && 'disabled' in node) node.disabled = value;
    });
    const submit = el('authSubmit');
    if (submit) submit.textContent = value ? ({ login: 'Entrando…', signup: 'Criando conta…', forgot: 'Enviando…', recovery: 'Salvando…' })[mode] : buttonLabel();
  }

  function buttonLabel() {
    return ({ login: 'Entrar na minha conta', signup: 'Começar teste grátis', forgot: 'Enviar link de recuperação', recovery: 'Salvar nova senha' })[mode];
  }

  function field(id, wrapper, visible, required) {
    const input = el(id);
    const box = el(wrapper);
    if (box) box.hidden = !visible;
    if (input) {
      input.hidden = !visible && !box;
      input.disabled = !visible;
      input.required = Boolean(visible && required);
      input.removeAttribute('aria-invalid');
    }
  }

  function setCaptchaHelp(message, retry) {
    const box = el('captchaHelp');
    if (!box) return;
    box.replaceChildren();
    box.hidden = !message;
    if (message) box.append(document.createTextNode(message));
    if (retry) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'text-button captcha-retry';
      button.textContent = 'Tentar novamente';
      button.addEventListener('click', () => {
        captchaPromise = null;
        resetCaptcha();
        const script = document.getElementById('celestrick-hcaptcha-script');
        if (!global.hcaptcha && script) script.remove();
        prepareCaptcha();
      });
      box.append(document.createTextNode(' '), button);
    }
  }

  function loadCaptchaAPI() {
    if (global.hcaptcha && typeof global.hcaptcha.render === 'function') return Promise.resolve(global.hcaptcha);
    if (captchaPromise) return captchaPromise;
    captchaPromise = new Promise((resolve, reject) => {
      let settled = false;
      const finish = error => {
        if (settled) return;
        settled = true;
        clearTimeout(captchaLoadTimer);
        clearTimeout(captchaPollTimer);
        if (error) { captchaPromise = null; reject(error); }
        else resolve(global.hcaptcha);
      };
      global.__celestrickHCaptchaReady = () => finish();
      captchaLoadTimer = setTimeout(() => finish(new Error('captcha_timeout')), 15000);
      const poll = () => {
        if (global.hcaptcha && typeof global.hcaptcha.render === 'function') finish();
        else if (!settled) captchaPollTimer = setTimeout(poll, 250);
      };
      let script = document.getElementById('celestrick-hcaptcha-script');
      if (!script) {
        script = document.createElement('script');
        script.id = 'celestrick-hcaptcha-script';
        script.src = 'https://js.hcaptcha.com/1/api.js?render=explicit&hl=pt-BR&onload=__celestrickHCaptchaReady';
        script.async = true;
        script.defer = true;
        script.onerror = () => finish(new Error('captcha_network'));
        document.head.appendChild(script);
      }
      poll();
    });
    return captchaPromise;
  }

  async function prepareCaptcha() {
    const epoch = ++captchaUIEpoch;
    if (mode === 'recovery' || destroyed) return;
    const box = el('captchaBox');
    if (!box) return;
    box.hidden = false;
    setCaptchaHelp('Carregando a verificação de segurança…');
    try {
      if (!configuration || !configuration.captchaSitekey) throw new Error('captcha_config');
      const api = await loadCaptchaAPI();
      if (destroyed || epoch !== captchaUIEpoch || mode === 'recovery') return;
      if (captchaWidget === null) {
        captchaWidget = api.render(box, {
          sitekey: configuration.captchaSitekey,
          theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
          size: global.matchMedia && global.matchMedia('(max-width: 360px)').matches ? 'compact' : 'normal',
          callback: () => setCaptchaHelp('Verificação concluída.'),
          'expired-callback': () => setCaptchaHelp('A verificação expirou. Faça o desafio novamente.'),
          'error-callback': () => setCaptchaHelp('Não foi possível carregar a verificação. Confira a conexão.', true)
        });
      }
      setCaptchaHelp('Conclua a verificação para continuar.');
    } catch (_) {
      if (epoch === captchaUIEpoch && !destroyed) setCaptchaHelp('A verificação não carregou. Confira a conexão ou bloqueadores deste site.', true);
    }
  }

  function resetCaptcha() {
    if (captchaWidget !== null && global.hcaptcha) {
      try { global.hcaptcha.reset(captchaWidget); } catch (_) {}
    }
  }

  function open(nextMode) {
    if (destroyed || busy) return;
    mode = ['login', 'signup', 'forgot', 'recovery'].includes(nextMode) ? nextMode : 'login';
    formEpoch++;
    if (mode === 'login' || mode === 'signup') linkErrorPending = false;
    const panel = el('authPanel');
    const landing = el('landing');
    if (panel) panel.hidden = false;
    if (landing) landing.hidden = true;
    const titles = {
      login: ['Bom ter você por aqui.', 'Entre para continuar cuidando da sua energia.'],
      signup: ['Comece a cuidar da sua energia.', 'Experimente grátis por 1 dia, a partir da confirmação do seu e-mail. Sem cartão de crédito e sem cobrança automática.'],
      forgot: ['Vamos recuperar seu acesso?', 'Digite seu e-mail, conclua a verificação e clique em “Enviar link de recuperação”.'],
      recovery: ['Crie sua nova senha.', 'Escolha uma senha com pelo menos 8 caracteres e confirme abaixo.']
    };
    if (el('authTitle')) el('authTitle').textContent = titles[mode][0];
    if (el('authDescription')) el('authDescription').textContent = titles[mode][1];
    field('authName', 'nameField', mode === 'signup', true);
    field('authEmail', 'emailField', mode !== 'recovery', true);
    field('authPassword', 'passwordField', mode !== 'forgot', true);
    field('authPasswordConfirm', 'confirmField', mode === 'signup' || mode === 'recovery', true);
    if (el('authPassword')) {
      el('authPassword').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
      el('authPassword').value = '';
    }
    if (el('authPasswordConfirm')) {
      el('authPasswordConfirm').autocomplete = 'new-password';
      el('authPasswordConfirm').value = '';
    }
    if (el('forgotPassword')) el('forgotPassword').hidden = mode !== 'login';
    if (el('authSwitch')) {
      el('authSwitch').hidden = mode === 'recovery';
      el('authSwitch').textContent = mode === 'login' ? 'Ainda não tem conta? Experimentar grátis' : 'Já tenho uma conta. Entrar';
    }
    if (el('captchaBox')) el('captchaBox').hidden = mode === 'recovery';
    if (el('captchaHelp')) el('captchaHelp').hidden = mode === 'recovery';
    if (el('authBack')) el('authBack').textContent = mode === 'recovery' ? 'Voltar ao login' : 'Voltar';
    feedback('');
    setBusy(false);
    resetCaptcha();
    if (mode !== 'recovery') prepareCaptcha();
    const focusTarget = mode === 'signup' ? el('authName') : mode === 'recovery' ? el('authPassword') : el('authEmail');
    if (focusTarget) requestAnimationFrame(() => focusTarget.focus({ preventScroll: true }));
  }

  function clearAuthURL() {
    const url = new URL(global.location.href);
    ['code', 'type', 'token_hash', 'error', 'error_code', 'error_description'].forEach(key => url.searchParams.delete(key));
    const hash = new URLSearchParams(url.hash.slice(1));
    if (hash.has('access_token') || hash.has('refresh_token') || hash.has('type') || hash.has('error')) url.hash = '';
    global.history.replaceState(global.history.state, '', url.pathname + url.search + url.hash);
  }

  function timeout(promise, milliseconds) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('network timeout')), milliseconds || 20000); })
    ]).finally(() => clearTimeout(timer));
  }

  async function refreshAccess() {
    if (destroyed || !client || linkErrorPending) return snapshot();
    const epoch = ++refreshEpoch;
    refreshInProgress = epoch;
    const current = () => !destroyed && epoch === refreshEpoch;
    let requestedUserId = null;
    let validatedUser = null;
    let session = null;
    try {
      if (global.navigator.onLine === false && !recoveryPending) {
        if (useOfflinePermit()) return snapshot();
        notify({ user: null, profile: null, access: 'sem_acesso', phase: 'anonymous', error: 'Entre uma vez com internet para preparar o acesso neste aparelho.' });
        return snapshot();
      }
      const sessionResult = await timeout(client.auth.getSession());
      if (!current()) return snapshot();
      if (sessionResult.error) throw sessionResult.error;
      session = sessionResult.data && sessionResult.data.session;
      if (!session) {
        clearOfflinePermit();
        observedUserId = null;
        if (recoveryPending) {
          recoveryPending = false;
          linkErrorPending = true;
          notify({ user: null, profile: null, access: 'sem_acesso', phase: 'anonymous', error: null });
          open('forgot');
          feedback('Este link expirou ou já foi utilizado. Solicite um novo link de recuperação.');
        } else notify({ user: null, profile: null, access: 'sem_acesso', phase: 'anonymous', error: null });
        return snapshot();
      }
      requestedUserId = session.user.id;
      observedUserId = requestedUserId;
      const permit = storageRead(permitStorageKey);
      const identity = sessionIdentity(session);
      if (permit && (permit.uid !== requestedUserId || (identity && permit.sessionId !== identity.sessionId))) clearOfflinePermit();
      // Não conserve o perfil da conta A enquanto a sessão da conta B é verificada.
      if (state.user && state.user.id !== requestedUserId) {
        notify({ user: null, profile: null, access: 'sem_acesso', phase: 'loading', error: null });
      }
      // As três verificações independentes usam a sessão do SDK em paralelo.
      // Nenhum dado fica visível até a identidade e as permissões concordarem.
      const accountChecks = recoveryPending ? Promise.resolve(null) : Promise.all([
        client.rpc('verificar_acesso'),
        client.from('profiles').select(PROFILE_FIELDS).eq('id', requestedUserId).single()
      ]);
      const [userResult, accountResults] = await timeout(Promise.all([client.auth.getUser(), accountChecks]));
      if (!current()) return snapshot();
      if (userResult.error || !userResult.data.user) throw userResult.error || { code: 'session_not_found' };
      const user = userResult.data.user;
      // O SDK pode receber uma nova sessão de outra aba durante getUser().
      if (user.id !== requestedUserId) return refreshAccess();
      validatedUser = user;
      if (recoveryPending) {
        notify({ user, profile: null, access: 'sem_acesso', phase: 'recovery', error: null });
        if (mode !== 'recovery' || (el('authPanel') && el('authPanel').hidden)) open('recovery');
        return snapshot();
      }
      if (!accountResults) return refreshAccess();
      const [accessResult, profileResult] = accountResults;
      if (!current()) return snapshot();
      if (accessResult.error) throw accessResult.error;
      if (profileResult.error) throw profileResult.error;
      if (profileResult.data?.id !== user.id) throw new Error('Perfil incompatível com a sessão.');
      const access = ALLOWED_ACCESS.has(accessResult.data) ? accessResult.data : 'sem_acesso';
      persistOfflinePermit(session, user, profileResult.data, access);
      lastVerifiedAt = Date.now();
      notify({ user, profile: profileResult.data, access, phase: 'authenticated', offline: false, canSync: Boolean(user.email_confirmed_at) && ['pro', 'teste', 'expirado'].includes(access), offlineUntil: null, error: null });
      return snapshot();
    } catch (error) {
      if (current()) {
        if (authDenied(error)) clearOfflinePermit();
        if (connectivityError(error) && useOfflinePermit(requestedUserId)) return snapshot();
        const sameAccount = !requestedUserId || state.user?.id === requestedUserId;
        notify({
          user: validatedUser || (sameAccount ? state.user : null),
          profile: sameAccount ? state.profile : null,
          access: 'sem_acesso', phase: 'error', error: translateError(error)
        });
      }
      return snapshot();
    } finally { if (refreshInProgress === epoch) refreshInProgress = 0; }
  }

  function invalid(id, message) {
    const input = el(id);
    if (input) { input.setAttribute('aria-invalid', 'true'); input.focus(); }
    feedback(message);
    return false;
  }

  function validate() {
    ['authName', 'authEmail', 'authPassword', 'authPasswordConfirm'].forEach(id => { if (el(id)) el(id).removeAttribute('aria-invalid'); });
    if (mode === 'signup') {
      const name = (el('authName')?.value || '').trim();
      if (name.length < 2 || name.length > 60) return invalid('authName', 'Digite seu nome com 2 a 60 caracteres.');
    }
    if (mode !== 'recovery') {
      const email = (el('authEmail')?.value || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return invalid('authEmail', 'Digite um endereço de e-mail válido.');
    }
    if (mode !== 'forgot') {
      const password = el('authPassword')?.value || '';
      if (!password) return invalid('authPassword', 'Digite sua senha.');
      if (mode !== 'login' && password.length < 8) return invalid('authPassword', 'Escolha uma senha com pelo menos 8 caracteres.');
      if (mode !== 'login' && password !== (el('authPasswordConfirm')?.value || '')) return invalid('authPasswordConfirm', 'As senhas não são iguais. Digite a mesma senha nos dois campos.');
    }
    return true;
  }

  async function submit(event) {
    event.preventDefault();
    if (busy || destroyed || !validate()) return;
    if (!client) { feedback('A conexão com sua conta ainda não está disponível. Recarregue a página.'); return; }
    const submittingMode = mode;
    const epoch = ++formEpoch;
    const current = () => !destroyed && epoch === formEpoch;
    const email = (el('authEmail')?.value || '').trim();
    const password = el('authPassword')?.value || '';
    let token = '';
    if (mode !== 'recovery') {
      try { token = captchaWidget !== null && global.hcaptcha ? global.hcaptcha.getResponse(captchaWidget) : ''; } catch (_) {}
      if (!token) { feedback('Conclua a verificação “Sou humano” antes de continuar.'); prepareCaptcha(); return; }
    }
    setBusy(true);
    feedback('');
    try {
      let result;
      if (submittingMode === 'login') {
        result = await timeout(client.auth.signInWithPassword({ email, password, options: { captchaToken: token } }));
      } else if (submittingMode === 'signup') {
        result = await timeout(client.auth.signUp({ email, password, options: { data: { nome: el('authName').value.trim(), celestrick_avatar: 'initial' }, emailRedirectTo: configuration.siteUrl, captchaToken: token } }));
      } else if (submittingMode === 'forgot') {
        result = await timeout(client.auth.resetPasswordForEmail(email, { redirectTo: configuration.siteUrl, captchaToken: token }));
      } else {
        const sessionResult = await timeout(client.auth.getSession());
        if (!sessionResult.data?.session) {
          throw { code: 'otp_expired' };
        }
        result = await timeout(client.auth.updateUser({ password }));
      }
      if (!current()) return;
      if (result.error) throw result.error;
      if (submittingMode === 'signup') {
        el('authPassword').value = '';
        if (el('authPasswordConfirm')) el('authPasswordConfirm').value = '';
        feedback('Confira sua caixa de entrada e a pasta de spam. Confirme seu e-mail para começar. Se já tiver uma conta, entre ou recupere sua senha.', 'success');
        if (result.data?.session) await refreshAccess();
      } else if (submittingMode === 'forgot') {
        feedback('Se este e-mail estiver cadastrado, você receberá um link para criar uma nova senha. Confira também a pasta de spam.', 'success');
      } else if (submittingMode === 'recovery') {
        recoveryPending = false;
        linkErrorPending = false;
        clearAuthURL();
        el('authPassword').value = '';
        if (el('authPasswordConfirm')) el('authPasswordConfirm').value = '';
        feedback('Nova senha salva. Estamos abrindo sua conta.', 'success');
        await refreshAccess();
      } else {
        linkErrorPending = false;
        el('authPassword').value = '';
        await refreshAccess();
      }
    } catch (error) {
      if (current()) feedback(translateError(error));
    } finally {
      if (current()) {
        setBusy(false);
        if (submittingMode !== 'recovery') resetCaptcha();
      }
    }
  }

  async function signOut() {
    const userId = state.user?.id || observedUserId;
    const identity = sessionIdentity(storedSession());
    refreshEpoch++;
    avatarUpdateEpoch++;
    formEpoch++;
    recoveryPending = false;
    linkErrorPending = false;
    clearTimeout(authEventTimer);
    clearOfflinePermit();
    let logoutError = null;
    if (client) {
      try {
        const { error } = await timeout(client.auth.signOut({ scope: 'local' }), 6000);
        logoutError = error;
      } catch (error) { logoutError = error; }
    }
    const remaining = sessionIdentity(storedSession());
    // Não apague uma sessão nova que entrou em outra aba durante esta saída.
    if (remaining && identity && (remaining.uid !== identity.uid || remaining.sessionId !== identity.sessionId)) return snapshot();
    if (state.user && userId && state.user.id !== userId) return snapshot();
    if (logoutError && (connectivityError(logoutError) || global.navigator.onLine === false)) {
      // storageKey é uma opção pública do SDK. Esta limpeza local é usada só se
      // a revogação sem internet/timeout não terminou. Não toca no histórico.
      try {
        global.localStorage.removeItem(authStorageKey);
        global.localStorage.removeItem(authStorageKey + '-user');
        global.localStorage.removeItem(authStorageKey + '-code-verifier');
      } catch (_) { throw new Error('Não foi possível encerrar a sessão neste aparelho. Confira as permissões do navegador.'); }
    } else if (logoutError && remaining) throw new Error(translateError(logoutError));
    observedUserId = null;
    clearAuthURL();
    setBusy(false);
    notify({ user: null, profile: null, access: 'sem_acesso', phase: 'anonymous', error: null });
    return snapshot();
  }

  async function updateName(value) {
    const name = String(value || '').trim();
    if (name.length < 2 || name.length > 60) throw new Error('Digite seu nome com 2 a 60 caracteres.');
    if (!client || !state.user) throw new Error('Entre na sua conta para alterar o nome.');
    if (state.offline || global.navigator.onLine === false) throw new Error('Conecte-se à internet para alterar o nome da conta.');
    const userId = state.user.id;
    const epoch = refreshEpoch;
    const { data, error } = await timeout(client.from('profiles').update({ nome: name }).eq('id', userId).select(PROFILE_FIELDS).single());
    if (error) throw new Error(translateError(error));
    if (!destroyed && epoch === refreshEpoch && state.user?.id === userId) { notify({ profile: data }); updateCachedIdentity(); }
    return data;
  }

  async function updateAvatar(value) {
    const avatar = typeof value === 'string' ? value : '';
    if (!ALLOWED_AVATARS.has(avatar)) throw new Error('Escolha a inicial ou um dos personagens do Celestrick.');
    if (!client || !state.user || state.phase !== 'authenticated' || recoveryPending) throw new Error('Entre na sua conta para escolher seu avatar.');
    if (state.offline || global.navigator.onLine === false) throw new Error('Conecte-se à internet para salvar seu avatar.');
    const userId = state.user.id;
    const epoch = refreshEpoch;
    const updateEpoch = ++avatarUpdateEpoch;
    const { data, error } = await timeout(client.auth.updateUser({ data: { celestrick_avatar: avatar } }));
    // Se a sessão mudou durante a gravação, o callback de autenticação fará a
    // leitura correta. Nunca publique a resposta anterior na conta atual.
    if (destroyed || updateEpoch !== avatarUpdateEpoch || epoch !== refreshEpoch || state.user?.id !== userId) return null;
    if (error) throw new Error(translateError(error));
    if (!data?.user || data.user.id !== userId) throw new Error('Não foi possível confirmar o avatar. Entre novamente e tente outra vez.');
    notify({ user: data.user });
    updateCachedIdentity();
    return snapshot().user;
  }

  async function back() {
    if (busy) return;
    formEpoch++;
    captchaUIEpoch++;
    resetCaptcha();
    if (recoveryPending || mode === 'recovery') {
      try { await signOut(); open('login'); } catch (error) { feedback(error.message); }
      return;
    }
    if (el('authPanel')) el('authPanel').hidden = true;
    if (el('landing')) el('landing').hidden = false;
    feedback('');
    if (state.user && state.phase === 'authenticated') notify({});
  }

  async function init(options) {
    if (initialized) return snapshot();
    initialized = true;
    destroyed = false;
    observer = typeof options?.onState === 'function' ? options.onState : function () {};
    configuration = global.CELESTRICK_CONFIG;
    if (el('authForm')) { el('authForm').noValidate = true; bind(el('authForm'), 'submit', submit); }
    bind(el('forgotPassword'), 'click', event => { event.preventDefault(); open('forgot'); });
    bind(el('authBack'), 'click', event => { event.preventDefault(); back(); });
    bind(el('authSwitch'), 'click', event => { event.preventDefault(); open(mode === 'login' ? 'signup' : 'login'); });
    bind(document, 'click', event => {
      const button = event.target.closest('[data-auth]');
      if (button && !button.disabled && !(state.user && state.phase==='authenticated')) { event.preventDefault(); open(button.dataset.auth); }
    });
    notify({ phase: 'loading', error: null });
    if (!configuration?.supabaseUrl || !configuration?.publishableKey || !global.supabase?.createClient) {
      notify({ user: null, profile: null, access: 'sem_acesso', phase: 'error', error: 'Não foi possível carregar a conexão da sua conta. Confira a internet e recarregue a página.' });
      return snapshot();
    }
    // Mantém exatamente a chave padrão usada na 3.3, sem desconectar contas.
    authStorageKey = 'sb-' + new URL(configuration.supabaseUrl).hostname.split('.')[0] + '-auth-token';
    permitStorageKey = 'celestrick.offline-access:' + new URL(configuration.supabaseUrl).hostname;
    client = global.supabase.createClient(configuration.supabaseUrl, configuration.publishableKey, {
      auth: { storageKey: authStorageKey, persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
      global: { fetch: (...args) => global.navigator.onLine === false ? Promise.reject(new TypeError('Network offline')) : global.fetch(...args) }
    });
    bind(global, 'online', () => refreshAccess());
    bind(global, 'offline', () => refreshAccess());
    bind(global, 'storage', event => {
      if (event.key !== authStorageKey && event.key !== permitStorageKey && event.key !== null) return;
      // A outra aba renova os carimbos da permissão. Revalidar em resposta
      // a todo carimbo gera um ciclo de gravações/requisições entre abas.
      // Preserve apenas mudanças efetivas de identidade, perfil ou acesso.
      if(event.key===permitStorageKey && event.oldValue && event.newValue){
        try {
          const parsePermit=value=>{const p=JSON.parse(value);return JSON.stringify([p.schema,p.uid,p.sessionId,p.access,p.user,p.profile]);};
          if(parsePermit(event.oldValue)===parsePermit(event.newValue))return;
        } catch {}
      }
      const identity = sessionIdentity(storedSession());
      if (!identity || (state.user && identity.uid !== state.user.id)) {
        refreshEpoch++;
        avatarUpdateEpoch++;
        notify({ user: null, profile: null, access: 'sem_acesso', phase: 'loading', error: null });
      }
      clearTimeout(authEventTimer);
      authEventTimer = setTimeout(() => refreshAccess(), 0);
    });
    offlineTimer = setInterval(() => {
      if (state.offline) {
        if (!useOfflinePermit(state.user?.id)) notify({ user: null, profile: null, access: 'sem_acesso', phase: 'anonymous', error: null });
      }
    }, 30000);
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (destroyed) return;
      if (event === 'SIGNED_OUT') {
        clearOfflinePermit();
        refreshEpoch++;
        avatarUpdateEpoch++;
        observedUserId = null;
        recoveryPending = false;
        notify({ user: null, profile: null, access: 'sem_acesso', phase: 'anonymous', error: null });
        return;
      }
      if (event === 'PASSWORD_RECOVERY') {
        clearOfflinePermit();
        recoveryPending = true;
        linkErrorPending = false;
        refreshEpoch++;
        avatarUpdateEpoch++;
        observedUserId = session?.user?.id || null;
        notify({ user: session?.user || null, profile: null, access: 'sem_acesso', phase: 'recovery', error: null });
        if (!busy) open('recovery');
        return;
      }
      if (linkErrorPending) return;
      if (['INITIAL_SESSION', 'SIGNED_IN', 'TOKEN_REFRESHED', 'USER_UPDATED'].includes(event)) {
        if(event==='INITIAL_SESSION' && refreshInProgress && (!state.user || state.user.id===session?.user?.id))return;
        if(event==='SIGNED_IN' && session?.user?.id && session.user.id===state.user?.id && state.phase==='authenticated' && !state.offline && Date.now()-lastVerifiedAt<30000)return;
        // Em falha de rede, INITIAL_SESSION pode vir sem sessão, enquanto o
        // armazenamento do SDK preserva uma sessão expirada para renovar.
        if (event === 'INITIAL_SESSION' && !session && storedSession()) {
          if (global.navigator.onLine === false && useOfflinePermit()) return;
          clearTimeout(authEventTimer);
          authEventTimer = setTimeout(() => refreshAccess(), 0);
          return;
        }
        const nextUserId = session?.user?.id || null;
        if (observedUserId && observedUserId !== nextUserId) clearOfflinePermit();
        if (observedUserId !== nextUserId) {
          observedUserId = nextUserId;
          refreshEpoch++;
          avatarUpdateEpoch++;
          if (state.user && state.user.id !== nextUserId) {
            notify({ user: null, profile: null, access: 'sem_acesso', phase: 'loading', error: null });
          }
        }
        clearTimeout(authEventTimer);
        authEventTimer = setTimeout(() => refreshAccess(), 0);
      }
    });
    listener = data.subscription;
    if (initialLinkError) {
      clearAuthURL();
      notify({ user: null, profile: null, access: 'sem_acesso', phase: 'anonymous', error: null });
      open('forgot');
      feedback('Este link expirou, já foi utilizado ou não pôde ser validado. Solicite um novo link abaixo.');
      return snapshot();
    }
    if (recoveryPending) {
      notify({ phase: 'recovery', access: 'sem_acesso', error: null });
      open('recovery');
    }
    return refreshAccess();
  }

  function destroy() {
    destroyed = true;
    refreshEpoch++;
    avatarUpdateEpoch++;
    formEpoch++;
    captchaUIEpoch++;
    clearTimeout(captchaLoadTimer);
    clearTimeout(captchaPollTimer);
    clearTimeout(authEventTimer);
    clearInterval(offlineTimer);
    if (listener) listener.unsubscribe();
    listeners.splice(0).forEach(remove => remove());
    if (captchaWidget !== null && global.hcaptcha) { try { global.hcaptcha.remove(captchaWidget); } catch (_) {} }
    captchaWidget = null;
  }

  global.CelestrickAuth = Object.freeze({ init, open, signOut, refreshAccess, updateName, updateAvatar, getClient: () => client, getSnapshot: snapshot, destroy, translateError });
})(window);
