const form=document.querySelector('#download-form');
const urlInput=document.querySelector('#video-url');
const analyzeBtn=document.querySelector('#analyze-btn');
const downloadBtn=document.querySelector('#download-btn');
const statusEl=document.querySelector('#status');
const resultEl=document.querySelector('#result');
const qualityEl=document.querySelector('#quality');
let currentInfo=null;
function status(message,error=false){statusEl.textContent=message;statusEl.classList.toggle('error',error)}
form.addEventListener('submit',async event=>{
  event.preventDefault();currentInfo=null;resultEl.hidden=true;
  analyzeBtn.disabled=true;analyzeBtn.textContent='Analizando…';status('Estamos comprobando el enlace público de TikTok…');
  try{
    const response=await fetch('/api/info',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:urlInput.value.trim()})});
    const data=await response.json();if(!response.ok)throw new Error(data.error||'No se pudo analizar el video.');
    currentInfo=data;qualityEl.replaceChildren();
    data.formats.forEach(format=>{const option=document.createElement('option');option.value=format.formatId;option.textContent=format.quality+(format.hasAudio?' · audio incluido':' · se combinará audio');qualityEl.append(option)});
    document.querySelector('#video-title').textContent=data.title;
    document.querySelector('#video-author').textContent=data.uploader||'TikTok';
    const thumb=document.querySelector('#thumbnail');if(data.thumbnail){thumb.src=data.thumbnail;thumb.hidden=false}else{thumb.hidden=true}
    resultEl.hidden=false;status('Video encontrado. Elige una de las calidades disponibles.');
  }catch(error){status(error.message||'Ocurrió un error.',true)}
  finally{analyzeBtn.disabled=false;analyzeBtn.textContent='Analizar video'}
});
downloadBtn.addEventListener('click',async()=>{
  if(!currentInfo)return;downloadBtn.disabled=true;downloadBtn.textContent='Preparando…';status('Preparando tu archivo. No cierres esta pestaña.');
  try{
    const response=await fetch('/api/download',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:urlInput.value.trim(),formatId:qualityEl.value})});
    if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'No se pudo descargar el video.')}
    const blob=await response.blob();const disposition=response.headers.get('content-disposition')||'';const match=disposition.match(/filename="?([^";]+)"?/i);const name=match?match[1]:'tiktok-video.mp4';
    const objectUrl=URL.createObjectURL(blob);const anchor=document.createElement('a');anchor.href=objectUrl;anchor.download=name;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);status('¡Listo! La descarga comenzó en tu dispositivo.');
  }catch(error){status(error.message||'Ocurrió un error.',true)}
  finally{downloadBtn.disabled=false;downloadBtn.textContent='Descargar'}
});
