/* ---------- AI på lockinn.no: samme grensesnitt som Claude-versjonen, via vår egen server ---------- */
const AI_URL='__AI_URL__';
function makeSample(url){
 const fail=(code,msg,extra)=>Object.assign(new Error(msg||code),{code},extra||{});
 async function img64(f){
  const bmp=await createImageBitmap(f),k=Math.min(1,1600/Math.max(bmp.width,bmp.height));
  const c=document.createElement('canvas');c.width=Math.max(1,Math.round(bmp.width*k));c.height=Math.max(1,Math.round(bmp.height*k));
  const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(bmp,0,0,c.width,c.height);
  return{media_type:'image/jpeg',data:c.toDataURL('image/jpeg',.85).split(',')[1]}}
 async function call(prompt,o,json){o=o||{};
  const body={prompt:String(prompt).slice(0,120000),json:!!json};
  if(o.images&&o.images.length){try{body.images=await Promise.all([...o.images].slice(0,3).map(img64))}catch(e){throw fail('bad_image','Bildet kunne ikke leses')}}
  let r;try{r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:o.signal})}
  catch(e){throw fail(e&&e.name==='AbortError'?'cancelled':'network')}
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw fail(j.code||(r.status===429?'rate_limited':'server'),j.error);
  const text=String(j.text||'');if(!text.trim())throw fail('empty_completion');
  if(o.onText)try{o.onText({text})}catch(e){}
  return text}
 function parseJson(t){let s=t.trim().replace(/^```(?:json)?\s*/i,'').replace(/```\s*$/,'');
  try{return JSON.parse(s)}catch(e){}
  const a=s.indexOf('{'),b=s.lastIndexOf('}');if(a>=0&&b>a)try{return JSON.parse(s.slice(a,b+1))}catch(e){}
  throw fail('invalid_json','Ugyldig svar',{text:t})}
 const f=async(p,o)=>({text:await call(p,o,false)});
 f.json=async(p,o)=>parseJson(await call(p,o,true));
 f.limits=async()=>({images:true});
 return f}
{const _et=errText;errText=e=>{const c=e&&e.code;return c==='network'?'Fikk ikke kontakt med AI-en. Sjekk nettet og prøv igjen.':c==='quota'?'AI-en har brukt opp kvoten sin for nå. Prøv igjen senere.':c==='refused'?'Claude kan ikke hjelpe med akkurat dette.':c==='too_long'?'Teksten er for lang. Prøv med en kortere bit.':c==='bad_image'?'Bildet kunne ikke brukes. Prøv et annet bilde eller et skjermbilde.':c==='not_configured'?'AI-en er ikke satt opp ennå.':c==='upstream'||c==='server'?'AI-en svarte ikke som den skulle. Prøv igjen om litt.':_et(e)}}
