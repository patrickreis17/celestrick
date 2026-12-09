/* Celestrick 3.2 — cálculos e armazenamento local. Sem credenciais privadas. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CelestrickCore = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';
  const MAX_HISTORY = 50;
  const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
  const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  function parse(value, optional = false) {
    if (typeof value === 'number') return Number.isFinite(value) && Math.abs(value) <= 1e12 ? value : NaN;
    let input = String(value ?? '').trim().replace(/R\$|\s/g, '');
    if (!input) return optional ? 0 : NaN;
    if (input.includes(',')) input = input.replace(/\./g, '').replace(',', '.');
    if (!/^-?\d+(\.\d+)?$/.test(input)) return NaN;
    const number = Number(input);
    return Number.isFinite(number) && Math.abs(number) <= 1e12 ? number : NaN;
  }
  const cents = value => Math.round((Number(value) + Number.EPSILON) * 100);
  const currentMonth = (date = new Date()) => date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
  const today = () => { const date = new Date(); return currentMonth(date) + '-' + String(date.getDate()).padStart(2, '0'); };
  function monthName(id, short = false) {
    if (!monthPattern.test(String(id))) return 'Mês não informado';
    const [year, month] = id.split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleDateString('pt-BR', short ? { month: 'short' } : { month: 'long', year: 'numeric' }).replace('.', '');
  }
  function shiftMonth(id, amount) {
    const [year, month] = id.split('-').map(Number);
    return currentMonth(new Date(year, month - 1 + amount, 1));
  }
  const cleanName = value => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const hasNames = cfg => !!(cleanName(cfg?.nomeMe) && cleanName(cfg?.nomeBro));
  const localNumber = value => value == null || !Number.isFinite(Number(value)) ? '' : String(value).replace('.', ',');
  function calculate(raw, cfg) {
    const errors = [];
    if (!hasNames(cfg)) errors.push('Informe os nomes das duas pessoas antes de calcular.');
    const value = {};
    for (const key of ['ant', 'atu', 'kwhTot', 'vTot', 'cosip', 'band', 'outros']) value[key] = parse(raw[key], ['cosip', 'band', 'outros'].includes(key));
    if (!monthPattern.test(String(raw.mes ?? ''))) errors.push('Escolha o mês de referência.');
    if (!Number.isFinite(value.ant) || !Number.isFinite(value.atu) || value.ant < 0 || value.atu < 0) errors.push('Preencha as leituras anterior e atual com números positivos ou zero.');
    else if (value.atu < value.ant) errors.push('A leitura atual não pode ser menor que a anterior. Confira os números do medidor.');
    if (!Number.isFinite(value.kwhTot) || value.kwhTot <= 0) errors.push('Informe o consumo total da fatura, em kWh, maior que zero.');
    if (!Number.isFinite(value.vTot) || value.vTot < 0) errors.push('Informe o valor total da conta.');
    if (['cosip', 'band', 'outros'].some(key => !Number.isFinite(value[key]) || value[key] < 0)) errors.push('COSIP, bandeira e outros valores precisam ser zero ou positivos.');
    if (errors.length) return { ok: false, errors };
    const consumed = Math.round((value.atu - value.ant) * 1e6) / 1e6;
    if (consumed > value.kwhTot + 1e-6) errors.push('O consumo deste medidor ultrapassou o consumo total da fatura. Confira as leituras e o total em kWh.');
    const total = cents(value.vTot);
    const cosip = cents(value.cosip), band = cents(value.band), other = cents(value.outros);
    const energy = total - cosip - band - other;
    if (energy < 0) errors.push('COSIP, bandeira e outros valores somados ultrapassam o total da conta.');
    if (errors.length) return { ok: false, errors };
    const proportion = Math.min(1, consumed / value.kwhTot);
    const mode = raw.bandMode === 'prop' ? 'prop' : 'meio';
    const split = (amount, share) => { const first = Math.round(amount * share); return [first / 100, (amount - first) / 100]; };
    const e = split(energy, proportion), c = split(cosip, .5), b = split(band, mode === 'prop' ? proportion : .5), o = split(other, .5);
    const person = (index, kwh, name) => ({ name: cleanName(name), kwh, energia: e[index], cosip: c[index], band: b[index], outros: o[index], total: (cents(e[index]) + cents(c[index]) + cents(b[index]) + cents(o[index])) / 100 });
    return { ok: true, errors: [], value, mode, mes: raw.mes, vencimento: /^\d{4}-\d{2}-\d{2}$/.test(raw.vencimento || '') ? raw.vencimento : '', total: total / 100, energia: energy / 100, tarifa: energy / 100 / value.kwhTot, kwhTot: value.kwhTot, me: person(0, consumed, cfg.nomeMe), bro: person(1, Math.round((value.kwhTot - consumed) * 1e6) / 1e6, cfg.nomeBro) };
  }
  function recordFromResult(result, previous = null) {
    if (!result?.ok) throw Error('Faça o cálculo antes de salvar.');
    const v = result.value;
    return { id: result.mes, mes: result.mes, leituraAnterior: v.ant, leituraAtual: v.atu, kwhTotal: result.kwhTot, valorTotal: result.total, cosip: v.cosip, bandeira: v.band, outros: v.outros, bandMode: result.mode, tarifa: result.tarifa, meuKwh: result.me.kwh, meuValor: result.me.total, irmaoKwh: result.bro.kwh, irmaoValor: result.bro.total, nomeMe: result.me.name, nomeBro: result.bro.name, pago: !!previous?.pago, vencimento: result.vencimento, salvoEm: new Date().toISOString(), schemaVersion: 2 };
  }
  function draftFromRecord(record) {
    return { mes: record.id, ant: localNumber(record.leituraAnterior), atu: localNumber(record.leituraAtual), kwhTot: localNumber(record.kwhTotal), vTot: localNumber(record.valorTotal), cosip: localNumber(record.cosip), band: localNumber(record.bandeira), outros: localNumber(record.outros), bandMode: record.bandMode || 'meio', vencimento: record.vencimento || '' };
  }
  function normalizeHistory(list, cfg = {}) {
    if (!Array.isArray(list)) throw Error('O histórico salvo não está no formato esperado. Exporte uma cópia antes de continuar.');
    const ids = new Set();
    return list.map(record => {
      const id = String(record?.id || record?.mes || '');
      if (!record || !monthPattern.test(id) || ids.has(id)) throw Error('Existem registros inválidos ou duplicados no histórico. Os dados originais foram preservados.');
      ids.add(id);
      for (const key of ['leituraAnterior', 'leituraAtual', 'kwhTotal', 'valorTotal', 'meuKwh', 'meuValor', 'irmaoKwh', 'irmaoValor']) {
        if (!Number.isFinite(record[key]) || record[key] < 0) throw Error('Um registro do histórico precisa ser revisado. Os dados originais foram preservados.');
      }
      return { ...record, id, mes: id, nomeMe: cleanName(record.nomeMe || cfg.nomeMe), nomeBro: cleanName(record.nomeBro || cfg.nomeBro), pago: record.pago === true, bandMode: record.bandMode === 'prop' ? 'prop' : 'meio' };
    }).sort((a, b) => b.id.localeCompare(a.id));
  }
  function canSave(history, id) { return history.some(row => row.id === id) || history.length < MAX_HISTORY; }
  function upsert(history, record) {
    if (!canSave(history, record.id)) throw Error('Você chegou ao limite de 50 registros. Exclua um mês antigo para salvar outro.');
    return [...history.filter(row => row.id !== record.id), record].sort((a, b) => b.id.localeCompare(a.id));
  }
  function series(history, count = 6, end = currentMonth()) {
    const byMonth = new Map(history.map(row => [row.id, row]));
    return Array.from({ length: count }, (_, index) => {
      const id = shiftMonth(end, index - count + 1), row = byMonth.get(id);
      return { id, label: monthName(id, true), exists: !!row, kwh: row?.meuKwh || 0, totalKwh: row?.kwhTotal || 0, value: row?.meuValor || 0, total: row?.valorTotal || 0, row: row || null };
    });
  }
  function estimateAppliance(raw) {
    const name = cleanName(raw.name);
    const mode = raw.mode === 'label' ? 'label' : 'power';
    const tariff = parse(raw.tariff);
    if (!name) throw Error('Digite o nome do aparelho.');
    if (!Number.isFinite(tariff) || tariff < 0) throw Error('Informe uma tarifa válida para a estimativa.');
    let kwh;
    if (mode === 'label') {
      kwh = parse(raw.labelKwh);
      if (!Number.isFinite(kwh) || kwh < 0) throw Error('Informe o consumo mensal em kWh da etiqueta.');
    } else {
      const watts = parse(raw.watts), hours = parse(raw.hours), days = parse(raw.days);
      if (!Number.isFinite(watts) || watts <= 0 || !Number.isFinite(hours) || hours < 0 || hours > 24 || !Number.isFinite(days) || days <= 0 || days > 31) throw Error('Confira a potência, as horas por dia (até 24) e os dias de uso (de 1 a 31).');
      kwh = watts * hours * days / 1000;
    }
    return { id: globalThis.crypto?.randomUUID?.() || 'ap-' + Date.now(), name, mode, kwh, cost: cents(kwh * tariff) / 100, tariff, watts: parse(raw.watts, true), hours: parse(raw.hours, true), days: parse(raw.days, true) };
  }
  function forecast(raw) {
    const elapsed = parse(raw.elapsed), days = parse(raw.days), consumed = parse(raw.consumed), tariff = parse(raw.tariff), fees = parse(raw.fees, true);
    if (![elapsed, days, consumed, tariff, fees].every(Number.isFinite) || elapsed < 1 || days < elapsed || days > 62 || consumed < 0 || tariff < 0 || fees < 0) throw Error('Confira os valores. Os dias decorridos precisam estar entre 1 e o total de dias do ciclo (até 62).');
    const kwh = consumed / elapsed * days;
    return { kwh, cost: cents(kwh * tariff + fees) / 100 };
  }
  function readJson(storage, key, fallback) {
    const raw = storage.getItem(key);
    if (raw == null) return fallback;
    try { return JSON.parse(raw); } catch { throw Error('Não foi possível ler os dados salvos neste aparelho. Os arquivos originais não foram apagados.'); }
  }
  function writeJson(storage, key, value) {
    try { storage.setItem(key, JSON.stringify(value)); }
    catch { throw Error('Não foi possível salvar neste aparelho. Verifique o espaço disponível e as permissões do navegador.'); }
  }
  return { MAX_HISTORY, money, decimal, esc, parse, cents, currentMonth, today, monthName, shiftMonth, cleanName, hasNames, localNumber, calculate, recordFromResult, draftFromRecord, normalizeHistory, canSave, upsert, series, estimateAppliance, forecast, readJson, writeJson };
});
