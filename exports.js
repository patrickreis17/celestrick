/* Celestrick 3.2 — recibos e exportação, gerados somente no aparelho. */
(function (root) {
  'use strict';

  const COLORS = Object.freeze({ navy: '#142237', muted: '#62718A', yellow: '#F6C445', blue: '#4B8DFF', bg: '#EEF2F7', white: '#FFFFFF', line: '#E5EAF1', green: '#128161', paleGreen: '#E8F5EF', amber: '#8E5C06', paleAmber: '#FFF4D6' });
  const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
  const tariff = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  const fixed = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });

  function core() {
    if (!root.CelestrickCore) throw Error('Não foi possível preparar a exportação. Atualize a página.');
    return root.CelestrickCore;
  }

  function resultFor(record) {
    if (!record || typeof record !== 'object') throw Error('Escolha um registro válido para compartilhar.');
    const api = core();
    const names = { nomeMe: api.cleanName(record.nomeMe), nomeBro: api.cleanName(record.nomeBro) };
    if (!api.hasNames(names)) throw Error('Este registro antigo ainda não tem os nomes das duas pessoas. Abra o mês, informe os nomes e salve antes de exportar.');
    const result = api.calculate(api.draftFromRecord(record), names);
    if (!result.ok) throw Error('Revise este registro antes de exportar: ' + result.errors[0]);
    return result;
  }

  function dateLabel(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return '';
    const [year, month, day] = value.split('-');
    return day + '/' + month + '/' + year;
  }

  function roundedRect(ctx, x, y, width, height, radius, fill) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + width - r, y); ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r); ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height); ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
  }

  function font(ctx, size, weight = 400) { ctx.font = weight + ' ' + size + 'px Arial, sans-serif'; }
  function fitFont(ctx, text, size, maxWidth, weight = 400, minSize = 16) {
    let fit = size; font(ctx, fit, weight);
    while (ctx.measureText(text).width > maxWidth && fit > minSize) { fit -= 1; font(ctx, fit, weight); }
    return fit;
  }
  function text(ctx, value, x, y, size, color = COLORS.navy, weight = 400, align = 'left', maxWidth = 920) {
    const label = String(value);
    ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
    fitFont(ctx, label, size, maxWidth, weight);
    ctx.fillText(label, x, y, maxWidth);
  }
  function wrap(ctx, value, maxWidth, size, weight = 400) {
    font(ctx, size, weight);
    const lines = [];
    let line = '';
    for (const word of String(value).split(/\s+/)) {
      const proposed = line ? line + ' ' + word : word;
      if (ctx.measureText(proposed).width <= maxWidth) { line = proposed; continue; }
      if (line) { lines.push(line); line = ''; }
      for (const char of Array.from(word)) {
        if (line && ctx.measureText(line + char).width > maxWidth) { lines.push(line); line = char; }
        else line += char;
      }
    }
    if (line || !lines.length) lines.push(line);
    return lines;
  }
  function rule(ctx, y, left = 84, right = 996) { ctx.fillStyle = COLORS.line; ctx.fillRect(left, y, right - left, 2); }
  function row(ctx, label, value, y) {
    text(ctx, label, 84, y, 26, COLORS.muted, 400, 'left', 490);
    text(ctx, value, 996, y, 28, COLORS.navy, 600, 'right', 395);
  }

  async function receiptFile(record) {
    const api = core(), result = resultFor(record);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Seu navegador não conseguiu gerar a imagem. Tente abrir no Chrome ou Safari.');
    const persons = [result.me, result.bro].map(person => ({ ...person, nameLines: wrap(ctx, person.name, 890, 34, 700) }));
    const cardHeight = person => 354 + Math.max(0, person.nameLines.length - 1) * 42;
    const firstY = 668;
    const secondY = firstY + cardHeight(persons[0]) + 22;
    const statusY = secondY + cardHeight(persons[1]) + 24;
    canvas.width = 1080;
    canvas.height = statusY + 250;
    ctx.fillStyle = COLORS.bg; ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Identidade vetorial: não faz requisições externas nem inclui dados privados no logo.
    ctx.fillStyle = COLORS.navy; ctx.fillRect(0, 0, canvas.width, 260);
    ctx.fillStyle = COLORS.yellow; ctx.beginPath();
    [[115,40],[67,106],[96,106],[85,151],[142,81],[111,81]].forEach(([x,y], index) => index ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = COLORS.blue; ctx.beginPath(); ctx.arc(153,51,8,0,Math.PI*2); ctx.fill();
    text(ctx, 'Celestrick', 183, 100, 55, COLORS.white, 700);
    text(ctx, 'SUA ENERGIA. SEU CONTROLE.', 185, 142, 20, '#AFC0D8', 600);
    text(ctx, 'RESUMO DE DIVISÃO', 64, 207, 18, '#AFC0D8', 700);
    text(ctx, api.monthName(result.mes).toLocaleUpperCase('pt-BR'), 64, 243, 31, COLORS.yellow, 700);

    roundedRect(ctx, 40, 282, 1000, 362, 24, COLORS.white);
    text(ctx, 'TOTAL DA CONTA', 84, 331, 22, COLORS.muted, 600);
    text(ctx, api.money.format(result.total), 84, 403, 64, COLORS.navy, 700);
    rule(ctx, 427);
    row(ctx, 'Consumo total da fatura', number.format(result.kwhTot) + ' kWh', 472);
    row(ctx, 'Leitura anterior → atual', number.format(result.value.ant) + ' → ' + number.format(result.value.atu) + ' kWh', 516);
    row(ctx, 'Valor de energia por kWh', 'R$ ' + tariff.format(result.tarifa), 560);
    row(ctx, 'Energia, sem os adicionais abaixo', api.money.format(result.energia), 604);

    function personCard(person, index, y) {
      const color = index ? COLORS.yellow : COLORS.blue;
      const height = cardHeight(person);
      roundedRect(ctx, 40, y, 1000, height, 24, COLORS.white);
      roundedRect(ctx, 60, y + 30, 6, height - 60, 3, color);
      let baseline = y + 54;
      person.nameLines.forEach(line => { text(ctx, line, 84, baseline, 34, COLORS.navy, 700); baseline += 42; });
      text(ctx, api.money.format(person.total), 84, baseline + 16, 49, COLORS.navy, 700);
      const rowY = baseline + 67;
      row(ctx, 'Consumo', number.format(person.kwh) + ' kWh', rowY);
      row(ctx, 'Energia', api.money.format(person.energia), rowY + 40);
      row(ctx, 'COSIP · metade', api.money.format(person.cosip), rowY + 80);
      row(ctx, result.mode === 'prop' ? 'Bandeira · proporcional ao consumo' : 'Bandeira · metade', api.money.format(person.band), rowY + 120);
      row(ctx, 'Outros valores · metade', api.money.format(person.outros), rowY + 160);
    }
    personCard(persons[0], 0, firstY);
    personCard(persons[1], 1, secondY);

    roundedRect(ctx, 40, statusY, 1000, 110, 22, record.pago ? COLORS.paleGreen : COLORS.paleAmber);
    text(ctx, 'REPASSE DA OUTRA PARTE', 84, statusY + 37, 20, record.pago ? COLORS.green : COLORS.amber, 700);
    text(ctx, record.pago ? 'Marcado como pago' : 'Em aberto', 84, statusY + 77, 30, record.pago ? COLORS.green : COLORS.amber, 700, 'left', 500);
    const due = dateLabel(record.vencimento);
    if (due) text(ctx, 'Vencimento: ' + due, 996, statusY + 77, 24, record.pago ? COLORS.green : COLORS.amber, 500, 'right', 390);
    text(ctx, 'Resumo de divisão · não comprova pagamento à distribuidora', 540, statusY + 167, 23, COLORS.muted, 400, 'center', 980);
    text(ctx, 'Os valores e o status foram registrados pelo usuário.', 540, statusY + 201, 21, COLORS.muted, 400, 'center');

    const blob = await new Promise((resolve, reject) => {
      try { canvas.toBlob(value => value ? resolve(value) : reject(Error('Não foi possível criar a imagem do resumo.')), 'image/png'); }
      catch { reject(Error('Não foi possível criar a imagem do resumo.')); }
    });
    return new File([blob], 'Celestrick-' + result.mes + '.png', { type: 'image/png', lastModified: Date.now() });
  }

  function download(file) {
    if (!(file instanceof Blob)) throw Error('O arquivo para download não é válido.');
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = file.name || 'Celestrick'; anchor.style.display = 'none';
    document.body.appendChild(anchor);
    try { anchor.click(); } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
  }

  async function shareFile(file) {
    if (!(file instanceof File)) throw Error('O arquivo para compartilhar não é válido.');
    const nav = root.navigator;
    let nativeShare = false;
    try { nativeShare = typeof nav?.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] }); } catch { /* Download disponível mesmo sem compartilhamento nativo. */ }
    if (nativeShare) {
      try { await nav.share({ files: [file], title: 'Celestrick · resumo' }); return 'shared'; }
      catch (error) { if (error?.name === 'AbortError') return 'cancelled'; }
    }
    download(file);
    return 'downloaded';
  }

  function csvCell(value) {
    let content = String(value ?? '');
    // Aspas CSV preservam delimitadores; apóstrofo impede execução de fórmulas.
    if (/^[\s\uFEFF]*[=+\-@]/u.test(content) || /^[ \uFEFF]*[\t\r\n]/u.test(content)) content = "'" + content;
    return '"' + content.replace(/"/g, '""') + '"';
  }

  function csvFile(records) {
    if (!Array.isArray(records) || !records.length) throw Error('Salve pelo menos um mês para exportar o histórico.');
    const api = core();
    const header = ['Mês', 'Pessoa do medidor', 'Outra pessoa', 'Leitura anterior (kWh)', 'Leitura atual (kWh)', 'Consumo total (kWh)', 'Valor total (R$)', 'Energia (R$)', 'COSIP (R$)', 'Bandeira (R$)', 'Outros (R$)', 'Energia por kWh (R$)', 'Divisão da bandeira', 'Consumo pessoa do medidor (kWh)', 'Valor pessoa do medidor (R$)', 'Consumo outra pessoa (kWh)', 'Valor outra pessoa (R$)', 'Status do repasse', 'Vencimento', 'Último salvamento'];
    const lines = [header.map(csvCell).join(';')];
    [...records].sort((a,b) => String(a.id).localeCompare(String(b.id))).forEach(record => {
      const r = resultFor(record);
      const date = record.salvoEm ? new Date(record.salvoEm) : null;
      const saved = date && Number.isFinite(date.getTime()) ? date.toISOString() : '';
      const values = [r.mes, r.me.name, r.bro.name, number.format(r.value.ant), number.format(r.value.atu), number.format(r.kwhTot), fixed.format(r.total), fixed.format(r.energia), fixed.format(r.value.cosip), fixed.format(r.value.band), fixed.format(r.value.outros), tariff.format(r.tarifa), r.mode === 'prop' ? 'Proporcional ao consumo' : 'Metade para cada pessoa', number.format(r.me.kwh), fixed.format(r.me.total), number.format(r.bro.kwh), fixed.format(r.bro.total), record.pago ? 'Pago (registro manual)' : 'Em aberto', dateLabel(record.vencimento), saved];
      lines.push(values.map(csvCell).join(';'));
    });
    return new File(['\uFEFF' + lines.join('\r\n') + '\r\n'], 'Celestrick-historico-' + api.today() + '.csv', { type: 'text/csv;charset=utf-8', lastModified: Date.now() });
  }

  root.CelestrickExports = Object.freeze({ receiptFile, shareFile, download, csvFile });
})(typeof window === 'undefined' ? globalThis : window);
