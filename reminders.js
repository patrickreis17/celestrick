/* Lembretes de repasses. Preferência local por conta; Web Push quando configurado. */
(() => {
  'use strict';
  const zone='America/Sao_Paulo';
  const key=uid=>'user:'+uid+':celestrick.reminders';
  const read=uid=>{try{const x=JSON.parse(localStorage.getItem(key(uid))||'{}'); return {enabled:x.enabled===true,day:Math.max(1,Math.min(31,Number(x.day)||10)),time:/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time||'')?x.time:'09:00',push:x.push===true};}catch{return {enabled:false,day:10,time:'09:00',push:false};}};
  const write=(uid,x)=>localStorage.setItem(key(uid),JSON.stringify(x));
  function clock(now=new Date()){
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));
    return {date:parts.year+'-'+parts.month+'-'+parts.day,month:parts.year+'-'+parts.month,day:Number(parts.day),last:new Date(Date.UTC(Number(parts.year),Number(parts.month),0)).getUTCDate(),time:parts.hour+':'+parts.minute};
  }
  function due(rows,pref,now=new Date()){
    const c=clock(now);
    if(!pref.enabled||c.time<pref.time)return [];
    return rows.filter(r=>!r.pago&&/^\d{4}-(0[1-9]|1[0-2])$/.test(r.id)&&(r.id<c.month||(r.id===c.month&&c.day>=Math.min(pref.day,c.last))));
  }
  const supported=()=>typeof Notification!=='undefined';
  function decodeBase64(s){const b=atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4));return Uint8Array.from(b,c=>c.charCodeAt(0));}
  async function getRegistration(){if(!('serviceWorker' in navigator))return null;return navigator.serviceWorker.getRegistration();}
  async function disconnect(uid,client){
    if(!uid)return;
    try{
      const reg=await getRegistration(),sub=await reg?.pushManager?.getSubscription();
      if(sub){
        // Unsubscribing invalidates the endpoint even when signed-out or offline.
        await sub.unsubscribe().catch(()=>{});
        if(client)await client.from('celestrick_push_subscriptions').delete().eq('user_id',uid).eq('endpoint',sub.endpoint);
      }
    }catch{}
    const pref=read(uid);pref.push=false;try{write(uid,pref);}catch{}
  }
  async function enable(uid,day,time,client){
    if(!Number.isInteger(day)||day<1||day>31||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error('Escolha um dia de 1 a 31 e um horário válido.');
    // Native prompt only from the user's explicit Save/Allow action.
    const permission=supported()?(Notification.permission==='default'?await Notification.requestPermission():Notification.permission):'unsupported';
    const wasPush=read(uid).push;
    const pref={enabled:true,day,time,push:false};
    write(uid,pref);
    const vapid=window.CELESTRICK_CONFIG.pushPublicKey;
    if(permission==='granted'&&vapid&&client){
      try{
        const reg=await getRegistration();
        if(!reg?.active||!reg.pushManager)throw Error('Instale o app ou use um navegador compatível.');
        let sub=await reg.pushManager.getSubscription();
        if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decodeBase64(vapid)});
        const json=sub.toJSON();
        const {error}=await client.rpc('salvar_lembrete_push',{p_endpoint:sub.endpoint,p_p256dh:json.keys.p256dh,p_auth:json.keys.auth,p_dia:day,p_hora:time});
        if(error)throw error;
        pref.push=true;write(uid,pref);
        return {pref,message:'Lembretes ativados, inclusive com o aplicativo fechado em navegadores compatíveis.'};
      }catch(err){
        await disconnect(uid,client);write(uid,pref);
        return {pref,message:'Preferência salva. O envio com o app fechado ainda não foi ativado neste aparelho.'};
      }
    }
    if(wasPush){await disconnect(uid,client);write(uid,pref);}
    if(permission==='granted')return {pref,message:'Lembretes ativados enquanto o app estiver aberto. O envio com o app fechado ainda não está configurado.'};
    return {pref,message:'Preferência salva. Autorize notificações nas configurações do navegador para recebê-las. O aviso no topo continuará disponível.'};
  }
  async function check(uid,rows,registration,notify){
    const pref=read(uid),pending=due(rows,pref);
    if(!pending.length||pref.push||!supported()||Notification.permission!=='granted')return;
    const daily=key(uid)+':last',today=clock().date;
    const send=async()=>{
      if(localStorage.getItem(daily)===today)return;
      const body=pending.length===1?'Há um repasse de energia aguardando pagamento.':'Há '+pending.length+' repasses de energia aguardando pagamento.';
      const options={body,tag:'celestrick-pagamento-pendente',icon:'icon-192.webp',badge:'icon-192.webp',data:{path:'?lembrete=pendente'}};
      try{
        const reg=registration?.active?registration:await getRegistration();
        if(reg?.active&&reg.showNotification)await reg.showNotification('Pagamento pendente',options);
        else {const n=new Notification('Pagamento pendente',options);n.onclick=()=>{window.focus();notify?.();n.close();};}
        localStorage.setItem(daily,today);
      }catch{}
    };
    if(navigator.locks?.request)await navigator.locks.request(daily,send);else await send();
  }
  window.CelestrickReminders=Object.freeze({read,write,due,clock,enable,disconnect,check,supported});
})();
