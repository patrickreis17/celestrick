/* Celestrick — leitura local de faturas. Nunca envia o PDF à nuvem. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CelestrickBill = api;
})(typeof window === 'undefined' ? globalThis : window, function(){
  'use strict';
  const BASE = typeof document !== 'undefined' ? new URL('.', document.currentScript.src) : null;
  const normalize = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\u00a0/g,' ').toUpperCase();
  const MONEY = /(?:R\$\s*)?\b(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}\b/g;
  const money = v=>Number(v.replace(/R\$|\s|\./g,'').replace(',','.'));
  const months = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'];
  function dateIso(value) {
    const m = String(value).match(/\b(\d{1,2})[/.\-](\d{1,2})[/.\-](20\d{2})\b/);
    if(!m)return '';
    const d = new Date(Date.UTC(+m[3],+m[2]-1,+m[1]));
    return d.getUTCFullYear()===+m[3]&&d.getUTCMonth()===+m[2]-1&&d.getUTCDate()===+m[1] ? d.toISOString().slice(0,10) : '';
  }
  function monthIso(value) {
    let m=String(value).match(/\b(0?[1-9]|1[0-2])\s*[/.\-]\s*(20\d{2})\b/);
    if(m)return m[2]+'-'+m[1].padStart(2,'0');
    m=normalize(value).match(/\b(JAN\w*|FEV\w*|MAR\w*|ABR\w*|MAI\w*|JUN\w*|JUL\w*|AGO\w*|SET\w*|OUT\w*|NOV\w*|DEZ\w*)\s*[/.\- ]?\s*(20\d{2})\b/);
    return m ? m[2]+'-'+String(months.indexOf(m[1].slice(0,3))+1).padStart(2,'0') : '';
  }
  function extract(text) {
    const lines=normalize(text).split(/\r?\n/).map(l=>l.trim().replace(/\s+/g,' ')).filter(Boolean);
    const fields={}, notes=[];
    const unique=(arr)=>[...new Set(arr.filter(v=>v!==undefined&&v!==null&&v!==''))];
    function pick(key, candidates) {
      const values=unique(candidates); if(values.length===1) fields[key]=String(values[0]).replace('.',',');
      else if(values.length>1)notes.push('Mais de um valor encontrado para '+({mes:'referência',vencimento:'vencimento',vTot:'total',kwhTot:'consumo',cosip:'COSIP',band:'bandeira',outros:'outros valores'}[key]||key)+'. Confira manualmente.');
    }
    function contexts(re, parse, allowNext=true) {
      const found=[];
      lines.forEach((l,i)=>{
        const m=re.exec(l); if(!m)return;
        const after=l.slice(m.index+m[0].length).trim();
        const value=parse(after);
        if(value!==undefined&&value!==null&&value!=='')found.push(value);
        else if(allowNext && lines[i+1] && !/[A-Z]{3}/.test(lines[i+1].replace(/R\$/g,''))){const next=parse(lines[i+1]);if(next!==undefined&&next!==null&&next!=='')found.push(next);}
      });
      return found;
    }
    const monies=s=>[...s.matchAll(MONEY)].map(m=>money(m[0])).filter(v=>Number.isFinite(v)&&v>=0&&v<=1000000);
    const singleMoney=s=>{const v=monies(s);return v.length===1?v[0]:undefined;};
    const lastMoney=s=>{const v=monies(s);return v.length?v[v.length-1]:undefined;};
    pick('vTot',contexts(/\b(?:VALOR TOTAL(?: DA (?:FATURA|CONTA|NOTA))?|TOTAL A PAGAR|TOTAL DA (?:FATURA|CONTA)|VALOR A PAGAR)\b\s*[:\-]?/,singleMoney));
    pick('vencimento',contexts(/\b(?:DATA (?:DE )?)?VENCIMENTO\b\s*[:\-]?/,dateIso));
    pick('mes',contexts(/\b(?:MES (?:DE )?REFERENCIA|REFERENCIA(?: DA FATURA)?|MES\/ANO)\b\s*[:\-]?/,monthIso));
    // Common invoices have "REFERENCIA VENCIMENTO TOTAL A PAGAR" header, then one line of values.
    lines.forEach((l,i)=>{
      if(/REFERENCIA/.test(l)&&/VENCIMENTO/.test(l)&&/TOTAL|VALOR/.test(l)&&lines[i+1]){
        const row=lines[i+1];const v=singleMoney(row),d=dateIso(row);
        const remainder=row.replace(/\b\d{1,2}[/.\-]\d{1,2}[/.\-]20\d{2}\b/g,'');
        const m=monthIso(remainder);
        if(!fields.vTot&&v!==undefined)fields.vTot=String(v).replace('.',',');
        if(!fields.vencimento&&d)fields.vencimento=d;
        if(!fields.mes&&m)fields.mes=m;
      }
    });
    pick('kwhTot',contexts(/\b(?:CONSUMO (?:TOTAL(?: DA FATURA)?|FATURADO|DO MES|EM KWH)|TOTAL (?:DE )?CONSUMO|KWH FATURADO)\b\s*(?:\(KWH\))?\s*[:\-]?/,s=>{
      const m=s.match(/^\s*(\d+(?:[.,]\d+)?)\s*(?:KWH\b|$)/)||s.match(/\bKWH\s*[:\-]?\s*(\d+(?:[.,]\d+)?)/);
      if(!m)return;const v=Number(m[1].replace(/\.(?=\d{3}\b)/g,'').replace(',','.'));return v>0&&v<=1000000?v:undefined;
    }));
    if(!fields.kwhTot) pick('kwhTot',contexts(/^\s*CONSUMO\s*(?:\(KWH\)|KWH)\s*[:\-]?/,s=>{const m=s.match(/^\s*(\d+(?:,\d+)?)\s*$/);return m?Number(m[1].replace(',','.')):undefined;}));
    // Taxa only on explicitly labelled lines; the last monetary amount is usually line total.
    pick('cosip',contexts(/\b(?:COSIP|CIP\b|CONTRIBUICAO (?:DE |PARA )?ILUMINACAO PUBLICA|ILUMINACAO PUBLICA)\b/,lastMoney,false));
    pick('band',contexts(/\b(?:ADICIONAL (?:DE )?BANDEIRA(?: TARIFARIA)?|BANDEIRA TARIFARIA(?:\s+(?:AMARELA|VERMELHA)(?:\s+PATAMAR\s+[12])?)?)\b/,lastMoney,false));
    // Avoid guessing other charges or using readings from the utility's shared meter.
    if(!fields.mes)notes.push('Mês de referência não identificado.');
    if(!fields.kwhTot)notes.push('Consumo total não identificado.');
    if(!fields.vTot)notes.push('Valor total não identificado.');
    if(!fields.cosip||!fields.band)notes.push('Confira as taxas não identificadas; deixe zero somente se não houver cobrança.');
    return {fields,notes};
  }
  function groupText(items) {
    const rows=[];
    for(const item of items){if(!item.str||!item.transform)continue;const y=item.transform[5],x=item.transform[4];let row=rows.find(r=>Math.abs(r.y-y)<3);if(!row){row={y,parts:[]};rows.push(row);}row.parts.push({x,s:item.str});}
    return rows.sort((a,b)=>b.y-a.y).map(r=>r.parts.sort((a,b)=>a.x-b.x).map(p=>p.s).join(' ')).join('\n');
  }
  let ocrLoaded;
  function loadOCR(){
    if(window.Tesseract)return Promise.resolve(window.Tesseract);
    if(!ocrLoaded)ocrLoaded=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=new URL('vendor/ocr/tesseract.min.js?v=3.5.0',BASE);s.onload=()=>resolve(window.Tesseract);s.onerror=()=>{ocrLoaded=null;reject(Error('Não foi possível carregar o reconhecimento de imagens.'));};document.head.appendChild(s);});
    return ocrLoaded;
  }
  async function read(file, onProgress=()=>{}){
    if(!file||file.size>20*1024*1024)throw Error('Selecione um PDF de até 20 MB.');
    if(await file.slice(0,5).text()!=='%PDF-')throw Error('Selecione um arquivo PDF válido.');
    const lib=await import(new URL('vendor/pdfjs/pdf.min.mjs?v=3.5.0',BASE).href);
    lib.GlobalWorkerOptions.workerSrc=new URL('vendor/pdfjs/pdf.worker.min.mjs?v=3.5.0',BASE).href;
    const path=name=>new URL('vendor/pdfjs/'+name+'/',BASE).href;
    const task=lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),cMapUrl:path('cmaps'),cMapPacked:true,standardFontDataUrl:path('standard_fonts'),wasmUrl:path('wasm'),isEvalSupported:false,enableXfa:false});
    let worker=null,pdf;
    try{
      pdf=await task.promise;
      const max=Math.min(pdf.numPages,5);
      let texts=[], usedOCR=false;
      for(let pageNo=1;pageNo<=max;pageNo++){
        onProgress('Lendo página '+pageNo+' de '+max+'…');
        const page=await pdf.getPage(pageNo);
        const content=await page.getTextContent();
        let txt=groupText(content.items);
        if(txt.replace(/\s/g,'').length<40){
          usedOCR=true;
          if(!worker){onProgress('Preparando leitura de imagem…');const T=await loadOCR();worker=await T.createWorker('eng',1,{workerPath:new URL('vendor/ocr/worker.min.js',BASE).href,corePath:new URL('vendor/ocr/tesseract-core-lstm.js',BASE).href,langPath:new URL('vendor/ocr/',BASE).href,gzip:true,workerBlobURL:false,cacheMethod:'none',logger:m=>{if(m.status==='recognizing text')onProgress('Reconhecendo imagem · '+Math.round(m.progress*100)+'%');}});}
          const original=page.getViewport({scale:1});
          const scale=Math.min(2.5,2200/Math.max(original.width,original.height));
          const viewport=page.getViewport({scale});
          const canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
          await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
          const res=await worker.recognize(canvas);
          txt=res.data.text;canvas.width=canvas.height=1;
        }
        texts.push(txt);page.cleanup();
      }
      const result=extract(texts.join('\n'));
      if(usedOCR)result.notes.unshift('Leitura de imagem aproximada (OCR): confira todos os números antes de usar.');
      if(pdf.numPages>max)result.notes.push('Foram analisadas as primeiras cinco páginas.');
      return {...result,usedOCR};
    } finally {if(worker)await worker.terminate().catch(()=>{});await task.destroy().catch(()=>{});}
  }
  return Object.freeze({extract, groupText, read});
});
