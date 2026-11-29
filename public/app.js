const form=document.querySelector('#download-form');
const urlInput=document.querySelector('#video-url');
const analyzeBtn=document.querySelector('#analyze-btn');
const downloadBtn=document.querySelector('#download-btn');
const statusEl=document.querySelector('#status');
const resultEl=document.querySelector('#result');
const qualityEl=document.querySelector('#quality-options');
let currentInfo=null;
let selectedFormatId=null;
let rewardId=null;
let hdUnlocked=false;
let rewardPolling=false;
window.currentPreparedDownloadId=null;
function status(message,error=false){statusEl.textContent=message;statusEl.classList.toggle('error',error)}
function selectedFormat(){return currentInfo?.formats.find(format=>format.formatId===selectedFormatId)||null}
function renderQualityOptions(){
  qualityEl.replaceChildren();
  currentInfo.formats.forEach(format=>{
    const option=document.createElement('button');
    option.type='button';
    option.className='quality-option';
    option.dataset.formatId=format.formatId;
    option.setAttribute('aria-pressed',String(format.formatId===selectedFormatId));
    const label=document.createElement('span');
    label.textContent=format.quality;
    option.append(label);
    if(format.resolution>=720&&!hdUnlocked){
      const crown=document.createElement('span');
      crown.className='quality-crown';
      crown.textContent='👑';
      crown.setAttribute('aria-label','Requiere anuncio');
      option.append(crown);
    }
    qualityEl.append(option);
  });
}
function updateQualityControls(){
  const selected=selectedFormat();
  const needsReward=Boolean(selected&&selected.resolution>=720);
  downloadBtn.textContent=needsReward&&!hdUnlocked?'◀️ Ver anuncio':'Descargar ↓';
  qualityEl.querySelectorAll('.quality-option').forEach(option=>{
    const active=option.dataset.formatId===selectedFormatId;
    option.classList.toggle('selected',active);
    option.setAttribute('aria-pressed',String(active));
    const crown=option.querySelector('.quality-crown');
    if(crown)crown.hidden=hdUnlocked;
  });
}
form.addEventListener('submit',async event=>{
  event.preventDefault();currentInfo=null;selectedFormatId=null;rewardId=null;hdUnlocked=false;window.currentPreparedDownloadId=null;resultEl.hidden=true;
  analyzeBtn.disabled=true;analyzeBtn.textContent='Analizando…';status('Estamos comprobando el enlace público de TikTok…');
  try{
    const response=await fetch('/api/info',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:urlInput.value.trim()})});
    const data=await response.json();if(!response.ok)throw new Error(data.error||'No se pudo analizar el video.');
    currentInfo=data;
    selectedFormatId=data.formats[0]?.formatId||null;
    document.querySelector('#video-title').textContent=data.title;
    document.querySelector('#video-author').textContent=data.uploader||'TikTok';
    const thumb=document.querySelector('#thumbnail');if(data.thumbnail){thumb.src=data.thumbnail;thumb.hidden=false}else{thumb.hidden=true}
    renderQualityOptions();
    resultEl.hidden=false;updateQualityControls();status('Video encontrado. Elige una calidad.');
  }catch(error){status(error.message||'Ocurrió un error.',true)}
  finally{analyzeBtn.disabled=false;analyzeBtn.textContent='Analizar'}
});
qualityEl.addEventListener('click',event=>{
  const option=event.target.closest('.quality-option');
  if(!option||!currentInfo)return;
  const nextFormatId=option.dataset.formatId;
  if(nextFormatId!==selectedFormatId)window.currentPreparedDownloadId=null;
  selectedFormatId=nextFormatId;
  updateQualityControls();
});
downloadBtn.addEventListener('click',async()=>{
  if(!currentInfo)return;
  const selected=selectedFormat();
  if(!selected)return;
  if(selected.resolution>=720&&!hdUnlocked){
    if(rewardPolling)return;
    rewardPolling=true;downloadBtn.disabled=true;downloadBtn.textContent='Preparando anuncio…';
    let autoDownloadAfterReward=false;
    try{
      if(!window.RobinAds||typeof window.RobinAds.showInterstitial!=='function'){
        throw new Error('El sistema de anuncios todavía está cargando. Espera unos segundos e inténtalo otra vez.');
      }
      status('Abriendo anuncio dentro de la página…');
      downloadBtn.textContent='Mostrando anuncio…';
      let rewardFlowCancelled=false;
      const preparationPromise=fetch('/api/prepare',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({url:urlInput.value.trim(),formatId:selected.formatId})
      }).then(async response=>{
        const data=await response.json().catch(()=>({}));
        if(!response.ok)throw new Error(data.error||'No se pudo adelantar la preparación.');
        if(rewardFlowCancelled&&data.preparationId){
          fetch('/api/prepare/'+encodeURIComponent(data.preparationId),{method:'DELETE'}).catch(()=>{});
        }
        return data;
      }).catch(error=>({preparationError:error.message||'No se pudo adelantar la preparación.'}));
      const result=await window.RobinAds.showInterstitial();
      if(!result||result.rewardGranted!==true||!result.rewardId||!result.token){
        throw new Error(result?.error||'El anuncio no se completó. La calidad sigue bloqueada.');
      }
      const verified=await fetch('/api/rewards/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        url:urlInput.value.trim(),rewardId:result.rewardId,token:result.token
      })});
      const verification=await verified.json().catch(()=>({}));
      if(!verified.ok||verification.verified!==true)throw new Error(verification.error||'Robins Ads no confirmó la recompensa. La calidad sigue bloqueada.');
      const prepared=await preparationPromise;
      rewardId=result.rewardId;
      hdUnlocked=true;autoDownloadAfterReward=true;renderQualityOptions();
      status(prepared.preparationId?'¡Anuncio confirmado! El video ya está preparado.':'¡Anuncio confirmado! Terminando la preparación…');
      window.currentPreparedDownloadId=prepared.preparationId||null;
    }catch(error){
      rewardFlowCancelled=true;
      preparationPromise?.then(prepared=>{
        if(prepared?.preparationId)fetch('/api/prepare/'+encodeURIComponent(prepared.preparationId),{method:'DELETE'}).catch(()=>{});
      });
      rewardId=null;status(error.message||'No se pudo desbloquear la calidad.',true);
    }finally{
      rewardPolling=false;downloadBtn.disabled=false;updateQualityControls();
    }
    if(autoDownloadAfterReward)downloadBtn.click();
    return;
  }
  downloadBtn.disabled=true;downloadBtn.textContent='Preparando…';status('Preparando tu archivo. No cierres esta pestaña.');
  try{
    const response=await fetch('/api/download',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:urlInput.value.trim(),formatId:selectedFormatId,rewardId:selected.resolution>=720?rewardId:null,preparationId:selected.resolution>=720?(window.currentPreparedDownloadId||null):null})});
    if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'No se pudo descargar el video.')}
    const blob=await response.blob();const disposition=response.headers.get('content-disposition')||'';const match=disposition.match(/filename="?([^";]+)"?/i);const name=match?match[1]:'tiktok-video.mp4';
    const objectUrl=URL.createObjectURL(blob);const anchor=document.createElement('a');anchor.href=objectUrl;anchor.download=name;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);status('¡Listo! La descarga comenzó en tu dispositivo.');
  }catch(error){status(error.message||'Ocurrió un error.',true)}
  finally{downloadBtn.disabled=false;updateQualityControls()}
});
