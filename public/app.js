const form=document.querySelector('#download-form');
const urlInput=document.querySelector('#video-url');
const analyzeBtn=document.querySelector('#analyze-btn');
const downloadBtn=document.querySelector('#download-btn');
const statusEl=document.querySelector('#status');
const resultEl=document.querySelector('#result');
const qualitySummaryEl=document.querySelector('#quality-summary');
const hdDownloadBtn=document.querySelector('#download-hd-btn');
let currentInfo=null;
let rewardId=null;
let hdUnlocked=false;
let rewardPolling=false;
window.currentPreparedDownloadId=null;
function status(message,error=false){statusEl.textContent=message;statusEl.classList.toggle('error',error)}
function bitrateLabel(format){
  if(!format?.bitrate)return '';
  const mbps=format.bitrate/1000;
  return mbps>=1?(mbps.toFixed(1)+' Mbps'):(Math.round(format.bitrate)+' kbps');
}
function renderQualitySummary(){
  const options=currentInfo?.qualityOptions||{};
  const best=options.premium||options.free;
  qualitySummaryEl.replaceChildren();
  const label=document.createElement('strong');
  label.textContent=best?.quality||'Calidad original';
  qualitySummaryEl.append(label);
}
function updateQualityControls(){
  const premium=currentInfo?.qualityOptions?.premium;
  const hasHd=Boolean(premium&&Number(premium.resolution)>=1080);
  hdDownloadBtn.hidden=!hasHd;
  downloadBtn.hidden=hasHd;
  downloadBtn.textContent='Descargar ↓';
  hdDownloadBtn.textContent=hdUnlocked?'Descargar HD ↓':'Descargar HD 👑';
  hdDownloadBtn.setAttribute('aria-label',hdUnlocked?'Descargar en calidad HD':'Ver anuncio para descargar en calidad HD');
}
form.addEventListener('submit',async event=>{
  event.preventDefault();currentInfo=null;rewardId=null;hdUnlocked=false;window.currentPreparedDownloadId=null;resultEl.hidden=true;
  analyzeBtn.disabled=true;analyzeBtn.textContent='Analizando…';status('Estamos comprobando el enlace público de TikTok…');
  try{
    const response=await fetch('/api/info',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:urlInput.value.trim()})});
    const data=await response.json();if(!response.ok)throw new Error(data.error||'No se pudo analizar el video.');
    currentInfo=data;
        document.querySelector('#video-title').textContent=data.title;
    document.querySelector('#video-author').textContent=data.uploader||'TikTok';
    const thumb=document.querySelector('#thumbnail');if(data.thumbnail){thumb.src=data.thumbnail;thumb.hidden=false}else{thumb.hidden=true}
    renderQualitySummary();
    resultEl.hidden=false;updateQualityControls();status('Video encontrado. Elige Descargar o Descargar HD.');
  }catch(error){status(error.message||'Ocurrió un error.',true)}
  finally{analyzeBtn.disabled=false;analyzeBtn.textContent='Analizar'}
});
async function download(tier){
  if(!currentInfo)return;
  const selected=currentInfo.qualityOptions?.[tier];
  if(!selected)return;
  if(tier==='premium'&&Number(selected.resolution)<1080)return;
  if(tier==='premium'&&!hdUnlocked){
    if(rewardPolling)return;
    rewardPolling=true;downloadBtn.disabled=true;hdDownloadBtn.disabled=true;hdDownloadBtn.textContent='Preparando anuncio…';
    let autoDownloadAfterReward=false;
    let rewardFlowCancelled=false;
    let preparationPromise=null;
    try{
      if(!window.RobinAds||typeof window.RobinAds.showInterstitial!=='function'){
        throw new Error('El sistema de anuncios todavía está cargando. Espera unos segundos e inténtalo otra vez.');
      }
      status('Abriendo anuncio dentro de la página…');
      hdDownloadBtn.textContent='Mostrando anuncio…';
      preparationPromise=fetch('/api/prepare',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({url:urlInput.value.trim(),formatId:selected.formatId})
      }).then(async response=>{
        const data=await response.json().catch(()=>({}));
        if(!response.ok)throw new Error(data.error||'No se pudo adelantar la preparación.');
        if(rewardFlowCancelled&&data.preparationId)fetch('/api/prepare/'+encodeURIComponent(data.preparationId),{method:'DELETE'}).catch(()=>{});
        return data;
      }).catch(error=>({preparationError:error.message||'No se pudo adelantar la preparación.'}));
      const result=await window.RobinAds.showInterstitial();
      if(!result||result.rewardGranted!==true||!result.rewardId||!result.token){
        throw new Error(result?.error||'El anuncio no se completó. La calidad HD sigue bloqueada.');
      }
      const verified=await fetch('/api/rewards/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        url:urlInput.value.trim(),rewardId:result.rewardId,token:result.token
      })});
      const verification=await verified.json().catch(()=>({}));
      if(!verified.ok||verification.verified!==true)throw new Error(verification.error||'Robins Ads no confirmó la recompensa. La descarga HD sigue bloqueada.');
      const prepared=await preparationPromise;
      rewardId=result.rewardId;hdUnlocked=true;autoDownloadAfterReward=true;renderQualitySummary();
      status(prepared.preparationId?'¡Anuncio confirmado! El video HD ya está preparado.':'¡Anuncio confirmado! Preparando la descarga HD…');
      window.currentPreparedDownloadId=prepared.preparationId||null;
    }catch(error){
      rewardFlowCancelled=true;
      preparationPromise?.then(prepared=>{
        if(prepared?.preparationId)fetch('/api/prepare/'+encodeURIComponent(prepared.preparationId),{method:'DELETE'}).catch(()=>{});
      });
      rewardId=null;status(error.message||'No se pudo desbloquear HD.',true);
    }finally{
      rewardPolling=false;downloadBtn.disabled=false;hdDownloadBtn.disabled=false;updateQualityControls();
    }
    if(autoDownloadAfterReward)download('premium');
    return;
  }
  downloadBtn.disabled=true;hdDownloadBtn.disabled=true;
  if(tier==='premium')hdDownloadBtn.textContent='Preparando HD…';
  else downloadBtn.textContent='Preparando…';
  status('Preparando tu archivo. No cierres esta pestaña.');
  try{
    const endpoint=tier==='premium'?'/api/download/premium':'/api/download/free';
    const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
      url:urlInput.value.trim(),formatId:selected.formatId,
      rewardId:tier==='premium'?rewardId:null,
      preparationId:tier==='premium'?(window.currentPreparedDownloadId||null):null
    })});
    if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'No se pudo descargar el video.')}
    const blob=await response.blob();const disposition=response.headers.get('content-disposition')||'';const match=disposition.match(/filename="?([^";]+)"?/i);const name=match?match[1]:'tiktok-video.mp4';
    const objectUrl=URL.createObjectURL(blob);const anchor=document.createElement('a');anchor.href=objectUrl;anchor.download=name;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);status('¡Listo! La descarga comenzó en tu dispositivo.');
    window.currentPreparedDownloadId=null;
  }catch(error){status(error.message||'Ocurrió un error.',true)}
  finally{downloadBtn.disabled=false;hdDownloadBtn.disabled=false;updateQualityControls()}
}
downloadBtn.addEventListener('click',()=>download('free'));
hdDownloadBtn.addEventListener('click',()=>download('premium'));
