/* Celestrick 3.4 — histórico local e sincronização conservadora por conta.
 * O envelope local é a fonte da fila: cada alteração e sua pendência são
 * gravadas juntas. A API remota continua protegida pelo RLS e pela função SQL.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root, require('./core.js'));
  else root.CelestrickSync = factory(root, root.CelestrickCore);
})(typeof window === 'undefined' ? globalThis : window, function (root, C) {
  'use strict';

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
  const SCHEMA = 1;
  const clone = value => JSON.parse(JSON.stringify(value));
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const stable = value => JSON.stringify(order(value));
  function order(value) {
    if (Array.isArray(value)) return value.map(order);
    if (!object(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, order(value[key])]));
  }
  const calculation = record => {
    if (!record) return null;
    const copy = { ...record };
    delete copy.pago; delete copy.salvoEm;
    return copy;
  };
  const sameCalculation = (a, b) => stable(calculation(a)) === stable(calculation(b));
  const sameRecord = (a, b) => (!a && !b) || Boolean(a && b && a.pago === b.pago && sameCalculation(a, b));
  const sameDesired = (entry, row) => entry.deleted ? !!row.excluido_em : !row.excluido_em && sameRecord(entry.record, row.dados);
  const clean = value => String(value || '').replace(/\s+/g, ' ').slice(0, 220);

  function create(options) {
    const uid = String(options.userId || '');
    if (!UUID.test(uid)) throw Error('Não foi possível identificar a conta do histórico.');
    const storage = options.storage || root.localStorage;
    const locks = options.locks || root.navigator?.locks;
    const cryptoAPI = options.crypto || root.crypto;
    const config = options.config || {};
    const prefix = 'user:' + uid + ':';
    const key = prefix + 'celestrick.cloud.v1';
    const legacyKey = prefix + 'celestrick.hist';
    const backupKey = prefix + 'celestrick.pre34-backup';
    const lockName = 'celestrick-history-v1:' + uid;
    const supported = Boolean(locks && typeof locks.request === 'function');
    let closed = false, opened = false, syncing = false, flight = null;
    let fatal = '', runtimeError = '', runtimeCode = '', mirrorWarning = false;
    let doc = null;
    let legacy = [];
    let storageListener = null;
    let epoch = 0;

    function normal(record) {
      const result = C.normalizeHistory([clone(record)], config)[0];
      const bytes = new TextEncoder().encode(JSON.stringify(result)).length;
      if (bytes > 60000) throw Error('Este registro é grande demais para sincronizar. A cópia original foi preservada.');
      return result;
    }

    function emptyDocument() {
      return { schema: SCHEMA, userId: uid, revision: 0, entries: {}, conflicts: {}, lastSync: null, lastMirror: null, previousMirror: null, legacyBackups: [] };
    }

    function validateDocument(value) {
      if (!object(value) || value.schema !== SCHEMA || value.userId !== uid || !object(value.entries) || !object(value.conflicts)) {
        throw Error('A cópia local da sincronização precisa ser revisada. Os dados originais foram preservados.');
      }
      for (const [id, entry] of Object.entries(value.entries)) {
        if (!UUID.test(id) || !object(entry) || entry.id !== id || (entry.month && !MONTH.test(entry.month)) || typeof entry.deleted !== 'boolean' || typeof entry.dirty !== 'boolean' || !Number.isSafeInteger(entry.seq)) {
          throw Error('Um registro da sincronização está inválido. Exporte uma cópia antes de continuar.');
        }
        if (entry.record) entry.record = normal(entry.record);
        if (!entry.deleted && !entry.record) throw Error('Um registro local está incompleto. A cópia original foi preservada.');
        if (entry.base) entry.base = validateRow(entry.base);
      }
      return value;
    }

    function read() {
      const raw = storage.getItem(key);
      if (raw === null) return null;
      let value;
      try { value = JSON.parse(raw); }
      catch { throw Error('Não foi possível ler a fila de sincronização. Os dados originais foram preservados.'); }
      return validateDocument(value);
    }

    function validateRow(row) {
      if (!object(row) || !UUID.test(String(row.id)) || row.user_id !== uid || typeof row.pago !== 'boolean' || !Number.isSafeInteger(row.versao) || row.versao < 1 || (row.excluido_em !== null && row.excluido_em !== undefined && !Number.isFinite(Date.parse(row.excluido_em)))) {
        throw Error('O servidor devolveu um histórico inesperado. Nenhum dado foi descartado.');
      }
      const value = clone(row);
      if (value.excluido_em) value.dados = {};
      else {
        if (!object(value.dados)) throw Error('Um histórico na nuvem precisa ser revisado. Seus dados locais foram preservados.');
        value.dados = normal({ ...value.dados, pago: value.pago });
      }
      return value;
    }

    function conflictsForMonth(value, month) {
      return Object.values(value.conflicts).filter(conflict => conflict.month === month);
    }

    function projected(value) {
      if (!value) return clone(legacy);
      const groups = new Map();
      for (const entry of Object.values(value.entries)) {
        if (entry.deleted || !entry.record) continue;
        const conflict = value.conflicts[entry.id];
        // A cópia de uma alteração que conflitou com uma exclusão fica na
        // resolução de conflitos; não reaparece automaticamente no histórico.
        if (conflict?.kind === 'deleted') continue;
        if (!groups.has(entry.month)) groups.set(entry.month, []);
        groups.get(entry.month).push(entry);
      }
      const records = [];
      for (const [month, entries] of groups) {
        const duplicate = value.conflicts['month:' + month];
        const preferred = duplicate?.localId && entries.find(entry => entry.id === duplicate.localId);
        const chosen = preferred || entries.sort((a, b) => a.id.localeCompare(b.id))[0];
        records.push(clone(chosen.record));
      }
      return records.sort((a, b) => b.id.localeCompare(a.id));
    }

    function connected() {
      try { return !closed && options.canSync() === true; }
      catch { return false; }
    }

    function status() {
      const entries = doc ? Object.values(doc.entries) : [];
      const pending = entries.filter(entry => entry.dirty).length;
      const conflicts = doc ? Object.keys(doc.conflicts).length : 0;
      let phase;
      if (!supported) phase = 'unsupported';
      else if (fatal) phase = 'error';
      else if (!opened) phase = 'loading';
      else if (syncing) phase = 'syncing';
      else if (conflicts) phase = 'conflict';
      else if (runtimeCode === 'limit') phase = 'limit';
      else if (runtimeError) phase = 'error';
      else if (!connected()) phase = 'offline';
      else if (pending || !doc?.lastSync) phase = 'pending';
      else phase = 'synced';
      return {
        phase, pending, conflicts, lastSync: doc?.lastSync || null,
        error: !supported ? 'Este navegador precisa de uma atualização para gravar o histórico com segurança. Use uma versão atual do Chrome, Edge, Firefox ou Safari.' : fatal || runtimeError || '',
        warning: mirrorWarning ? 'A cópia de compatibilidade não pôde ser atualizada; o histórico e a fila continuam salvos no armazenamento da versão 3.4.' : '',
        writable: supported && opened && !fatal && !closed
      };
    }

    function snapshot() {
      const conflicts = doc ? Object.values(doc.conflicts).map(conflict => ({ ...clone(conflict), token: stable(conflict) })) : [];
      return { history: projected(doc), status: status(), conflicts };
    }

    function notify(changed = false) {
      if (closed) return;
      const result = snapshot();
      if (changed && typeof options.onChange === 'function') {
        try { options.onChange(result); } catch (error) { console.error('Não foi possível atualizar o histórico na tela.', error); }
      }
      if (typeof options.onStatus === 'function') {
        try { options.onStatus(result.status); } catch (error) { console.error('Não foi possível atualizar o estado da sincronização.', error); }
      }
    }

    function ensureOpen() {
      if (closed) throw Error('A conta do histórico mudou. Entre novamente antes de continuar.');
      if (!opened || fatal) throw Error(fatal || 'Aguarde a preparação do histórico.');
      if (!supported) throw Error(status().error);
    }

    function commit(next) {
      const mirror = JSON.stringify(projected(next));
      next.revision = (Number(next.revision) || 0) + 1;
      next.previousMirror = next.lastMirror;
      next.lastMirror = mirror;
      try { storage.setItem(key, JSON.stringify(next)); }
      catch { throw Error('Não foi possível salvar o histórico e sua fila neste aparelho. Libere espaço antes de tentar novamente.'); }
      doc = next; // Somente após a gravação atômica do registro e da pendência.
      try { storage.setItem(legacyKey, mirror); mirrorWarning = false; }
      catch { mirrorWarning = true; }
    }

    async function locked(action, initialization = false) {
      if (!initialization) ensureOpen();
      if (!supported) throw Error(status().error);
      const mine = epoch;
      return locks.request(lockName, async () => {
        if (closed || mine !== epoch) throw Error('A conta do histórico mudou.');
        const value = read() || emptyDocument();
        const changed = await action(value);
        if (closed || mine !== epoch) throw Error('A conta do histórico mudou.');
        if (changed !== false) commit(value);
        else doc = value;
        notify(changed !== false);
        return snapshot();
      });
    }

    async function initialId(month) {
      if (!cryptoAPI?.subtle) throw Error('Este navegador não oferece os recursos necessários para preparar a sincronização.');
      const bytes = new Uint8Array(await cryptoAPI.subtle.digest('SHA-256', new TextEncoder().encode('celestrick.history.v1|' + uid + '|' + month)));
      bytes[6] = (bytes[6] & 15) | 80;
      bytes[8] = (bytes[8] & 63) | 128;
      const hex = Array.from(bytes.slice(0, 16), byte => byte.toString(16).padStart(2, '0')).join('');
      return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
    }

    function freshId() {
      if (cryptoAPI?.randomUUID) return cryptoAPI.randomUUID();
      if (!cryptoAPI?.getRandomValues) throw Error('Não foi possível preparar um identificador seguro neste navegador.');
      const bytes = cryptoAPI.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
      const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
    }

    function newEntry(id, record) {
      return { id, month: record.id, record: clone(record), deleted: false, dirty: true, base: null, seq: 1 };
    }

    function entryFromRow(row, previous) {
      return {
        id: row.id, month: row.excluido_em ? previous?.month || '' : row.dados.id,
        record: row.excluido_em ? null : clone(row.dados),
        deleted: Boolean(row.excluido_em), dirty: false, base: clone(row),
        seq: (previous?.seq || 0) + 1
      };
    }

    function conflicting(value, entry, row, kind) {
      value.conflicts[entry.id] = {
        id: entry.id, month: entry.month || row.dados?.id || '', kind,
        local: entry.record ? clone(entry.record) : null,
        localDeleted: entry.deleted, remote: row.excluido_em ? null : clone(row.dados),
        remoteDeleted: Boolean(row.excluido_em), remoteId: row.id, remoteVersion: row.versao,
        row: clone(row),
        message: kind === 'deleted'
          ? 'Este mês foi excluído em outro aparelho. Sua alteração local foi preservada para revisão.'
          : kind === 'delete'
            ? 'Este mês mudou em outro aparelho enquanto a exclusão estava pendente.'
            : 'Este mês recebeu alterações diferentes em dois aparelhos. Escolha qual versão manter.'
      };
    }

    function acceptRow(value, row) {
      const entry = value.entries[row.id];
      if (!entry) { value.entries[row.id] = entryFromRow(row); return; }
      const observedVersion = Math.max(entry.base?.versao || 0, value.conflicts[row.id]?.row?.versao || 0);
      if (row.versao < observedVersion) return;
      if (!entry.dirty) {
        value.entries[row.id] = entryFromRow(row, entry);
        delete value.conflicts[row.id];
        return;
      }
      if (sameDesired(entry, row)) {
        value.entries[row.id] = entryFromRow(row, entry);
        delete value.conflicts[row.id];
        return;
      }
      if (entry.base && row.versao === entry.base.versao && sameDesired({ deleted: Boolean(entry.base.excluido_em), record: entry.base.excluido_em ? null : entry.base.dados }, row)) return;
      if (row.excluido_em) { conflicting(value, entry, row, 'deleted'); return; }
      if (entry.deleted) { conflicting(value, entry, row, 'delete'); return; }
      if (!entry.base || entry.base.excluido_em) { conflicting(value, entry, row, 'edit'); return; }

      // O pagamento confirma os valores daquela fatura. Uma confirmação da
      // fatura antiga não pode marcar automaticamente um novo cálculo como pago.
      const base = entry.base.dados, local = entry.record, remote = row.dados;
      const localCalculation = !sameCalculation(local, base);
      const remoteCalculation = !sameCalculation(remote, base);
      const localPayment = local.pago !== base.pago;
      const remotePayment = remote.pago !== base.pago;
      if ((localCalculation && remotePayment) || (remoteCalculation && localPayment)) {
        conflicting(value, entry, row, 'edit'); return;
      }
      if (localCalculation && remoteCalculation && !sameCalculation(local, remote)) {
        conflicting(value, entry, row, 'edit'); return;
      }
      const merged = clone(localCalculation ? local : remote);
      merged.pago = local.pago !== base.pago ? local.pago : remote.pago;
      entry.record = normal(merged);
      entry.base = clone(row); entry.dirty = !sameDesired(entry, row);
      entry.seq++;
      delete value.conflicts[row.id];
    }

    function detectDuplicates(value) {
      for (const id of Object.keys(value.conflicts)) if (id.startsWith('month:')) delete value.conflicts[id];
      const months = new Map();
      for (const entry of Object.values(value.entries)) {
        if (entry.deleted || !entry.record || value.conflicts[entry.id]?.kind === 'deleted') continue;
        if (!months.has(entry.month)) months.set(entry.month, []);
        months.get(entry.month).push(entry);
      }
      for (const [month, entries] of months) {
        if (entries.length < 2) continue;
        entries.sort((a, b) => Number(b.dirty) - Number(a.dirty) || a.id.localeCompare(b.id));
        const local = entries[0], remote = entries[1];
        value.conflicts['month:' + month] = {
          id: 'month:' + month, month, kind: 'duplicate',
          local: clone(local.record), remote: clone(remote.record),
          localId: local.id, remoteId: remote.id,
          variants: entries.map(entry => ({ id: entry.id, record: clone(entry.record) })),
          message: 'Há mais de uma versão deste mês. Compare as duas versões exibidas. A outra será excluída após a confirmação; versões adicionais serão revisadas em uma nova escolha.'
        };
      }
    }

    async function open() {
      if (closed) throw Error('Esta sessão do histórico já foi encerrada.');
      if (opened) return snapshot();
      try {
        legacy = C.normalizeHistory(clone(options.legacyHistory || []), config);
        if (!supported) { doc = read(); opened = true; notify(true); return snapshot(); }
        const ids = new Map();
        for (const record of legacy) ids.set(record.id, await initialId(record.id));
        await locked(async value => {
          const exists = storage.getItem(key) !== null;
          const rawLegacy = storage.getItem(legacyKey);
          if (!exists) {
            if (storage.getItem(backupKey) === null) {
              storage.setItem(backupKey, JSON.stringify({ schema: 1, userId: uid, savedAt: new Date().toISOString(), history: clone(legacy), original: rawLegacy }));
            }
            for (const record of legacy) value.entries[ids.get(record.id)] = newEntry(ids.get(record.id), record);
          } else if (rawLegacy && rawLegacy !== value.lastMirror && rawLegacy !== value.previousMirror) {
            let oldRows;
            try { oldRows = C.normalizeHistory(JSON.parse(rawLegacy), config); }
            catch { oldRows = null; }
            if (oldRows) {
              // Uma aba antiga pode ter gravado depois da atualização. Preserve
              // essas alterações; nunca interprete uma ausência como exclusão.
              const fingerprint = stable(oldRows);
              if (!(value.legacyBackups || []).some(item => item.fingerprint === fingerprint)) {
                value.legacyBackups = value.legacyBackups || [];
                value.legacyBackups.push({ at: new Date().toISOString(), fingerprint, history: clone(oldRows) });
                for (const record of oldRows) {
                  const current = Object.values(value.entries).find(entry => entry.month === record.id && !entry.deleted);
                  if (!current) {
                    const known = Object.values(value.entries).find(entry => entry.month === record.id && entry.deleted);
                    const id = ids.get(record.id) || await initialId(record.id);
                    if (!known) value.entries[id] = newEntry(id, normal(record));
                    else {
                      value.conflicts[known.id] = { id: known.id, month: record.id, kind: 'legacy', local: normal(record), localDeleted: false, remote: null, remoteDeleted: true, row: known.base ? clone(known.base) : null, message: 'Uma versão antiga do aplicativo gravou este mês após uma exclusão. Revise antes de sincronizar.' };
                    }
                  } else if (!sameRecord(record, current.record)) {
                    value.conflicts[current.id] = { id: current.id, month: record.id, kind: 'legacy', local: normal(record), localDeleted: false, remote: clone(current.record), remoteDeleted: false, row: current.base ? clone(current.base) : null, message: 'Uma versão antiga do aplicativo gravou outra cópia deste mês. Escolha qual deseja manter.' };
                  }
                }
              }
            }
          }
          detectDuplicates(value);
        }, true);
        opened = true;
        if (root.addEventListener) {
          storageListener = event => {
            if (closed || event.key !== key || (event.storageArea && event.storageArea !== storage)) return;
            try {
              const next = read();
              if (!next) throw Error('O armazenamento do histórico foi removido em outra aba. Recarregue para conferir sua conta.');
              doc = next; notify(true);
            } catch (error) { fatal = clean(error.message); notify(); }
          };
          root.addEventListener('storage', storageListener);
        }
        notify(true);
        return snapshot();
      } catch (error) {
        fatal = clean(error.message || error); notify(true); throw error;
      }
    }

    function getActive(value, month) {
      const matches = Object.values(value.entries).filter(entry => entry.month === month && !entry.deleted);
      return matches.length === 1 ? matches[0] : null;
    }

    function requireNoConflict(value, month) {
      if (conflictsForMonth(value, month).length) throw Error('Resolva primeiro as versões pendentes deste mês na área de sincronização.');
    }

    async function put(value, record) {
      requireNoConflict(value, record.id);
      let entry = getActive(value, record.id);
      if (entry) {
        if (sameRecord(entry.record, record)) return;
        entry.record = clone(record); entry.deleted = false;
        entry.dirty = !entry.base || !sameDesired(entry, entry.base);
        entry.seq++; return;
      }
      if (projected(value).length >= C.MAX_HISTORY) throw Error('Você chegou ao limite de 50 registros. Exclua um mês antigo para salvar outro.');
      const initial = await initialId(record.id);
      const knownDeleted = Object.values(value.entries).some(item => item.month === record.id && item.deleted) || value.entries[initial]?.deleted;
      const id = knownDeleted ? freshId() : initial;
      value.entries[id] = newEntry(id, record);
    }

    async function upsert(record) {
      const normalized = normal(record);
      const result = await locked(async value => { await put(value, normalized); detectDuplicates(value); });
      runtimeError = ''; runtimeCode = ''; notify();
      return result;
    }

    async function setPaid(month, paid) {
      if (typeof paid !== 'boolean') throw Error('Escolha pago ou não pago.');
      return locked(value => {
        requireNoConflict(value, month);
        const entry = getActive(value, month);
        if (!entry) throw Error('Este mês não está mais disponível. Atualize o histórico.');
        if (entry.record.pago === paid) return false;
        entry.record.pago = paid; entry.dirty = !entry.base || !sameDesired(entry, entry.base); entry.seq++;
      });
    }

    function markDeleted(entry) {
      entry.deleted = true; entry.dirty = !entry.base?.excluido_em; entry.seq++;
    }

    async function remove(month) {
      return locked(value => {
        requireNoConflict(value, month);
        const entry = getActive(value, month);
        if (!entry) return false;
        markDeleted(entry);
      });
    }

    async function clear() {
      return locked(value => {
        if (Object.keys(value.conflicts).length) throw Error('Resolva os conflitos antes de apagar todo o histórico.');
        for (const entry of Object.values(value.entries)) if (!entry.deleted) markDeleted(entry);
      });
    }

    async function replace(records) {
      const normalized = C.normalizeHistory(clone(records), config).map(normal);
      if (normalized.length > C.MAX_HISTORY) throw Error('A cópia tem mais de 50 registros. Revise o arquivo antes de importar.');
      return locked(async value => {
        if (Object.keys(value.conflicts).length) throw Error('Resolva os conflitos antes de importar uma cópia.');
        const keep = new Set(normalized.map(record => record.id));
        for (const entry of Object.values(value.entries)) if (!entry.deleted && !keep.has(entry.month)) markDeleted(entry);
        for (const record of normalized) await put(value, record);
        detectDuplicates(value);
      });
    }

    async function resolve(id, choice, expectedToken) {
      if (!['cloud', 'local'].includes(choice)) throw Error('Escolha uma das versões para continuar.');
      return locked(async value => {
        const conflict = value.conflicts[id];
        if (!conflict) throw Error('Este conflito já foi resolvido em outra aba.');
        if (expectedToken !== undefined && expectedToken !== stable(conflict)) throw Error('Este mês mudou enquanto você escolhia. Confira as versões novamente antes de confirmar.');
        if (conflict.kind === 'duplicate') {
          const rejectId = choice === 'local' ? conflict.remoteId : conflict.localId;
          const rejected = value.entries[rejectId];
          if (!rejected) throw Error('Esta versão já mudou. Confira o conflito novamente.');
          markDeleted(rejected);
          delete value.conflicts[rejectId];
          delete value.conflicts[id]; detectDuplicates(value); return;
        }
        const entry = value.entries[id];
        if (!entry) throw Error('A cópia deste conflito não está disponível.');
        if (conflict.kind === 'legacy') {
          if (choice === 'local') {
            if (entry.deleted || conflict.remoteDeleted) {
              if (projected(value).length >= C.MAX_HISTORY) throw Error('Você chegou ao limite de 50 registros. Exclua outro mês antes de recuperar esta cópia.');
              value.entries[entry.id] = entry.base ? entryFromRow(entry.base, entry) : { ...entry, deleted: true, dirty: true };
              const fresh = newEntry(freshId(), normal(conflict.local));
              value.entries[fresh.id] = fresh;
            } else {
              entry.record = normal(conflict.local); entry.deleted = false;
              entry.dirty = !entry.base || !sameDesired(entry, entry.base); entry.seq++;
            }
          }
          delete value.conflicts[id]; detectDuplicates(value); return;
        }
        const row = validateRow(conflict.row);
        if (choice === 'cloud') value.entries[id] = entryFromRow(row, entry);
        else if (row.excluido_em && !conflict.localDeleted && conflict.local) {
          if (projected(value).length >= C.MAX_HISTORY) throw Error('Você chegou ao limite de 50 registros. Exclua outro mês antes de recuperar esta cópia.');
          value.entries[id] = entryFromRow(row, entry);
          const fresh = newEntry(freshId(), normal(conflict.local));
          value.entries[fresh.id] = fresh;
        } else {
          entry.record = conflict.local ? normal(conflict.local) : null;
          entry.deleted = Boolean(conflict.localDeleted);
          entry.base = clone(row); entry.dirty = !sameDesired(entry, row); entry.seq++;
        }
        delete value.conflicts[id]; detectDuplicates(value);
      });
    }

    function classify(error) {
      const text = String(error?.message || error || '');
      if (/limite de 50|limit.*50/i.test(text)) return { code: 'limit', text: 'A conta chegou a 50 históricos na nuvem. Suas alterações locais continuam salvas. Exclua registros antigos e sincronize novamente.' };
      if (/jwt|unauthorized|401|session|sessão|autenticad|403/i.test(text)) return { code: 'auth', text: 'Entre novamente para retomar a sincronização. As alterações deste aparelho continuam salvas.' };
      if (/network|fetch|offline|conex|internet|abort|timeout|timed out/i.test(text)) return { code: 'network', text: 'Não foi possível conectar agora. As alterações continuam salvas neste aparelho e aguardam sincronização.' };
      return { code: 'error', text: 'Não foi possível sincronizar. As alterações continuam salvas neste aparelho. ' + clean(text) };
    }

    async function sync() {
      ensureOpen();
      if (flight) return flight;
      if (!connected()) { notify(); return snapshot(); }
      const mine = epoch;
      const current = () => !closed && mine === epoch && connected();
      flight = (async () => {
        syncing = true; runtimeError = ''; runtimeCode = ''; notify();
        let pulled = false, lastFailure = null;
        try {
          if (!current()) return snapshot();
          const rows = await options.transport.list();
          if (!current()) return snapshot();
          if (!Array.isArray(rows)) throw Error('A lista do histórico na nuvem está incompleta.');
          const checked = rows.map(validateRow);
          const seen = new Set();
          for (const row of checked) { if (seen.has(row.id)) throw Error('A leitura da nuvem retornou registros repetidos. Tente novamente.'); seen.add(row.id); }
          await locked(value => {
            for (const row of checked) acceptRow(value, row);
            detectDuplicates(value);
          });
          if (!current()) return snapshot();
          pulled = true;
          const attempted = new Set();
          for (let attempt = 0; attempt < 150 && current(); attempt++) {
            const latest = read();
            if (!latest) throw Error('A fila local não está disponível.');
            const candidates = Object.values(latest.entries)
              .filter(entry => entry.dirty && !conflictsForMonth(latest, entry.month).length)
              .sort((a, b) => Number(b.deleted) - Number(a.deleted) || a.id.localeCompare(b.id));
            const sent = candidates.find(entry => !attempted.has(entry.id + ':' + entry.seq + ':' + (entry.base?.versao || 0)));
            if (!sent) break;
            const ticket = sent.id + ':' + sent.seq + ':' + (sent.base?.versao || 0);
            attempted.add(ticket);
            if (!current()) break;
            let response;
            try {
              response = await options.transport.push({
                p_id: sent.id, p_dados: sent.deleted ? {} : clone(sent.record),
                p_pago: sent.deleted ? false : sent.record.pago,
                p_excluido: sent.deleted, p_versao: sent.base?.versao || 0
              });
            } catch (error) {
              if (!current()) break;
              lastFailure = classify(error);
              if (lastFailure.code === 'limit') continue;
              throw error;
            }
            if (!current()) break;
            if (!object(response) || !['sincronizado', 'conflito', 'excluido'].includes(response.status)) throw Error('A confirmação do servidor não foi reconhecida.');
            const row = validateRow(response.registro);
            if (row.id !== sent.id) throw Error('A confirmação pertence a outro histórico.');
            await locked(value => {
              const entry = value.entries[sent.id];
              if (!entry) return false;
              const observedVersion = Math.max(entry.base?.versao || 0, value.conflicts[sent.id]?.row?.versao || 0);
              // Outra aba pode ter observado uma edição posterior enquanto
              // esta resposta estava em trânsito. Nunca apague esse conflito.
              if (row.versao < observedVersion) return false;
              // Resposta perdida ou duas abas enviando a mesma operação:
              // igualdade de conteúdo é a confirmação, sem repetir a gravação.
              if (sameDesired(sent, row) && (!entry.base || row.versao >= entry.base.versao)) {
                if (entry.seq === sent.seq) value.entries[sent.id] = entryFromRow(row, entry);
                else {
                  entry.base = clone(row);
                  entry.dirty = !sameDesired(entry, row);
                  entry.seq++;
                }
                delete value.conflicts[sent.id];
              } else acceptRow(value, row);
              detectDuplicates(value);
            });
          }
          if (current() && pulled) {
            await locked(value => { value.lastSync = new Date().toISOString(); });
            if (lastFailure) { runtimeCode = lastFailure.code; runtimeError = lastFailure.text; }
          }
        } catch (error) {
          if (!closed && mine === epoch) {
            const failure = classify(error);
            runtimeCode = failure.code; runtimeError = failure.text;
          }
        } finally {
          if (!closed && mine === epoch) { syncing = false; notify(); }
          flight = null;
        }
        return snapshot();
      })();
      return flight;
    }

    function exportRecovery() {
      let envelope = doc, readError = '';
      try { envelope = read() || doc; }
      catch (error) { readError = clean(error.message || error); }
      return {
        app: 'Celestrick', version: '3.4.0', type: 'history-recovery', userId: uid,
        exportedAt: new Date().toISOString(), history: projected(envelope),
        synchronization: envelope ? clone(envelope) : null,
        previousVersionBackup: storage.getItem(backupKey),
        rawSynchronization: storage.getItem(key),
        readError
      };
    }

    function close() {
      closed = true; epoch++;
      if (storageListener && root.removeEventListener) root.removeEventListener('storage', storageListener);
      storageListener = null;
    }

    return { open, snapshot, upsert, setPaid, remove, clear, replace, sync, resolve, exportRecovery, close };
  }

  return { create };
});

