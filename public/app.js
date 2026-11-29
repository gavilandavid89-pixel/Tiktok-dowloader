const form=document.querySelector('#download-form');
const urlInput=document.querySelector('#video-url');
const analyzeBtn=document.querySelector('#analyze-btn');
const downloadBtn=document.querySelector('#download-btn');
const unlockBtn=document.querySelector('#unlock-hd-btn');
const statusEl=document.querySelector('#status');
const resultEl=document.querySelector('#result');
const qualityEl=document.querySelector('#quality');
let currentInfo=null;
let rewardId=null;
let hdUnlocked=false;
let rewardPolling=false;
function status(message,error=false){statusEl.textContent=message;statusEl.classList.toggle('error',error)}
function selectedFormat(){return currentInfo?.formats.find(format=>format.formatId===qualityEl.value)||null}
function updateQualityControls(){
  const selected=selectedFormat();
  const needsReward=Boolean(selected&&selected.resolution>=720);
  unlockBtn.hidden=!needsReward||hdUnlocked;
  downloadBtn.textContent=needsReward&&!hdUnlocked?'HD bloqueada':'Descargar ↓';
}
form.addEventListener('submit',async event=>{
  event.preventDefault();currentInfo=null;rewardId=null;hdUnlocked=false;resultEl.hidden=true;
  analyzeBtn.disabled=true;analyzeBtn.textContent='Analizando…';status('Estamos comprobando el enlace público de TikTok…');
  try{
    const response=await fetch('/api/info',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:urlInput.value.trim()})});
    const data=await response.json();if(!response.ok)throw new Error(data.error||'No se pudo analizar el video.');
    currentInfo=data;qualityEl.replaceChildren();
    data.formats.forEach(format=>{
      const option=document.createElement('option');option.value=format.formatId;
      option.textContent=format.quality+(format.hasAudio?' · audio incluido':' · se combinará audio')+(format.resolution>=720?' · 🔒 requiere anuncio':'');
      qualityEl.append(option);
    });
    document.querySelector('#video-title').textContent=data.title;
    document.querySelector('#video-author').textContent=data.uploader||'TikTok';
    const thumb=document.querySelector('#thumbnail');if(data.thumbnail){thumb.src=data.thumbnail;thumb.hidden=false}else{thumb.hidden=true}
    resultEl.hidden=false;updateQualityControls();status('Video encontrado. Las calidades HD se desbloquean viendo un anuncio.');
  }catch(error){status(error.message||'Ocurrió un error.',true)}
  finally{analyzeBtn.disabled=false;analyzeBtn.textContent='Analizar'}
});
qualityEl.addEventListener('change',updateQualityControls);
unlockBtn.addEventListener('click',async()=>{
  if(!currentInfo||rewardPolling||hdUnlocked)return;
  rewardPolling=true;unlockBtn.disabled=true;unlockBtn.textContent='Preparando anuncio…';
  // Abrir una pestaña desde el gesto del usuario evita que el navegador bloquee el popup.
  const popup=window.open('about:blank','robinads_reward');
  try{
    const response=await fetch('/api/rewards',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:urlInput.value.trim()})});
    const data=await response.json();if(!response.ok)throw new Error(data.error||'No hay anuncios disponibles ahora.');
    rewardId=data.id;
    if(!popup)throw new Error('El navegador bloqueó la ventana del anuncio. Permite las ventanas emergentes e inténtalo otra vez.');
    popup.location.href=data.popupUrl;
    status('Anuncio abierto. Esperando la confirmación de Robins Ads…');
    unlockBtn.textContent='Esperando verificación…';
    for(let attempt=0;attempt<180;attempt++){
      await new Promise(resolve=>setTimeout(resolve,5000));
      const check=await fetch('/api/rewards/'+encodeURIComponent(rewardId),{cache:'no-store'});
      const result=await check.json().catch(()=>({}));
      if(!check.ok)throw new Error(result.error||'No se pudo comprobar la recompensa.');
      if(result.status==='verified'){
        hdUnlocked=true;status('¡HD desbloqueada para este video!');break;
      }
      if(result.status==='expired'||result.status==='rejected')throw new Error('El anuncio no se completó o no pudo verificarse. HD sigue bloqueada.');
    }
    if(!hdUnlocked)throw new Error('La verificación tardó demasiado. Vuelve a intentarlo.');
  }catch(error){
    if(popup&&!popup.closed)popup.close();
    rewardId=null;status(error.message||'No se pudo desbloquear HD.',true);
  }finally{
    rewardPolling=false;unlockBtn.disabled=false;unlockBtn.textContent='▶ Ver anuncio para desbloquear HD';updateQualityControls();
  }
});
downloadBtn.addEventListener('click',async()=>{
  if(!currentInfo)return;
  const selected=selectedFormat();
  if(!selected)return;
  if(selected.resolution>=720&&!hdUnlocked){status('Primero mira el anuncio para desbloquear HD.',true);return}
  downloadBtn.disabled=true;downloadBtn.textContent='Preparando…';status('Preparando tu archivo. No cierres esta pestaña.');
  try{
    const response=await fetch('/api/download',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:urlInput.value.trim(),formatId:qualityEl.value,rewardId:selected.resolution>=720?rewardId:null})});
    if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'No se pudo descargar el video.')}
    const blob=await response.blob();const disposition=response.headers.get('content-disposition')||'';const match=disposition.match(/filename="?([^";]+)"?/i);const name=match?match[1]:'tiktok-video.mp4';
    const objectUrl=URL.createObjectURL(blob);const anchor=document.createElement('a');anchor.href=objectUrl;anchor.download=name;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);status('¡Listo! La descarga comenzó en tu dispositivo.');
  }catch(error){status(error.message||'Ocurrió un error.',true)}
  finally{downloadBtn.disabled=false;updateQualityControls()}
});
