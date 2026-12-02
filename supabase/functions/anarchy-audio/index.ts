// Anarchy Audio Studio v0.9.0. No API credentials in source.
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Expose-Headers":"x-audio-cost","Cache-Control":"no-store"};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 try{
  const auth=req.headers.get("authorization")||"";
  if(!/^Bearer [A-Za-z0-9._-]+$/.test(auth))return json({error:"Connexion MJ requise"},401);
  const base=Deno.env.get("SUPABASE_URL"), anon=Deno.env.get("SUPABASE_ANON_KEY");
  if(!base||!anon)return json({error:"Configuration Supabase indisponible"},503);
  const headers={Authorization:auth,apikey:anon};
  const u=await fetch(base+"/auth/v1/user",{headers,signal:AbortSignal.timeout(10000)});
  if(!u.ok)return json({error:"Session invalide"},401);
  const user=await u.json();
  if(!user.id)return json({error:"Session invalide"},401);
  const m=await fetch(base+"/rest/v1/members?select=role&user_id=eq."+encodeURIComponent(user.id)+"&role=eq.gm",{headers,signal:AbortSignal.timeout(10000)});
  if(!m.ok||!(await m.json()).some((row:{role:string})=>row.role==="gm"))return json({error:"Accès réservé au MJ"},403);
  const len=Number(req.headers.get("content-length")||0);
  if(len>30000)return json({error:"Requête trop grande"},413);
  const raw=await req.text();if(raw.length>30000)return json({error:"Requête trop grande"},413);
  let b;try{b=JSON.parse(raw);}catch{return json({error:"JSON invalide"},400);}
  if(!b||typeof b!=="object")return json({error:"Requête invalide"},400);
  const key=Deno.env.get("ELEVENLABS_API_KEY");
  if(b.action==="status")return json({configured:Boolean(key)});
  if(!key)return json({error:"Ajouter ELEVENLABS_API_KEY dans les secrets Edge Functions Supabase"},503);
  let path="",payload:unknown=null;
  if(b.action==="voices"){
   const params=new URLSearchParams({page_size:"100",include_total_count:"false"});
   if(typeof b.next_page_token==="string"&&b.next_page_token.length<1000)params.set("next_page_token",b.next_page_token);
   path="/v2/voices?"+params.toString();
  }else if(b.action==="speech"){
   if(typeof b.text!=="string"||!b.text.trim()||b.text.length>3000||typeof b.voice_id!=="string"||!/^[A-Za-z0-9_-]{1,100}$/.test(b.voice_id)||!["eleven_v3","eleven_multilingual_v2","eleven_flash_v2_5"].includes(b.model_id))return json({error:"Voix, modèle ou texte invalide (3000 caractères max.)"},400);
   path="/v1/text-to-speech/"+encodeURIComponent(b.voice_id)+"?output_format=mp3_44100_128";
   payload={text:b.text,model_id:b.model_id};
  }else if(b.action==="sfx"){
   if(typeof b.text!=="string"||!b.text.trim()||b.text.length>1000||!Number.isFinite(b.duration)||b.duration<0.5||b.duration>30)return json({error:"Prompt invalide ou durée hors limites (0,5–30 s)"},400);
   path="/v1/sound-generation?output_format=mp3_44100_128";
   payload={text:b.text,duration_seconds:b.duration};
  }else return json({error:"Action inconnue"},400);
  const upstream=await fetch("https://api.elevenlabs.io"+path,{method:payload?"POST":"GET",headers:{"xi-api-key":key,"Content-Type":"application/json"},...(payload?{body:JSON.stringify(payload)}:{}),signal:AbortSignal.timeout(110000)});
  if(!upstream.ok)return json({error:"ElevenLabs HTTP "+upstream.status+" — vérifier les droits, crédits, voix ou paramètres."},upstream.status===429?429:502);
  if(b.action==="voices"){
   const data=await upstream.json();
   return json({voices:(data.voices||[]).map((v:{voice_id:string,name:string})=>({id:v.voice_id,name:v.name})),next_page_token:data.has_more?data.next_page_token:null});
  }
  const bytes=await upstream.arrayBuffer();
  if(!bytes.byteLength||bytes.byteLength>20*1024*1024||!/^audio\//i.test(upstream.headers.get("content-type")||""))return json({error:"Audio invalide ou trop volumineux"},502);
  return new Response(bytes,{headers:{...cors,"Content-Type":"audio/mpeg","x-audio-cost":upstream.headers.get("character-cost")||""}});
 }catch(e){return json({error:e instanceof DOMException&&e.name==="TimeoutError"?"Délai dépassé, vérifier l’historique ElevenLabs avant de relancer":"Échec de la requête audio; vérifier la configuration."},502);}
});