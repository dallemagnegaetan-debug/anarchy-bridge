import {runtimeInspector} from './runtime-inspector.js';
const writes=new Set(['journals.create','journals.update','pages.create','pages.update','folders.create','permissions.set','media.upload']);
const clean=v=>{if(typeof v!=='string'||!v.trim()||v.length>200)throw Error('Invalid name');return v.trim()};
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function html(v){if(typeof v!=='string'||v.length>100000)throw Error('Invalid content');return v.split(/\n\s*\n/).map(p=>'<p>'+esc(p).replace(/\n/g,'<br>')+'</p>').join('')}

// Rebuild a restricted HTML tree; never insert arbitrary supplied markup.
const tags=new Set('h1 h2 h3 h4 p div section article aside blockquote ul ol li strong em b i u s hr br table thead tbody tr th td figure figcaption img a span code pre dl dt dd'.split(' '));
function mediaPath(v){if(typeof v==='string'&&v.length<=2000&&/^https:\/\/assets\.forge-vtt\.com\//i.test(v)){const u=new URL(v);if(u.origin==='https://assets.forge-vtt.com'&&!u.username&&!u.password&&!u.search&&!u.hash)return u.href;}if(typeof v!=='string'||v.length>1000||!v.trim()||/^[\s/]|[\\?#%\u0000-\u001f]|(^|\/)\.\.?($|\/)/.test(v)||/^[a-z][a-z0-9+.-]*:/i.test(v))throw Error('Use an existing relative Foundry asset path');return v;}
function rich(v){if(typeof v!=='string'||v.length>100000)throw Error('Invalid HTML');const src=new DOMParser().parseFromString(v,'text/html');const out=document.createElement('div');function copy(n,parent){if(n.nodeType===3){parent.append(document.createTextNode(n.textContent));return;}if(n.nodeType!==1)return;const t=n.localName;if(!tags.has(t))return;const el=document.createElement(t);if(t==='img'){el.setAttribute('src',mediaPath(n.getAttribute('src')));el.setAttribute('alt',n.getAttribute('alt')||'');const style=n.getAttribute('style')||'';for(const w of ['100%','50%','38%'])if(style==='width:'+w+';max-width:100%;height:auto;display:block;margin:0 auto')el.setAttribute('style',style);}if(t==='a'){const href=n.getAttribute('href')||'';if(/^https:\/\//i.test(href)){const u=new URL(href);if(!u.username&&!u.password){el.setAttribute('href',u.href);el.setAttribute('rel','noopener noreferrer');}}}if(['th','td'].includes(t)){for(const k of ['colspan','rowspan']){const x=Number(n.getAttribute(k));if(Number.isInteger(x)&&x>=1&&x<=12)el.setAttribute(k,String(x));}}for(const child of n.childNodes)copy(child,el);parent.append(el);}for(const n of src.body.childNodes)copy(n,out);return out.innerHTML;}
function validatedMedia(a){const type=a.type;const src=mediaPath(a.src);const ext=src.split('.').pop().toLowerCase();const allowed={image:['png','jpg','jpeg','webp','gif','avif'],audio:['mp3','ogg','wav','m4a','flac','opus'],video:['mp4','webm','ogv'],pdf:['pdf']};if(!allowed[type]?.includes(ext))throw Error('Invalid media extension');return {type,src};}
function pageData(a,name){const type=a.type||'text';if(type==='text')return {name,type,text:{format:1,content:a.html!==undefined?rich(a.html):html(a.body)}};const media=validatedMedia(a);if(type==='audio')return {name,type:'text',text:{format:1,content:'<p><a href="'+esc(media.src)+'" target="_blank" rel="noopener noreferrer">Écouter l’enregistrement audio</a></p>'},flags:{'anarchy-bridge':{recording:media}}};return {name,...media};}
function recordingOf(p){const a=p.getFlag('anarchy-bridge','recording')||(['audio','video'].includes(p.type)&&p.src?{type:p.type,src:p.src}:null);if(!a)return null;try{return validatedMedia(a);}catch{return null;}}



const mimeMap={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',mp3:'audio/mpeg',ogg:'audio/ogg',wav:'audio/wav',mp4:'video/mp4',webm:'video/webm',pdf:'application/pdf'};
const picker=()=>foundry.applications.apps.FilePicker.implementation;
function storageSource(a){const source=a.source||(globalThis.ForgeVTT?.usingTheForge?'forgevtt':'data');if(!['data','forgevtt','forge'].includes(source))throw Error('Unsupported storage source');return source;}
async function browseMedia(a){const path=a.path?mediaPath(a.path):'';if(path.startsWith('https:'))throw Error('Use storage-relative directory');const b=await picker().browse(storageSource(a),path);return {source:storageSource(a),target:b.target,dirs:(b.dirs||[]).slice(0,500),files:(b.files||[]).slice(0,1000)};}
async function uploadMedia(a,local=false){const source=storageSource(a);const ext=String(a.extension||'').toLowerCase();if(!Object.hasOwn(mimeMap,ext))throw Error('Unsupported media extension');if(typeof a.base64!=='string'||a.base64.length>2800000||!/^[A-Za-z0-9+/]+={0,2}$/.test(a.base64))throw Error('Invalid media or exceeds 2 MiB');const bytes=Uint8Array.from(atob(a.base64),c=>c.charCodeAt(0));if(bytes.length>2097152||!bytes.length)throw Error('Invalid size');const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');const name=hash+'.'+ext;const path='worlds/'+game.world.id+'/shadownet-media';const root='worlds/'+game.world.id;const F=picker();const parent=await F.browse(source,root);if(!(parent.dirs||[]).some(d=>d.replace(/\/$/,'').split('/').pop()==='shadownet-media'))await F.createDirectory(source,path);const b=await F.browse(source,path);const existing=(b.files||[]).find(p=>p.split('/').pop()===name);if(existing)return {path:existing,hash,reused:true,bytes:bytes.length};if(!game.user.isGM||(!token&&!local))throw Error('Disconnected');const file=new File([bytes],name,{type:mimeMap[ext]});const result=await F.upload(source,path,file,{}, {notify:false});if(!result?.path)throw Error('Upload did not return path');return {path:result.path,hash,bytes:bytes.length,reused:false};}

let studioBusy=false;
async function studioSource(){try{await picker().browse('forgevtt','');return 'forgevtt';}catch{return 'data';}}
async function localImage(file){if(!game.user.isGM)throw Error('MJ uniquement');if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>30*1024*1024)throw Error('PNG, JPEG ou WebP, 30 Mio maximum');const bitmap=await createImageBitmap(file);try{const scale=Math.min(1,1920/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);let blob;for(const q of [.88,.75,.6,.45]){blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',q));if(blob?.type==='image/webp'&&blob.size<=2097152)break;}if(!blob||blob.type!=='image/webp'||blob.size>2097152)throw Error('Compression impossible sous 2 Mio');const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));return await uploadMedia({source:await studioSource(),extension:'webp',base64:btoa(binary)},true);}finally{bitmap.close();}}
async function studio(){if(!game.user.isGM||studioBusy)return;studioBusy=true;try{const options=Array.from(game.journal).sort((a,b)=>a.name.localeCompare(b.name)).map(j=>'<option value="'+esc(j.id)+'">'+esc(j.name)+'</option>').join('');let pastedFile=null;const selection=await foundry.applications.api.DialogV2.prompt({render:(event,dialog)=>{const root=dialog?.element||event?.target?.element;const zone=root?.querySelector?.('[data-media-drop]');if(!zone)return;const status=root.querySelector('[data-media-status]');const input=root.querySelector('input[name=image]');const accept=f=>{if(!f||!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>30*1024*1024){status.textContent='Image non compatible (PNG, JPEG, WebP, 30 Mio max)';return;}pastedFile=f;input.value='';status.textContent=f.name+' — '+Math.round(f.size/1024)+' Kio';};zone.addEventListener('dragover',e=>{e.preventDefault();e.dataTransfer.dropEffect='copy';});zone.addEventListener('drop',e=>{e.preventDefault();accept(e.dataTransfer.files[0]);});zone.addEventListener('paste',e=>{const f=Array.from(e.clipboardData?.items||[]).find(i=>i.kind==='file'&&i.type.startsWith('image/'))?.getAsFile();if(f){e.preventDefault();accept(f);}});input.addEventListener('change',()=>{pastedFile=null;status.textContent=input.files[0]?.name||'Aucune image sélectionnée';});},window:{title:'Anarchy Bridge — Media Studio'},content:'<p>Importer une illustration locale (PNG, JPEG, WebP). Compression WebP et contrôle des doublons.</p><label>Illustration <input type="file" name="image" accept="image/png,image/jpeg,image/webp"></label><div data-media-drop tabindex="0" style="border:1px dashed #69aabb;padding:18px;text-align:center;margin:8px 0">Déposer une image ici ou cliquer ici puis Ctrl+V</div><p data-media-status aria-live="polite">Aucune image collée ou déposée</p><label>Journal (facultatif)<select name="journal"><option value="">Stockage uniquement</option>'+options+'</select></label><label>Titre de la page <input name="title" value="Illustration"></label>',ok:{label:'Importer',callback:(event,button)=>({file:pastedFile||button.form.elements.image.files[0],journal:button.form.elements.journal.value,title:button.form.elements.title.value})},rejectClose:false});if(!selection)return;const j=selection.journal?journal(selection.journal):null;const title=j?clean(selection.title):null;const result=await localImage(selection.file);if(j){const existing=Array.from(j.pages).find(p=>p.type==='image'&&p.src===result.path);if(!existing)await j.createEmbeddedDocuments('JournalEntryPage',[{name:title,type:'image',src:mediaPath(result.path),flags:{'anarchy-bridge':{mediaHash:result.hash}}}]);}await foundry.applications.api.DialogV2.prompt({window:{title:'Media Studio — Import terminé'},content:'<p>'+esc(result.reused?'Fichier réutilisé':'Fichier transféré')+'</p><p>'+esc(j?'Journal : '+j.name:'Stockage uniquement')+'</p><label>Adresse du média <input readonly value="'+esc(result.path)+'"></label>',ok:{label:'Fermer'},rejectClose:false});return result;}catch(e){ui.notifications.error('Media Studio : '+e.message);}finally{studioBusy=false;}}
async function library(){if(!game.user.isGM)return;try{const b=await browseMedia({source:await studioSource(),path:'worlds/'+game.world.id+'/shadownet-media'});const images=[],other=[];for(const p of b.files){try{const src=mediaPath(p);(/\.(png|jpe?g|webp|gif|avif)$/i.test(src)?images:other).push(src);}catch{}}const name=p=>esc(p.split('/').pop());const tiles=images.map((p,i)=>'<div style="min-width:0"><img loading="lazy" src="'+esc(p)+'" alt="Image '+(i+1)+'" style="width:100%;height:100px;object-fit:contain"><p>Image '+(i+1)+'</p><input readonly aria-label="Adresse de l’image" title="'+name(p)+'" value="'+esc(p)+'" style="width:100%"></div>').join('');const rows=other.map(p=>'<p><strong>'+name(p)+'</strong><input readonly value="'+esc(p)+'" style="width:100%"></p>').join('');await foundry.applications.api.DialogV2.prompt({window:{title:'ShadowNet — Bibliothèque visuelle'},position:{width:Math.min(850,window.innerWidth-40)},content:'<p>'+images.length+' illustrations — '+other.length+' autres fichiers (maximum 1000).</p><div style="max-height:520px;overflow:auto"><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:12px">'+tiles+'</div>'+(other.length?'<h3>Autres médias</h3>'+rows:'')+'</div>',ok:{label:'Fermer'},rejectClose:false});return b;}catch(e){ui.notifications.error('Media Studio : '+e.message);}}


const editorialModels={
news:{label:'Actualités',folder:'01 — Actualités',heading:'Bulletin ShadowNet',sections:['Les faits','Contexte','Conséquences']},
encyclopedia:{label:'Encyclopédie',folder:'02 — Encyclopédie',heading:'Dossier documentaire',sections:['Présentation','Analyse','Perspectives']},
atlas:{label:'Atlas',folder:'04 — Atlas de Londres',heading:'Atlas géographique',sections:['Situation','Population et activités','Lieux remarquables']},
mission:{label:'Missions',folder:'08 — Missions',heading:'Dossier opérationnel',sections:['Briefing','Objectifs','Renseignements']}
};
function editorialContent(a){const model=editorialModels[a.model];if(!model)throw Error('Modèle inconnu');const title=clean(a.title);const figure=(src,caption)=>src?'<figure><img src="'+esc(mediaPath(src))+'" alt="'+esc(caption||title)+'"><figcaption>'+esc(caption||'')+'</figcaption></figure>':'';let out='<p><strong>'+esc(model.heading)+'</strong> — '+esc(a.byline||'ShadowNet')+'</p><hr>'+figure(a.cover,'')+'<h1>'+esc(title)+'</h1>';if(a.intro?.trim())out+='<blockquote>'+esc(a.intro)+'</blockquote>';for(let i=0;i<3;i++){const value=a.sections[i]||'';if(value.trim())out+='<h2>'+esc(model.sections[i])+'</h2>'+html(value);if(i===0)out+=figure(a.illustration,a.caption);}return rich(out);}

let editorialBusy=false;
function editorialFolder(model){const root=Array.from(game.folders).find(f=>f.type==='JournalEntry'&&f.name==='SHADOWNET — LONDON 2080'&&!f.folder);const folder=root&&Array.from(game.folders).find(f=>f.type==='JournalEntry'&&f.name===model.folder&&f.folder?.id===root.id);if(!folder)throw Error('Rubrique ShadowNet introuvable : '+model.folder);return folder;}
async function editorial(){if(!game.user.isGM||editorialBusy)return;editorialBusy=true;try{
const models=Object.entries(editorialModels).map(([k,v])=>'<option value="'+k+'">'+esc(v.label)+'</option>').join('');
let files=[];try{files=(await browseMedia({source:await studioSource(),path:'worlds/'+game.world.id+'/shadownet-media'})).files.filter(p=>/\.(png|jpe?g|webp|gif)$/i.test(p));}catch(e){ui.notifications.warn('Bibliothèque : '+e.message);}
const media='<option value="">Aucune</option>'+files.map((p,i)=>'<option value="'+esc(p)+'">Image '+(i+1)+' — '+esc(p.split('/').pop().slice(0,16))+'</option>').join('');
const pages=Array.from(game.journal).flatMap(j=>Array.from(j.pages).filter(p=>p.type==='text'&&p.getFlag('anarchy-bridge','editorialData')).map(p=>({j,p})));
const edits='<option value="">Nouvel article</option>'+pages.map(({j,p})=>'<option value="'+esc(j.id+':'+p.id)+'">'+esc(j.name+' / '+p.name)+'</option>').join('');
const field=(label,control)=>'<label style="display:block;margin:8px 0">'+label+control+'</label>';
const imageField=(label,name)=>field(label,'<select name="'+name+'" style="width:100%">'+media+'</select><button type="button" data-gallery="'+name+'">Choisir dans la galerie</button><img data-preview="'+name+'" style="display:none;width:100%;height:130px;object-fit:contain">');
const content=field('Article','<select name="target" style="width:100%">'+edits+'</select>')+'<div style="display:grid;grid-template-columns: minmax(0,1fr) minmax(0,2fr);gap:16px"><div>'+field('Rubrique','<select name="model" style="width:100%">'+models+'</select>')+field('Signature / date','<input name="byline" value="ShadowNet — 2080" style="width:100%">')+imageField('Couverture','cover')+imageField('Illustration secondaire','illustration')+field('Légende','<input name="caption" style="width:100%">')+'</div><div>'+field('Titre','<input name="title" maxlength="200" style="width:100%">')+field('Chapeau','<textarea name="intro" rows="3" style="width:100%"></textarea>')+[1,2,3].map(i=>field('<span data-section="'+i+'">Section '+i+'</span>','<textarea name="s'+i+'" rows="5" style="width:100%;resize:vertical"></textarea>')).join('')+'</div></div><p>Nouvel article : privé. Modification : droits existants conservés.</p>';
const a=await foundry.applications.api.DialogV2.prompt({position:{width:Math.min(960,window.innerWidth-40)},window:{title:'ShadowNet — Studio éditorial'},content,render:(event,dialog)=>{const root=dialog?.element||event?.target?.element;const f=root?.querySelector?.('form');if(!f)return;const e=f.elements;const refresh=()=>{const model=editorialModels[e.model.value];for(let i=1;i<=3;i++)root.querySelector('[data-section="'+i+'"]').textContent=model.sections[i-1];for(const k of ['cover','illustration']){const img=root.querySelector('[data-preview="'+k+'"]');if(e[k].value){img.src=mediaPath(e[k].value);img.style.display='block';}else{img.removeAttribute('src');img.style.display='none';}}};for(const k of ['model','cover','illustration'])e[k].addEventListener('change',refresh);for(const k of ['cover','illustration'])root.querySelector('[data-gallery="'+k+'"]')?.addEventListener('click',async()=>{const p=await imageGallery(files,e[k].value);if(p!=null){e[k].value=p;refresh();}});e.target.addEventListener('change',()=>{const found=pages.find(({j,p})=>j.id+':'+p.id===e.target.value);const d=found?.p.getFlag('anarchy-bridge','editorialData');if(d){for(const k of ['model','title','byline','intro','cover','illustration','caption']){if(['cover','illustration'].includes(k)&&d[k]&&!Array.from(e[k].options).some(o=>o.value===d[k])){const o=document.createElement('option');o.value=mediaPath(d[k]);o.textContent='Média existant';e[k].append(o);}e[k].value=d[k]||'';}for(let i=1;i<=3;i++)e['s'+i].value=d.sections[i-1]||'';}refresh();});refresh();},ok:{label:'Prévisualiser',callback:(event,button)=>{const f=button.form.elements;return {target:f.target.value,model:f.model.value,title:f.title.value,byline:f.byline.value,cover:f.cover.value,intro:f.intro.value,sections:[f.s1.value,f.s2.value,f.s3.value],illustration:f.illustration.value,caption:f.caption.value};}},rejectClose:false});
if(!a)return;const body=editorialContent(a);const selected=pages.find(({j,p})=>j.id+':'+p.id===a.target);if(a.target&&!selected)throw Error('Article introuvable');const folder=selected?selected.j.folder:editorialFolder(editorialModels[a.model]);const approved=await foundry.applications.api.DialogV2.confirm({window:{title:'ShadowNet — Aperçu'},position:{width:Math.min(900,window.innerWidth-40)},content:'<p>'+esc(selected?'Modification de '+selected.j.name:'Destination : '+folder.name)+'</p><div style="max-height:500px;overflow:auto">'+body+'</div>',rejectClose:false});if(!approved||!game.user.isGM)return;const {target,...data}=a;const page={name:clean(a.title),type:'text',text:{format:1,content:body},flags:{'anarchy-bridge':{editorialData:data}}};if(selected){await selected.p.update({name:page.name,'text.content':body,'text.format':1,'flags.anarchy-bridge.editorialData':data});ui.notifications.info('Article modifié');return {id:selected.j.id,pageId:selected.p.id};}const j=await JournalEntry.create({name:page.name,folder:folder.id,ownership:{default:0},pages:[page]});ui.notifications.info('Brouillon créé : '+j.name);return {id:j.id,name:j.name};
}catch(e){ui.notifications.error('Studio éditorial : '+e.message);}finally{editorialBusy=false;}}

async function imageGallery(files,current){const items=files.slice(0,200).map((p,i)=>'<label style="display:flex;flex-direction:column;gap:4px;cursor:pointer"><img loading="lazy" src="'+esc(mediaPath(p))+'" style="width:100%;height:100px;object-fit:contain"><span><input type="radio" name="asset" value="'+esc(p)+'" '+(p===current?'checked':'')+'> Image '+(i+1)+'</span></label>').join('');return foundry.applications.api.DialogV2.prompt({window:{title:'ShadowNet — Galerie'},position:{width:Math.min(850,window.innerWidth-40)},content:'<p><label><input type="radio" name="asset" value="" '+(!current?'checked':'')+'> Aucune illustration</label></p><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:12px;max-height:500px;overflow:auto">'+items+'</div><p>'+Math.min(files.length,200)+' images affichées.</p>',ok:{label:'Sélectionner',callback:(event,button)=>button.form.querySelector('input[name=asset]:checked')?.value},rejectClose:false});}

function designTitle(v){return clean(v).replace(/^ShadowNet\s*[—–:-]\s*/i,'')||clean(v);}
async function designFigure(files,caption,cover=false,previous={}){const src=await imageGallery(files,previous.src||'');if(src==null)return null;if(!src)return {src:'',caption:'',format:'full'};const a=await foundry.applications.api.DialogV2.prompt({window:{title:'ShadowNet — Présentation de l’illustration'},content:'<img src="'+esc(mediaPath(src))+'" style="max-width:100%;height:160px;object-fit:contain"><label>Légende <input name="caption" value="'+esc(previous.caption??caption??'')+'"></label><label>Format <select name="format">'+[['full','Pleine largeur'],['half','Demi-largeur'],['portrait','Portrait']].map(([k,v])=>'<option value="'+k+'" '+(k===(previous.format||'full')?'selected':'')+'>'+v+'</option>').join('')+'</select></label>',ok:{label:'Valider',callback:(e,b)=>({src,caption:b.form.elements.caption.value,format:b.form.elements.format.value})},rejectClose:false});return a??null;}
function renderDesignFigure(a,title){if(!a?.src)return '';const width={full:'100%',half:'50%',portrait:'38%'}[a.format]||'100%';return '<figure><img src="'+esc(mediaPath(a.src))+'" alt="'+esc(a.caption||title)+'" style="width:'+width+';max-width:100%;height:auto;display:block;margin:0 auto">'+(a.caption?'<figcaption>'+esc(a.caption)+'</figcaption>':'')+'</figure>';}
function designBody(d,choices){const model=editorialModels[d.model],title=designTitle(d.title);let body='<p><strong>SHADOWNET // '+esc(model.label.toUpperCase())+'</strong></p><p><em>'+esc(d.byline||'Observatoire du Sixième Monde — 2080')+'</em></p><hr>'+renderDesignFigure(choices.cover,title);if(d.intro)body+='<blockquote>'+esc(d.intro)+'</blockquote>';for(let i=0;i<d.sections.length;i++){const sec=d.sections[i];body+='<h2>'+esc(clean(sec.title))+'</h2>'+html(sec.body)+renderDesignFigure(choices.sections[i],title);for(const box of sec.callouts||[]){const label={note:'Repère documentaire',quote:'Citation',testimony:'Témoignage',warning:'Avertissement'}[box.type];if(label)body+='<blockquote><p><strong>'+esc(label+(box.title?' — '+box.title:''))+'</strong></p>'+html(box.body)+'</blockquote>';}}if(d.sources?.length)body+='<hr><h2>Références documentaires</h2><ul>'+d.sources.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>';return rich(body);}

async function aiPublishing(existing=null){if(!game.user.isGM||editorialBusy)return;editorialBusy=true;try{const raw=existing?JSON.stringify(existing.getFlag('anarchy-bridge','aiDraft')):await foundry.applications.api.DialogV2.prompt({window:{title:'ShadowNet — AI Publishing'},position:{width:750},content:'<p>Coller le dossier JSON préparé par ChatGPT.</p><textarea name="draft" rows="16" style="width:100%"></textarea>',ok:{label:'Composer',callback:(event,button)=>button.form.elements.draft.value},rejectClose:false});if(!raw)return;if(raw.length>100000)throw Error('Dossier trop long');const d=validateDraft(JSON.parse(raw));const model=editorialModels[d.model];const title=designTitle(d.title);const folder=editorialFolder(model);let files=[];try{files=(await browseMedia({source:await studioSource(),path:'worlds/'+game.world.id+'/shadownet-media'})).files.filter(p=>/\.(png|jpe?g|webp|gif)$/i.test(p));}catch(e){ui.notifications.warn(e.message);}const previous=existing?.getFlag('anarchy-bridge','designChoices')||{};const choices={cover:null,sections:{}};if(d.cover){choices.cover=await designFigure(files,typeof d.cover==='string'?d.cover:'',true,previous.cover||{});if(choices.cover==null)return;}for(let i=0;i<d.sections.length;i++){const sec=d.sections[i];if(sec.illustration){choices.sections[i]=await designFigure(files,typeof sec.illustration==='string'?sec.illustration:'',false,previous.sections?.[i]||{});if(choices.sections[i]==null)return;}}const body=designBody(d,choices);const ok=await foundry.applications.api.DialogV2.confirm({window:{title:'ShadowNet — Aperçu AI Publishing'},position:{width:Math.min(900,window.innerWidth-40)},content:'<p>Destination : '+esc(folder.name)+' — privé</p><div style="max-height:500px;overflow:auto">'+body+'</div>',rejectClose:false});if(!ok||!game.user.isGM)return;let j=existing;if(j){const p=j.pages.find(p=>p.getFlag('anarchy-bridge','aiBody'));if(!p)throw Error('Page du brouillon introuvable');await p.update({'text.content':body});await j.update({'flags.anarchy-bridge.aiState':'composed','flags.anarchy-bridge.designChoices':choices});}else{j=await JournalEntry.create({name:title,folder:folder.id,ownership:{default:0},flags:{'anarchy-bridge':{aiDraft:d,aiState:'composed',designChoices:choices}},pages:[{name:title,type:'text',text:{format:1,content:body},flags:{'anarchy-bridge':{aiBody:true}}}]});}ui.notifications.info('Brouillon créé : '+j.name);return {id:j.id,name:j.name};}catch(e){ui.notifications.error('AI Publishing : '+e.message);}finally{editorialBusy=false;}}


function validateDraft(d){if(!d||typeof d!=='object'||!editorialModels[d.model]||!Array.isArray(d.sections)||!d.sections.length||d.sections.length>50||JSON.stringify(d).length>80000)throw Error('Dossier invalide');clean(d.title);for(const k of ['intro','byline'])if(d[k]!=null&&typeof d[k]!=='string')throw Error('Texte invalide');for(const sec of d.sections){clean(sec.title);html(sec.body);if(sec.illustration!=null&&typeof sec.illustration!=='string'&&typeof sec.illustration!=='boolean')throw Error('Illustration invalide');}if(d.sources!=null&&(!Array.isArray(d.sources)||d.sources.length>50||d.sources.some(x=>typeof x!=='string'||x.length>1000)))throw Error('Références invalides');for(const sec of d.sections){if(sec.callouts!=null&&(!Array.isArray(sec.callouts)||sec.callouts.length>10||sec.callouts.some(x=>!x||!['note','quote','testimony','warning'].includes(x.type)||typeof x.body!=='string'||(x.title!=null&&typeof x.title!=='string'))))throw Error('Encadrés invalides');}if(d.cover!=null&&typeof d.cover!=='string'&&typeof d.cover!=='boolean')throw Error('Couverture invalide');return d;}
async function receiveDraft(a,key){const d=validateDraft(a.draft);const old=Array.from(game.journal).find(j=>j.getFlag('anarchy-bridge','sourceId')===key);if(old)return {id:old.id,reused:true};const folder=editorialFolder(editorialModels[d.model]);const body=rich('<h1>'+esc(d.title)+'</h1><p><strong>Brouillon — illustrations à associer</strong></p>'+html(d.intro||'')+d.sections.map(sec=>'<h2>'+esc(sec.title)+'</h2>'+html(sec.body)).join(''));const j=await JournalEntry.create({name:designTitle(d.title),folder:folder.id,ownership:{default:0},flags:{'anarchy-bridge':{sourceId:key,aiDraft:d,aiState:'pending'}},pages:[{name:designTitle(d.title),type:'text',text:{format:1,content:body},flags:{'anarchy-bridge':{aiBody:true}}}]});return {id:j.id,name:j.name,state:'pending'};}
async function publishingDashboard(){if(!game.user.isGM||editorialBusy)return;try{const drafts=Array.from(game.journal).filter(j=>j.getFlag('anarchy-bridge','aiDraft'));if(!drafts.length){ui.notifications.info('Aucun dossier AI Publishing');return;}const options=drafts.map(j=>'<option value="'+esc(j.id)+'">'+esc(j.name)+' — '+(j.getFlag('anarchy-bridge','aiState')==='pending'?'À composer':'Composé')+'</option>').join('');const a=await foundry.applications.api.DialogV2.prompt({window:{title:'ShadowNet — Direct Publishing'},position:{width:650},content:'<label>Dossier <select name="draft">'+options+'</select></label><label>Action <select name="action"><option value="compose">Composer / recomposer</option><option value="publish">Publier aux joueurs</option><option value="private">Rendre privé</option></select></label>',ok:{label:'Continuer',callback:(e,b)=>({id:b.form.elements.draft.value,action:b.form.elements.action.value})},rejectClose:false});if(!a)return;const j=journal(a.id);if(!j.getFlag('anarchy-bridge','aiDraft'))throw Error('Dossier invalide');if(a.action==='compose')return await aiPublishing(j);if(a.action==='publish'&&j.getFlag('anarchy-bridge','aiState')!=='composed')throw Error('Composer le dossier avant publication');const level=a.action==='publish'?2:0;if(!await foundry.applications.api.DialogV2.confirm({window:{title:'ShadowNet — Permissions'},content:'<p>'+esc(j.name)+' : '+(level?'accès observateur par défaut':'accès privé par défaut')+'. Les permissions individuelles restent inchangées.</p>',rejectClose:false}))return;await j.update({'ownership.default':level});ui.notifications.info('Permissions mises à jour');}catch(e){ui.notifications.error('Direct Publishing : '+e.message);}}

let multimediaBusy=false;
const avTypes={mp3:'audio',ogg:'audio',wav:'audio',mp4:'video',webm:'video'};
async function localAV(file){if(!game.user.isGM)throw Error('MJ uniquement');const ext=file?.name.split('.').pop().toLowerCase();if(!Object.hasOwn(avTypes,ext)||!file.size||file.size>20*1024*1024)throw Error('MP3, OGG, WAV, MP4 ou WebM — 20 Mio maximum');const bytes=await file.arrayBuffer();const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');const name=hash+'.'+ext;const source=await studioSource(),root='worlds/'+game.world.id,path=root+'/shadownet-media',F=picker();const parent=await F.browse(source,root);if(!(parent.dirs||[]).some(d=>d.replace(/\/$/,'').split('/').pop()==='shadownet-media'))await F.createDirectory(source,path);const b=await F.browse(source,path);const existing=(b.files||[]).find(p=>p.split('/').pop()===name);if(existing)return {path:mediaPath(existing),hash,reused:true};const result=await F.upload(source,path,new File([bytes],name,{type:mimeMap[ext]}),{}, {notify:false});if(!result?.path)throw Error('Adresse du média indisponible');return {path:mediaPath(result.path),hash,reused:false};}
async function multimedia(){if(!game.user.isGM||multimediaBusy)return;multimediaBusy=true;try{let files=[];try{files=(await browseMedia({source:await studioSource(),path:'worlds/'+game.world.id+'/shadownet-media'})).files;}catch(e){ui.notifications.warn('Bibliothèque : '+e.message);}const av=files.filter(p=>Object.hasOwn(avTypes,p.split('.').pop().toLowerCase()));const images=files.filter(p=>/\.(png|jpe?g|webp|gif)$/i.test(p));const journals=Array.from(game.journal).sort((a,b)=>a.name.localeCompare(b.name));const opts=av.map((p,i)=>'<option value="'+esc(p)+'">'+esc(avTypes[p.split('.').pop().toLowerCase()]+' '+(i+1)+' — '+p.split('/').pop().slice(0,16))+'</option>').join('');const a=await foundry.applications.api.DialogV2.prompt({window:{title:'ShadowNet — Multimedia Studio'},position:{width:Math.min(760,window.innerWidth-40)},content:'<p>Communication audio ou vidéo. Import local ou média existant.</p><label>Titre <input name="title" maxlength="200" style="width:100%"></label><label>Expéditeur <input name="sender" style="width:100%"></label><label>Fichier local <input type="file" name="file" accept=".mp3,.ogg,.wav,.mp4,.webm"></label><label>Ou média existant <select name="asset"><option value="">Aucun</option>'+opts+'</select></label><label>Destination <select name="target"><option value="">Nouvelle communication privée</option><option value="storage">Stockage uniquement</option>'+journals.map(j=>'<option value="'+esc(j.id)+'">'+esc(j.name)+'</option>').join('')+'</select></label><label><input type="checkbox" name="portrait"> Associer un portrait de la galerie</label><label>Transcription / contexte <textarea name="transcript" rows="8" style="width:100%"></textarea></label><p>Fichiers locaux : 20 Mio maximum. Les médias Forge peuvent être accessibles par leur URL.</p>',ok:{label:'Préparer',callback:(e,b)=>{const f=b.form.elements;return {title:f.title.value,sender:f.sender.value,file:f.file.files[0],asset:f.asset.value,target:f.target.value,portrait:f.portrait.checked,transcript:f.transcript.value};}},rejectClose:false});if(!a)return;if(Boolean(a.file)===Boolean(a.asset))throw Error('Choisir exactement un fichier ou un média existant');const title=a.target==='storage'?'':clean(a.title);const ext=(a.file?.name||a.asset).split('.').pop().toLowerCase();if(!Object.hasOwn(avTypes,ext))throw Error('Format non compatible');const type=avTypes[ext];const j=a.target&&a.target!=='storage'?journal(a.target):null;let folder=null;if(!a.target)folder=editorialFolder({folder:'09 — Communications'});let portrait='';if(a.portrait&&a.target!=='storage'){portrait=await imageGallery(images,'');if(portrait==null)return;}const body=rich('<p><strong>SHADOWNET // COMMUNICATION '+(type==='audio'?'AUDIO':'VIDÉO')+'</strong></p><p><strong>Expéditeur :</strong> '+esc(a.sender||'Inconnu')+'</p>'+ (portrait?'<figure><img src="'+esc(mediaPath(portrait))+'" alt="Portrait" style="width:38%;max-width:100%;height:auto;display:block;margin:0 auto"></figure>':'')+(a.transcript?'<h2>Transcription / contexte</h2>'+html(a.transcript):''));const ok=await foundry.applications.api.DialogV2.confirm({window:{title:'ShadowNet — Confirmer la communication'},content:'<p>Destination : '+esc(j?j.name:a.target==='storage'?'Stockage uniquement':folder.name+' — privé')+'</p>'+(j?'<p>Attention : les nouvelles pages héritent des permissions du journal existant.</p>':'')+body,rejectClose:false});if(!ok||!game.user.isGM)return;const result=a.file?await localAV(a.file):{path:mediaPath(a.asset),reused:true};if(a.target!=='storage'){const pages=[{name:title+' — Contexte',type:'text',text:{format:1,content:body}},{...pageData({type,src:result.path},title+' — Enregistrement')}];if(j){if(j.pages.some(p=>recordingOf(p)?.type===type&&recordingOf(p)?.src===result.path))throw Error('Ce média est déjà associé à ce journal');await j.createEmbeddedDocuments('JournalEntryPage',pages);}else await JournalEntry.create({name:title,folder:folder.id,ownership:{default:0},pages});}await foundry.applications.api.DialogV2.prompt({window:{title:'Multimedia Studio — Terminé'},content:'<p>'+esc(result.reused?'Média réutilisé':'Média transféré')+'</p><label>Adresse <input readonly value="'+esc(result.path)+'"></label>',ok:{label:'Fermer'},rejectClose:false});return result;}catch(e){ui.notifications.error('Multimedia Studio : '+e.message);}finally{multimediaBusy=false;}}


let cinematicBusy=false, incomingBusy=false;
const incomingQueue=[];
const receivedCalls=new Set();
async function cinematic(){if(!game.user.isGM||cinematicBusy)return;cinematicBusy=true;try{
const recordings=Array.from(game.journal).flatMap(j=>Array.from(j.pages).map(p=>({label:j.name+' / '+p.name,media:recordingOf(p)})).filter(r=>r.media));
let browseError='';try{const b=await browseMedia({source:await studioSource(),path:'worlds/'+game.world.id+'/shadownet-media'});const seen=new Set(recordings.map(r=>r.media.src));for(const p of b.files){const ext=p.split('.').pop().toLowerCase();if(!Object.hasOwn(avTypes,ext))continue;try{const media=validatedMedia({type:avTypes[ext],src:p});if(seen.has(media.src))continue;seen.add(media.src);recordings.push({label:'Bibliothèque / '+(media.type==='audio'?'Audio':'Vidéo')+' — '+p.split('/').pop().slice(0,16),media});}catch{}}}catch(e){browseError=e.message;}
if(!recordings.length){ui.notifications.warn('Aucun audio ou vidéo disponible. Importe un fichier dans Multimedia Studio.'+(browseError?' Bibliothèque : '+browseError:''));return;}
const users=Array.from(game.users).filter(u=>!u.isGM&&u.active);
if(!users.length)ui.notifications.info('Aucun joueur connecté : aperçu MJ disponible.');
const a=await foundry.applications.api.DialogV2.prompt({window:{title:'ShadowNet — Régie des communications'},position:{width:720},content:'<label>Enregistrement <select name="recording">'+recordings.map(({label},i)=>'<option value="'+i+'">'+esc(label)+'</option>').join('')+'</select></label><label>Expéditeur <input name="sender" value="Identité inconnue" maxlength="120"></label><label><input type="checkbox" name="portrait"> Choisir un portrait</label><p>Destinataires connectés</p>'+users.map(u=>'<label style="display:block"><input type="checkbox" name="recipient" value="'+esc(u.id)+'"> '+esc(u.name)+'</label>').join('')+'<label><input type="checkbox" name="preview" '+(!users.length?'checked':'')+'> Aperçu MJ uniquement</label><p>Un message privé sera conservé dans le chat. Les fichiers Forge restent accessibles par leur adresse.</p>',ok:{label:'Préparer l’appel',callback:(e,b)=>({index:Number(b.form.elements.recording.value),sender:b.form.elements.sender.value,portrait:b.form.elements.portrait.checked,preview:b.form.elements.preview.checked,recipients:Array.from(b.form.querySelectorAll('input[name=recipient]:checked')).map(x=>x.value)})},rejectClose:false});if(!a)return;
const rec=recordings[a.index];const recipients=a.recipients.filter(id=>game.users.get(id)?.active&&!game.users.get(id)?.isGM);if(!rec||(!a.preview&&!recipients.length))throw Error('Sélectionner un enregistrement et un destinataire, ou Aperçu MJ');const src=rec.media.src;let portrait='';if(a.portrait){const files=(await browseMedia({source:await studioSource(),path:'worlds/'+game.world.id+'/shadownet-media'})).files.filter(p=>/\.(png|jpe?g|webp|gif)$/i.test(p));portrait=await imageGallery(files,'');if(portrait==null)return;}
const sender=clean(a.sender||'Identité inconnue');if(a.preview){incomingQueue.push({sender,src,type:rec.media.type,portrait:portrait?mediaPath(portrait):''});await playIncoming();return;}const ok=await foundry.applications.api.DialogV2.confirm({window:{title:'ShadowNet — Déclencher l’appel'},content:'<p>'+esc(sender)+' — '+esc(rec.label)+'</p><p>Destinataires : '+esc(recipients.map(id=>game.users.get(id).name).join(', '))+'</p>',rejectClose:false});if(!ok||!game.user.isGM)return;
await ChatMessage.create({content:'<p><strong>SHADOWNET // COMMUNICATION PRIVÉE</strong></p><p>'+esc(sender)+'</p>',whisper:recipients,flags:{'anarchy-bridge':{cinematic:{sender,src,type:rec.media.type,portrait:portrait?mediaPath(portrait):'',issued:Date.now()}}}});ui.notifications.info('Communication envoyée à '+recipients.length+' joueur(s).');
}catch(e){ui.notifications.error('Cinematic Communications : '+e.message);}finally{cinematicBusy=false;}}
async function playIncoming(){if(incomingBusy)return;incomingBusy=true;try{while(incomingQueue.length){const a=incomingQueue.shift();try{const accepted=await foundry.applications.api.DialogV2.prompt({window:{title:'ShadowNet — Communication'},position:{width:Math.min(900,window.innerWidth-40)},content:'<div style="background:#111a20;color:#e8eef2;border:1px solid #35424a;border-radius:16px;padding:18px;text-align:center;font-family:Arial,sans-serif"><div style="text-align:left;color:#70cbd6;font-size:20px;font-weight:bold;margin-bottom:16px"><i class="fas fa-phone"></i> SHADOWNET // APPEL ENTRANT</div>'+(a.portrait?'<img src="'+esc(a.portrait)+'" style="width:100%;aspect-ratio:16/9;object-fit:cover;border:0;border-radius:14px;max-height:48vh">':'<div style="padding:55px;color:#70cbd6;font-size:50px"><i class="fas fa-user-secret"></i></div>')+'<p style="font-size:23px;font-weight:bold;margin:16px 0">'+esc(a.sender)+'</p><p style="color:#70cbd6;margin:16px 0">CANAL PRIVÉ</p><div style="display:grid;grid-template-columns:1fr 1fr;gap:12px"><button type="button" data-call="yes" style="background:#21634d;color:white;border:0;border-radius:9px;min-height:80px;font-size:18px"><i class="fas fa-phone"></i> Décrocher</button><button type="button" data-call="no" style="background:#7b3038;color:white;border:0;border-radius:9px;min-height:80px;font-size:18px"><i class="fas fa-phone-slash"></i> Refuser</button></div></div><input type="hidden" name="accepted" value="no">',ok:{label:'Fermer',callback:(e,b)=>b.form.elements.accepted.value==='yes'},render:(event,dialog)=>{const root=dialog.element;for(const btn of root.querySelectorAll('[data-call]'))btn.addEventListener('click',()=>{const form=btn.closest('form');if(!form)return;form.elements.accepted.value=btn.dataset.call;const submit=form.querySelector('button[type="submit"]');if(submit)submit.click();else form.requestSubmit();});},rejectClose:false});if(!accepted)continue;const tag=a.type==='video'?'video':'audio';await foundry.applications.api.DialogV2.prompt({window:{title:'ShadowNet — Transmission'},position:{width:Math.min(900,window.innerWidth-40)},content:'<div style="background:#111a20;color:#e8eef2;border:1px solid #35424a;border-radius:16px;padding:18px;text-align:center"><div style="text-align:left;color:#70cbd6;font-size:20px;font-weight:bold;margin-bottom:16px">SHADOWNET // TRANSMISSION</div>'+(a.portrait&&tag==='audio'?'<img src="'+esc(a.portrait)+'" style="width:100%;aspect-ratio:16/9;object-fit:cover;max-height:48vh;border:0;border-radius:14px">':'')+'<p style="font-size:23px;font-weight:bold">'+esc(a.sender)+'</p><'+tag+' controls preload="metadata" src="'+esc(a.src)+'" style="width:100%;max-height:48vh"></'+tag+'><p style="color:#70cbd6">Appuie sur Lecture pour écouter la transmission.</p></div>',ok:{label:'Raccrocher'},rejectClose:false});}catch(e){ui.notifications.warn('ShadowNet : '+e.message);}}}finally{incomingBusy=false;}}
Hooks.on('createChatMessage',message=>{try{if(!game.ready||game.user.isGM||receivedCalls.has(message.id)||!message.whisper?.includes(game.user.id)||!message.author?.isGM)return;const a=message.getFlag('anarchy-bridge','cinematic');if(!a||!Number.isFinite(a.issued)||Math.abs(Date.now()-a.issued)>120000||!['audio','video'].includes(a.type)||typeof a.sender!=='string')return;const src=validatedMedia({type:a.type,src:a.src}).src;const portrait=a.portrait?pageData({type:'image',src:a.portrait},'Portrait').src:'';receivedCalls.add(message.id);if(receivedCalls.size>500)receivedCalls.delete(receivedCalls.values().next().value);if(incomingQueue.length>=10)return;incomingQueue.push({sender:clean(a.sender),src,type:a.type,portrait});void playIncoming();}catch(e){console.warn('ShadowNet communication ignored',e.message);}});

function previewArgs(a){return JSON.stringify(a,(k,v)=>k==='base64'?'[binary payload: '+String(v).length+' characters]':v,2);}

function journal(id){const j=game.journal.get(String(id));if(!j)throw Error('Journal not found');return j}
async function journalCommand(job,approved=false){const a=job.args||{},cmd=job.command;
if(cmd==='media.browse')return browseMedia(a);
if(cmd==='journals.get')return journal(a.id).toObject();
if(cmd==='folders.list')return Array.from(game.folders).filter(f=>f.type==='JournalEntry').map(f=>({id:f.id,name:f.name,parent:f.folder?.id||null}));
if(!writes.has(cmd))throw Error('Command not allowed');
if(!game.user.isGM||!token)throw Error('Not connected');
if(!approved&&!await foundry.applications.api.DialogV2.confirm({window:{title:'Anarchy Bridge — Autorisation MJ'},content:'<p>'+esc(cmd)+' — '+esc(a.name||a.id||'')+'</p><pre style="white-space:pre-wrap;max-height:300px;overflow:auto">'+esc(previewArgs(a))+'</pre>',rejectClose:false}))throw Error('Refused by GM');
if(!game.user.isGM||!token)throw Error('Disconnected');
if(cmd==='media.upload')return uploadMedia(a);
const flag='anarchy-bridge',key=String(a.sourceId||job.id);
if(cmd==='folders.create'){const parent=a.parent?game.folders.get(String(a.parent)):null;if(a.parent&&(!parent||parent.type!=='JournalEntry'))throw Error('Invalid parent');const name=clean(a.name);const old=Array.from(game.folders).find(f=>f.type==='JournalEntry'&&f.name===name&&(f.folder?.id||null)===(parent?.id||null));if(old)return {id:old.id,reused:true};const f=await Folder.create({name,type:'JournalEntry',folder:parent?.id||null});return {id:f.id,name:f.name}}
if(cmd==='journals.create'&&a.draft!==undefined)return receiveDraft(a,key);
if(cmd==='journals.create'){const old=Array.from(game.journal).find(j=>j.getFlag(flag,'sourceId')===key);if(old)return {id:old.id,reused:true};const folder=a.folder?game.folders.get(String(a.folder)):null;if(a.folder&&(!folder||folder.type!=='JournalEntry'))throw Error('Invalid folder');const name=clean(a.name);const j=await JournalEntry.create({name,folder:folder?.id||null,ownership:{default:0},flags:{[flag]:{sourceId:key}},pages:a.body===undefined&&a.html===undefined&&a.src===undefined?[]:[pageData(a,name)]});return {id:j.id,name:j.name,pages:j.pages.size}}
const j=journal(a.id);
if(cmd==='journals.update'){const before=j.toObject();await j.update({name:clean(a.name)});return {id:j.id,before}}
if(cmd==='pages.create'){const old=Array.from(j.pages).find(p=>p.getFlag(flag,'sourceId')===key);if(old)return {id:old.id,reused:true};const [p]=await j.createEmbeddedDocuments('JournalEntryPage',[{...pageData(a,clean(a.name)),flags:{[flag]:{sourceId:key}}}]);return {id:p.id,journal:j.id}}
if(cmd==='pages.update'){const p=j.pages.get(String(a.pageId));if(!p||p.type!=='text')throw Error('Text page not found');const before=p.toObject();await p.update({name:clean(a.name),'text.content':a.html!==undefined?rich(a.html):html(a.body),'text.format':1});return {id:p.id,before}}
if(cmd==='permissions.set'){if(![0,2].includes(a.level))throw Error('Invalid level');const before=j.toObject().ownership;await j.update({'ownership.default':a.level});return {id:j.id,before,level:a.level}}
}
let URL_BASE, KEY;
let lastError=null,failures=0,pendingReport=null;
let token=null,refreshToken=null,expiresAt=0,timer=null,busy=false,generation=0;
function session(auth){if(!auth.access_token||!auth.refresh_token)throw Error('Invalid session');token=auth.access_token;refreshToken=auth.refresh_token;expiresAt=Date.now()+1000*Number(auth.expires_in||3600);}
async function renew(){if(Date.now()<expiresAt-60000)return;const g=generation;const auth=await request('/auth/v1/token?grant_type=refresh_token','POST',{refresh_token:refreshToken});if(g!==generation)throw Error('Session stopped');session(auth);}
async function request(path,method='GET',body){const r=await fetch(URL_BASE+path,{method,headers:{apikey:KEY,...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json',Prefer:'return=representation'},...(body===undefined?{}:{body:JSON.stringify(body)})});if(!r.ok){const e=await r.json().catch(()=>({}));throw Error(path.split('?')[0]+' HTTP '+r.status+' — '+String(e.error_code||e.code||e.msg||e.message||e.error_description||'Réponse rejetée').slice(0,200));}return r.json();}
const list=(collection)=>Array.from(collection).slice(0,500).map(x=>({id:x.id,name:x.name,type:x.type}));
async function execute(job){const a=job.args||{};switch(job.command){case 'ping':return {pong:true,world:game.world.id};case 'world.info':return {world:game.world.id,title:game.world.title,foundry:game.version,system:game.system.id,systemVersion:game.system.version,bridgeVersion:'0.9.0'};case 'actors.list':return list(game.actors);case 'actors.get':{const actor=game.actors.get(String(a.id));if(!actor)throw Error('Actor not found');return actor.toObject();}case 'packs.list':return Array.from(game.packs).map(p=>({id:p.collection,label:p.metadata.label,type:p.documentName}));case 'packs.index':{const p=game.packs.get(String(a.id));if(!p)throw Error('Pack not found');const idx=await p.getIndex();return Array.from(idx).slice(0,1000).map(x=>({id:x._id,name:x.name,type:x.type}));}case 'journals.list':return list(game.journal);case 'scenes.list':return list(game.scenes);default:return journalCommand(job);}}
async function batch(job){const ops=job.args?.operations;if(!Array.isArray(ops)||!ops.length||ops.length>20||JSON.stringify(ops).length>3000000||ops.some(o=>!o||!writes.has(o.command)||!o.args||typeof o.args!=='object'))throw Error('Invalid batch');const g=generation;const approved=await foundry.applications.api.DialogV2.confirm({window:{title:'Anarchy Bridge — Lot de '+ops.length+' opérations'},content:'<p>Autoriser uniquement les opérations ci-dessous ? Arrêt au premier échec.</p><pre style="white-space:pre-wrap;max-height:400px;overflow:auto">'+esc(previewArgs(ops))+'</pre>',rejectClose:false});if(!approved)throw Error('Refused by GM');const results=[];for(let i=0;i<ops.length;i++){try{if(g!==generation||!token||!game.user.isGM)throw Error('Disconnected');await renew();const o=ops[i];results.push({index:i,status:'done',result:await journalCommand({id:job.id+':'+i,command:o.command,args:o.args},true)});}catch(e){results.push({index:i,status:'error',error:String(e.message)});break;}}return {complete:results.length===ops.length&&results.every(r=>r.status==='done'),results};}
async function poll(){if(busy||!token||!game.user.isGM)return;busy=true;try{await renew();if(pendingReport){await request(pendingReport.path,'PATCH',pendingReport.body);pendingReport=null;}const jobs=await request('/rest/v1/bridge_jobs?status=eq.pending&world=eq.'+encodeURIComponent(game.world.id)+'&order=created_at.asc&limit=1');for(const j of jobs){const path='/rest/v1/bridge_jobs?id=eq.'+j.id;const claimed=await request(path+'&status=eq.pending','PATCH',{status:'running'});if(!claimed.length)continue;let result,status;try{result=j.command==='batch.execute'?await batch(j):await execute(j);status=result?.complete===false?'error':'done';if(JSON.stringify(result).length>1000000)throw Error('Result too large');}catch(e){result={error:String(e.message)};status='error';}pendingReport={path:path+'&status=eq.running',body:{status,result,finished_at:new Date().toISOString()}};await renew();await request(pendingReport.path,'PATCH',pendingReport.body);pendingReport=null;}failures=0;lastError=null;}catch(e){lastError=String(e.message);failures++;if(/HTTP (400|401|403)\b/.test(lastError)){stop();ui.notifications.error('Anarchy Bridge: '+lastError);}else if(failures===1){ui.notifications.warn('Anarchy Bridge: nouvelle tentative automatique — '+lastError);}}finally{busy=false;}}
function stop(){generation++;clearInterval(timer);timer=null;token=null;refreshToken=null;expiresAt=0;}
async function start(prefilledEmail){if(!game.user.isGM||busy)return;URL_BASE=game.settings.get('anarchy-bridge','url').trim().replace(/\/$/,'');KEY=game.settings.get('anarchy-bridge','key').trim();if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(URL_BASE)||!KEY){ui.notifications.error('Configurer URL et clé publique Supabase');return;}const email=typeof prefilledEmail==='string'&&prefilledEmail.trim()?prefilledEmail.trim():window.prompt('Anarchy Bridge — adresse du compte MJ Supabase');if(!email)return;const password=await foundry.applications.api.DialogV2.prompt({window:{title:'Anarchy Bridge'},content:'<label>Mot de passe Supabase <input type="password" name="password" autocomplete="current-password"></label>',ok:{callback:(event,button)=>button.form.elements.password.value},rejectClose:false});if(!password)return;stop();try{const auth=await request('/auth/v1/token?grant_type=password','POST',{email:email.trim(),password});session(auth);const membership=await request('/rest/v1/members?select=role');if(!membership.some(m=>m.role==='gm'))throw Error('Compte non MJ');timer=setInterval(poll,10000);ui.notifications.info('Anarchy Bridge connecté');await poll();}catch(e){stop();ui.notifications.error('Anarchy Bridge: '+e.message);}}


let audioStudioBusy=false;
async function audioRequest(body){
 if(!game.user.isGM||!token)throw Error('Connecter Anarchy Bridge avec le compte MJ');
 await renew();
 const r=await fetch(URL_BASE+'/functions/v1/anarchy-audio',{method:'POST',headers:{apikey:KEY,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!r.ok){const e=await r.json().catch(()=>({}));throw Error(e.error||'Audio Studio HTTP '+r.status);}
 return r;
}
async function audioStudio(){
 if(!game.user.isGM||audioStudioBusy)return;audioStudioBusy=true;
 let url='';
 try{
 const status=await (await audioRequest({action:'status'})).json();
 if(!status.configured)throw Error('Ajouter ELEVENLABS_API_KEY dans les secrets Edge Functions Supabase. Ne pas saisir la clé dans Foundry.');
 let voices=[],next=null,voiceError='';
 try{for(let i=0;i<10;i++){const data=await (await audioRequest({action:'voices',next_page_token:next})).json();voices.push(...data.voices);next=data.next_page_token;if(!next)break;}}catch(e){voiceError=e.message;}
 const actors=Array.from(game.actors).sort((a,b)=>a.name.localeCompare(b.name));
 const voicesOptions=voices.sort((a,b)=>a.name.localeCompare(b.name)).map(v=>'<option value="'+esc(v.id)+'">'+esc(v.name)+'</option>').join('');
 const a=await foundry.applications.api.DialogV2.prompt({
 window:{title:'Anarchy Audio Studio'},position:{width:Math.min(800,window.innerWidth-40)},
 content:'<p><strong>SHADOWNET // AUDIO STUDIO</strong> — Génération privée MJ</p><p>La génération consomme des crédits ElevenLabs. Les brouillons ne sont pas publiés automatiquement.</p>'+(voiceError?'<p>'+esc(voiceError)+' — saisie manuelle du Voice ID possible.</p>':'')+'<label>Type <select name="kind"><option value="speech">Dialogue / témoignage</option><option value="sfx">Ambiance / effet sonore (30 s max.)</option></select></label><label>Titre <input name="title" maxlength="160" placeholder="A02 — Message d’Helena"></label><label>PNJ (optionnel) <select name="actor"><option value="">Aucun</option>'+actors.map(v=>'<option value="'+esc(v.id)+'">'+esc(v.name)+'</option>').join('')+'</select></label><label>Voix ElevenLabs <select name="voice"><option value="">Choisir une voix</option>'+voicesOptions+'</select></label><label>Voice ID manuel / mémorisé <input name="manual" maxlength="100"></label><label><input type="checkbox" name="remember"> Mémoriser cette voix sur le PNJ après sauvegarde</label><label>Modèle vocal <select name="model"><option value="eleven_v3">Eleven v3 — expressif, balises émotionnelles</option><option value="eleven_multilingual_v2">Multilingual v2</option><option value="eleven_flash_v2_5">Flash v2.5</option></select></label><label>Durée effet sonore (secondes) <input name="duration" type="number" min="0.5" max="30" step="0.5" value="15"></label><label>Texte / prompt <textarea name="script" rows="9" maxlength="3000" placeholder="[whispering] Eleanor… c’est moi." style="width:100%"></textarea></label>',
 render:(e,d)=>{const root=d.element;const actor=root.querySelector('[name=actor]'),manual=root.querySelector('[name=manual]'),voice=root.querySelector('[name=voice]'),kind=root.querySelector('[name=kind]');actor.addEventListener('change',()=>{manual.value=game.actors.get(actor.value)?.getFlag('anarchy-bridge','elevenVoice')||'';voice.value='';});voice.addEventListener('change',()=>{if(voice.value)manual.value='';});kind.addEventListener('change',()=>{root.querySelector('[name=script]').maxLength=kind.value==='sfx'?1000:3000;});},
 ok:{label:'Préparer la génération',callback:(e,b)=>{const f=b.form.elements;return {kind:f.kind.value,title:f.title.value,actor:f.actor.value,voice:f.manual.value.trim()||f.voice.value,remember:f.remember.checked,model:f.model.value,duration:Number(f.duration.value),script:f.script.value.trim()};}},rejectClose:false});
 if(!a)return;
 const title=clean(a.title);
 if(!a.script||a.script.length>(a.kind==='speech'?3000:1000))throw Error('Texte absent ou trop long');
 if(a.kind==='speech'&&!/^[A-Za-z0-9_-]{1,100}$/.test(a.voice))throw Error('Choisir une voix ou renseigner son identifiant');
 if(a.kind==='sfx'&&(!Number.isFinite(a.duration)||a.duration<.5||a.duration>30))throw Error('Durée invalide');
 const ok=await foundry.applications.api.DialogV2.confirm({window:{title:'ElevenLabs — confirmer la génération'},content:'<p>'+esc(title)+'</p><p>'+esc(a.kind==='speech'?a.script.length+' caractères — '+a.model:a.duration+' secondes d’effet sonore')+'</p><p>Cette opération utilise des crédits ElevenLabs. Générer maintenant ?</p>',rejectClose:false});
 if(!ok)return;
 const r=await audioRequest(a.kind==='speech'?{action:'speech',voice_id:a.voice,model_id:a.model,text:a.script}:{action:'sfx',text:a.script,duration:a.duration});
 const blob=await r.blob();if(!blob.size||blob.size>20*1024*1024)throw Error('Audio vide ou trop volumineux');
 url=URL.createObjectURL(blob);
 const cost=r.headers.get('x-audio-cost');
 const actor=game.actors.get(a.actor);
 const save=await foundry.applications.api.DialogV2.prompt({window:{title:'Audio Studio — Préécoute'},content:'<p><strong>'+esc(title)+'</strong></p><audio controls preload="metadata" style="width:100%" src="'+esc(url)+'"></audio>'+(cost?'<p>Coût communiqué : '+esc(cost)+'</p>':'')+'<p>Le fichier ne sera importé qu’après validation. Les crédits de génération ont déjà été consommés.</p><label>Destination <select name="dest"><option value="storage">Bibliothèque seulement</option><option value="private">Nouvelle communication privée (MJ)</option></select></label>',ok:{label:'Enregistrer',callback:(e,b)=>b.form.elements.dest.value},rejectClose:false});
 if(!save)return;
 const result=await localAV(new File([blob],'audio.mp3',{type:'audio/mpeg'}));
 if(a.kind==='speech'&&a.remember&&actor)await actor.setFlag('anarchy-bridge','elevenVoice',a.voice);
 if(save==='private'){
 const folder=editorialFolder({folder:'09 — Communications'});
 let portrait='';try{if(actor?.img)portrait=mediaPath(actor.img);}catch{}
 const body=rich('<p><strong>SHADOWNET // COMMUNICATION AUDIO</strong></p><p><strong>Expéditeur :</strong> '+esc(actor?.name||'Inconnu')+'</p>'+(portrait?'<figure><img src="'+esc(portrait)+'" alt="Portrait" style="width:38%;max-width:100%"></figure>':'')+'<h2>Transcription / contexte</h2>'+html(a.script));
 await JournalEntry.create({name:title,folder:folder.id,ownership:{default:0},pages:[{name:title+' — Contexte',type:'text',text:{format:1,content:body}},pageData({type:'audio',src:result.path},title+' — Enregistrement')]});
 }
 await foundry.applications.api.DialogV2.prompt({window:{title:'Audio Studio — Enregistré'},content:'<p>Fichier disponible dans la bibliothèque et la régie des communications.</p><p>Les URL des médias Forge peuvent être accessibles en dehors du journal.</p><label>Adresse <input readonly value="'+esc(result.path)+'"></label>',ok:{label:'Fermer'},rejectClose:false});
 }catch(e){ui.notifications.error('Audio Studio : '+e.message);}finally{if(url)URL.revokeObjectURL(url);audioStudioBusy=false;}
}


let diagnosticStudioBusy=false;
async function diagnosticStudio(){
 if(!game.user.isGM||diagnosticStudioBusy)return;
 diagnosticStudioBusy=true;
 try{
 const errors=[];
 const shape=(v,depth=0)=>{
  if(v===null)return 'null';
  if(depth>=12)return Array.isArray(v)?'array':'object';
  if(Array.isArray(v))return {type:'array',examples:v.slice(0,3).map(x=>shape(x,depth+1))};
  if(typeof v==='object')return Object.fromEntries(Object.entries(v).slice(0,250).map(([k,x])=>[k,shape(x,depth+1)]));
  return typeof v;
 };
 const describe=d=>{const o=d.toObject();return {type:d.type||null,fields:shape(o),system:shape(o.system||{}),embeddedItems:(o.items||[]).slice(0,40).map(i=>({type:i.type,system:shape(i.system||{})}))};};
 const groups={};
 for(const [kind,collection] of [['Actor',game.actors],['Item',game.items],['Scene',game.scenes]]){
  const samples={};
  for(const d of collection||[]){const t=d.type||'default';if(!samples[t])try{samples[t]=describe(d);}catch(e){errors.push(kind+' : lecture impossible');}}
  const types=nativeTypes(kind);
  const models=CONFIG[kind]?.dataModels||{};
  const defaults={};
  for(const [t,Model] of Object.entries(models))try{defaults[t]=shape(new Model().toObject());}catch(e){errors.push(kind+' / '+t+' : modèle par défaut indisponible');}
  groups[kind]={count:collection?.size??0,types,modelTypes:Object.keys(models),defaults,samples};
 }
 const packs=[];
 for(const p of game.packs){if(!['Actor','Item','Scene'].includes(p.documentName))continue;
  const entry={id:p.collection,documentName:p.documentName,locked:p.locked,types:{},samples:{}};
  try{const index=await p.getIndex({fields:['type']});entry.count=index.size;
   for(const i of index){const t=i.type||'default';entry.types[t]=(entry.types[t]||0)+1;if(!Object.hasOwn(entry.samples,t)){entry.samples[t]=null;try{const d=await p.getDocument(i._id);if(d)entry.samples[t]=describe(d);}catch(e){errors.push(p.collection+' / '+t+' : lecture impossible');}}}
  }catch(e){errors.push(p.collection+' : index indisponible');}
  packs.push(entry);
 }
 let storage={source:null,readable:false,writeTest:'not performed'};
 try{storage.source=await studioSource();await picker().browse(storage.source,'');storage.readable=true;}catch(e){errors.push('Stockage : lecture indisponible');}
 const report={schemaVersion:1,generatedAt:new Date().toISOString(),versions:{bridge:game.modules.get('anarchy-bridge')?.version,foundry:game.version,system:game.system.id,systemVersion:game.system.version},bridge:{connected:Boolean(token),busy,failures,pendingReport:Boolean(pendingReport)},permissions:{isGM:game.user.isGM},storage,groups,packs,errors,notes:['Read-only; no write or network authentication test.','Field shapes only; no document names, text, credentials or scalar values.']};
 const json=JSON.stringify(report,null,2);
 const choice=await foundry.applications.api.DialogV2.prompt({window:{title:'Anarchy Bridge — Diagnostic Studio'},position:{width:Math.min(850,window.innerWidth-40)},content:'<p><strong>Diagnostic en lecture seule</strong> — '+packs.length+' compendiums inspectés, '+errors.length+' avertissements.</p><p>Le rapport contient les structures des données, pas les valeurs des fiches. Vérifiez-le avant partage.</p><textarea readonly rows="18" style="width:100%;font-family:monospace">'+esc(json)+'</textarea>',ok:{label:'Exporter JSON',callback:()=>true},rejectClose:false});
 if(choice){const url=URL.createObjectURL(new Blob([json],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='anarchy-bridge-diagnostic.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 }catch(e){ui.notifications.error('Diagnostic Studio : '+e.message);}finally{diagnosticStudioBusy=false;}
}


function nativeTypes(kind){
 const collect=v=>Array.isArray(v)?v.filter(x=>typeof x==='string'):v&&typeof v==='object'?Object.keys(v):[];
 const types=[...collect(game.documentTypes?.[kind]),...collect(game.system.documentTypes?.[kind]),...Object.keys(CONFIG[kind]?.dataModels||{}),...Object.keys(game.system.template?.[kind]||{}).filter(x=>x!=='types'&&x!=='templates'),...collect(game.system.template?.[kind]?.types)];
 return [...new Set(types)].filter(t=>t&&t!=='base');
}

let nativeBusy=false;
let nativeLast=[];
const nativeKinds={Actor:'actors',Item:'items',Scene:'scenes'};
function nativeCheck(input){
 if(!game.user.isGM)throw Error('MJ uniquement');
 if(!Array.isArray(input)||!input.length||input.length>20)throw Error('Tableau de 1 à 20 documents attendu');
 const seen=new Set();
 return input.map((row,i)=>{
  if(!row||!Object.hasOwn(nativeKinds,row.kind)||!row.data||typeof row.data!=='object'||Array.isArray(row.data))throw Error('Document invalide : '+(i+1));
  const kind=row.kind,d=structuredClone(row.data),C=CONFIG[kind].documentClass;
  // Imported document IDs are never reused; preserve system-level IDs.
  for(const k of ['_id','_stats','folder','sort','ownership','flags'])delete d[k];
  if(kind==='Actor'&&d.prototypeToken&&typeof d.prototypeToken==='object'){for(const k of ['_id','actorId','delta','flags','_stats'])delete d.prototypeToken[k];}
  if(kind==='Actor'&&Array.isArray(d.items))for(const item of d.items){if(item&&typeof item==='object')for(const k of ['_id','_stats','folder','sort','ownership','flags'])delete item[k];}

  if(kind==='Actor'&&Array.isArray(d.items))for(const item of d.items){if(item&&typeof item==='object')delete item._id;}

  const allowed=kind==='Actor'?['name','type','system','img','items','prototypeToken']:kind==='Item'?['name','type','system','img']:['name','width','height','background'];
  for(const k of Object.keys(d))if(!allowed.includes(k))throw Error('v0.12.2 — champ document interdit : '+k);
  if(typeof d.name!=='string'||!d.name.trim()||d.name.length>150)throw Error('Nom invalide');
  d.name=d.name.trim();
  const key=kind+':'+d.name.toLowerCase();
  if(seen.has(key)||game[nativeKinds[kind]].some(x=>x.name.toLowerCase()===d.name.toLowerCase()))throw Error('Doublon : '+d.name);
  seen.add(key);
  const types=nativeTypes(kind);
  if(kind!=='Scene'&&(!d.type||!types.includes(d.type)))throw Error('Type natif invalide : '+d.type);
  function safe(o,depth=0){if(depth>30)throw Error('Structure trop profonde');if(o&&typeof o==='object')for(const [k,v] of Object.entries(o)){if(['__proto__','constructor','prototype'].includes(k))throw Error('Champ réservé : '+k);safe(v,depth+1);}}
  safe(d);
  if(d.items){if(!Array.isArray(d.items)||d.items.length>100)throw Error('Objets intégrés invalides');for(const item of d.items){for(const k of Object.keys(item))if(!['name','type','system','img'].includes(k))throw Error('v0.12.2 — champ objet intégré interdit : '+k);if(!nativeTypes('Item').includes(item.type)||typeof item.name!=='string'||!item.name.trim())throw Error('Objet intégré invalide');new CONFIG.Item.documentClass(structuredClone(item),{strict:true});}}
  const doc=new C(structuredClone(d),{strict:true});doc.validate({strict:true});
  if(doc.invalid)throw Error('Validation native échouée : '+d.name);
  return {kind,data:d};
 });
}
async function nativeEngine(actorRows=null){
 if(!game.user.isGM||nativeBusy)return;
 nativeBusy=true;
 const D=foundry.applications.api.DialogV2;
 const prompt=(title,content,label,callback)=>D.prompt({window:{title},position:{width:Math.min(800,window.innerWidth-40)},content,ok:{label,callback},rejectClose:false});
 try{
 const mode=actorRows?'import':await prompt('Native Data Engine','<p>Création uniquement. Aucun compendium modifié.</p><select name="mode"><option value="import">Valider et importer JSON</option><option value="test">Tester création / suppression</option><option value="undo">Annuler le dernier lot (session)</option></select>','Continuer',(e,b)=>b.form.elements.mode.value);
 if(!mode)return;
 if(mode==='undo'){
 if(!nativeLast.length)throw Error('Aucun lot à annuler dans cette session');
 const docs=nativeLast.map(r=>({r,d:game[nativeKinds[r.kind]].get(r.id)}));
 if(docs.some(({r,d})=>!d||JSON.stringify(d.toObject())!==r.snapshot))throw Error('Lot modifié ou incomplet : annulation automatique bloquée');
 if(!await D.confirm({window:{title:'Annuler le lot'},content:'<p>Supprimer les '+docs.length+' documents créés, non modifiés ?</p>',rejectClose:false}))return;
 for(const {r,d} of docs){await d.delete();nativeLast=nativeLast.filter(x=>x!==r);}
 ui.notifications.info('Lot annulé');return;
 }
 let rows;
 if(actorRows){rows=actorRows;}else if(mode==='test'){
 const suffix=foundry.utils.randomID();
 rows=['Actor','Item','Scene'].map(kind=>({kind,data:{name:'AB TEST '+kind+' '+suffix,...(kind==='Scene'?{width:1000,height:1000}:{type:nativeTypes(kind)[0]})}}));
 }else{
 const raw=await prompt('Import JSON','<p>Format : tableau de {kind, data}. Types Actor, Item, Scene.</p><textarea name="json" rows="16" style="width:100%" placeholder="[]"></textarea>','Valider',(e,b)=>b.form.elements.json.value);
 if(!raw)return;if(raw.length>1000000)throw Error('JSON trop volumineux');rows=JSON.parse(raw);
 }
 rows=nativeCheck(rows);
 const preview=rows.map(r=>'<li>'+esc(r.kind)+' — '+esc(r.data.name)+' ('+esc(r.data.type||'scene')+')</li>').join('');
 if(!await D.confirm({window:{title:'Validation native réussie'},content:'<ul>'+preview+'</ul><p>'+(mode==='test'?'Créer puis supprimer ces documents temporaires ?':'Créer ces documents dans le monde ?')+'</p>',rejectClose:false}))return;
 rows=nativeCheck(rows);
 const created=[];
 try{
 for(const r of rows){const d=await CONFIG[r.kind].documentClass.create({...r.data,ownership:{default:0}},{renderSheet:false});if(!d)throw Error('Création refusée');created.push({kind:r.kind,id:d.id,snapshot:JSON.stringify(d.toObject())});}
 if(mode==='test'){for(const r of [...created].reverse()){await game[nativeKinds[r.kind]].get(r.id).delete();created.splice(created.indexOf(r),1);}ui.notifications.info('Test réussi : 3 documents créés et supprimés');}
 else{nativeLast=created;ui.notifications.info(created.length+' documents importés');}
 }catch(e){const remaining=[];for(const r of [...created].reverse())try{const d=game[nativeKinds[r.kind]].get(r.id);if(d)await d.delete();}catch{remaining.push(r);}if(remaining.length){nativeLast=remaining;console.error('Native Data Engine : documents résiduels',remaining.map(({kind,id})=>({kind,id})));}throw Error(e.message+(remaining.length?' — nettoyage incomplet, voir console':' — nettoyage effectué'));}
 }catch(e){ui.notifications.error('Native Data Engine : '+e.message);}finally{nativeBusy=false;}
}


let actorStudioBusy=false;
async function actorStudio(){
 if(!game.user.isGM||actorStudioBusy||nativeBusy)return;
 actorStudioBusy=true;
 const D=foundry.applications.api.DialogV2;
 const prompt=(title,content,label,callback)=>D.prompt({window:{title},position:{width:Math.min(850,window.innerWidth-40)},content,ok:{label,callback},rejectClose:false});
 try{
 const types=nativeTypes('Actor');
 if(!types.length)throw Error('Types Actor indisponibles');
 const options=types.map(t=>'<option value="'+esc(t)+'">'+esc(game.i18n.localize(CONFIG.Actor.typeLabels?.[t]||t))+' ('+esc(t)+')</option>').join('');
 const mode=await prompt('Actor Studio','<p>Créer un personnage natif ou importer un lot JSON. Les fiches existantes restent intactes.</p><select name="mode"><option value="form">Créer une fiche</option><option value="json">Importer des acteurs JSON</option><option value="template">Exporter un modèle natif</option></select><p>Type de fiche : <select name="type">'+options+'</select></p>','Continuer',(e,b)=>({mode:b.form.elements.mode.value,type:b.form.elements.type.value}));
 if(!mode)return;
 const C=CONFIG.Actor.documentClass;
 const base=new C({name:'Nouveau personnage',type:mode.type},{strict:true}).toObject();
 const template={name:base.name,type:mode.type,system:base.system||{},items:[]};
 if(mode.mode==='template'){
 const json=JSON.stringify(template,null,2);
 const ok=await prompt('Modèle Actor natif','<p>Structure et valeurs par défaut du système installé.</p><textarea readonly rows="18" style="width:100%">'+esc(json)+'</textarea>','Exporter JSON',()=>true);
 if(ok){const url=URL.createObjectURL(new Blob([json],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='anarchy-actor-'+mode.type+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}return;
 }
 let rows;
 if(mode.mode==='json'){
 const raw=await prompt('Actor Studio — Import','<p>Objet Actor natif, tableau d’acteurs ou tableau de {kind:"Actor",data:{...}}. Maximum 20.</p><textarea name="json" rows="18" style="width:100%"></textarea>','Valider',(e,b)=>b.form.elements.json.value);
 if(!raw)return;if(raw.length>1000000)throw Error('JSON trop volumineux');
 const parsed=JSON.parse(raw);
 rows=(Array.isArray(parsed)?parsed:[parsed]).map(a=>{if(!a||typeof a!=='object')throw Error('Acteur invalide');if(Object.hasOwn(a,'kind')){if(a.kind!=='Actor')throw Error('Actor uniquement');return a;}return {kind:'Actor',data:a};});
 }else{
 const result=await prompt('Actor Studio — '+esc(mode.type),'<label>Nom <input name="name" required></label><label>Portrait (chemin Foundry ou URL) <input name="img"></label><p>Données système natives (JSON modifiable)</p><textarea name="system" rows="12" style="width:100%">'+esc(JSON.stringify(template.system,null,2))+'</textarea><p>Objets intégrés (tableau JSON)</p><textarea name="items" rows="5" style="width:100%">[]</textarea>','Prévisualiser',(e,b)=>{const f=b.form.elements;return {name:f.name.value,type:mode.type,img:f.img.value,system:f.system.value,items:f.items.value};});
 if(!result)return;
 if(result.system.length+result.items.length>1000000)throw Error('JSON trop volumineux');
 const data={name:result.name,type:result.type,system:JSON.parse(result.system),items:JSON.parse(result.items)};
 if(result.img.trim())data.img=result.img.trim();
 rows=[{kind:'Actor',data}];
 }
 await nativeEngine(rows);
 }catch(e){ui.notifications.error('Actor Studio : '+e.message);}finally{actorStudioBusy=false;}
}


let batchBusy=false;
async function batchFiles(file,publisher=false){
 if(file.size>20000000)throw Error('Fichier trop volumineux');
 if(/\.(webp|png|jpe?g)$/i.test(file.name))return [{batchImage:file}];
 if(/\.json$/i.test(file.name))return [{batchData:JSON.parse(await file.text()),batchName:file.name}];
 if(!/\.zip$/i.test(file.name))throw Error('JSON ou ZIP attendu');
 const b=await file.arrayBuffer(),v=new DataView(b),u=new Uint8Array(b);
 let e=b.byteLength-22;while(e>=Math.max(0,b.byteLength-65557)&&v.getUint32(e,true)!==0x06054b50)e--;
 if(e<0||v.getUint32(e,true)!==0x06054b50)throw Error('ZIP invalide');
 const count=v.getUint16(e+10,true);let p=v.getUint32(e+16,true),total=0;const out=[];
 if(count>200||v.getUint16(e+4,true)||v.getUint16(e+6,true))throw Error('ZIP non supporté');
 for(let i=0;i<count;i++){
 if(v.getUint32(p,true)!==0x02014b50)throw Error('Répertoire ZIP invalide');
 const flags=v.getUint16(p+8,true),method=v.getUint16(p+10,true),size=v.getUint32(p+20,true),raw=v.getUint32(p+24,true),n=v.getUint16(p+28,true),extra=v.getUint16(p+30,true),comment=v.getUint16(p+32,true),off=v.getUint32(p+42,true);
 const name=new TextDecoder().decode(u.slice(p+46,p+46+n));p+=46+n+extra+comment;
 if(!(publisher?/\.(json|zip)$/i:/\.(json|webp|png|jpe?g)$/i).test(name)||name.startsWith('__MACOSX/'))continue;
 total+=raw;if(total>(publisher?20000000:10000000)||flags&1||![0,8].includes(method))throw Error('ZIP non supporté ou trop volumineux');
 if(v.getUint32(off,true)!==0x04034b50)throw Error('Entrée ZIP invalide');
 const start=off+30+v.getUint16(off+26,true)+v.getUint16(off+28,true);
 if(start+size>b.byteLength)throw Error('Entrée ZIP tronquée');
 let bytes=u.slice(start,start+size);
 if(method===8){const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();let chunks=[],len=0;try{while(true){const {done,value}=await reader.read();if(done)break;len+=value.length;if(len>raw||len>(publisher?20000000:10000000))throw Error('Taille ZIP incohérente');chunks.push(value);}}finally{await reader.cancel();}bytes=new Uint8Array(await new Blob(chunks).arrayBuffer());}
 if(bytes.length!==raw)throw Error('Taille ZIP incohérente');
 if(publisher&&/\.zip$/i.test(name)){out.push({publisherZip:new File([bytes],name.split('/').pop(),{type:'application/zip'})});continue;}
 if(/\.json$/i.test(name))out.push({batchData:JSON.parse(new TextDecoder().decode(bytes)),batchName:name});else out.push({batchImage:new File([bytes],name.split('/').pop(),{type:/\.png$/i.test(name)?'image/png':/\.webp$/i.test(name)?'image/webp':'image/jpeg'})});
 }
 return out;
}
async function batchImport(providedFiles=null,selectEntries=false){
 if(!game.user.isGM||batchBusy)return;batchBusy=true;
 const D=foundry.applications.api.DialogV2;
 try{
 const files=providedFiles??await D.prompt({window:{title:'Universal Entity Import'},content:'<p>Exports natifs Actor ou Item, JSON/ZIP et images de même nom. Types disponibles : '+esc(nativeTypes('Actor').join(', '))+' / '+esc(nativeTypes('Item').join(', '))+'</p><input type="file" name="files" accept=".json,.zip,.png,.webp,.jpg,.jpeg" multiple required>',ok:{label:'Analyser',callback:(e,b)=>Array.from(b.form.elements.files.files)},rejectClose:false});
 if(!files?.length)return;
 let rows=[];const images=new Map(),entries=[];
 const stem=n=>n.split('/').pop().replace(/\.[^.]+$/,'').toLowerCase();
 for(const f of files)entries.push(...await batchFiles(f));
 for(const e of entries)if(e.batchImage){const k=stem(e.batchImage.name);if(images.has(k))throw Error('Image en double : '+k);images.set(k,e.batchImage);}
 for(const e of entries){if(!e.batchData)continue;const obj=e.batchData;for(const a of(Array.isArray(obj)?obj:[obj])){
 const d=a?.kind?a.data:a;
 if(!d||typeof d.name!=='string'||!d.name.trim()||!d.system)throw Error('Document invalide');
 const candidates=['Actor','Item'].filter(k=>nativeTypes(k).includes(d.type));
 const kind=a.kind||(Array.isArray(d.items)&&candidates.includes('Actor')?'Actor':candidates.length===1?candidates[0]:null);
 if(!['Actor','Item'].includes(kind)||!candidates.includes(kind))throw Error('Type natif inconnu ou ambigu : '+d.name+' / '+d.type+' (préciser kind)');
 rows.push({kind,d,file:Array.isArray(obj)?null:images.get(stem(e.batchName))});
 }}
 if(!rows.length||rows.length>100)throw Error('Lot vide ou supérieur à 100 documents');
 if(selectEntries){const urls=[];try{const selected=await D.prompt({window:{title:'Sélection des fiches'},position:{width:720},content:'<p>Décochez les fiches à exclure.</p><div style="max-height:55vh;overflow:auto;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">'+rows.map(({d,file},i)=>{const u=file?URL.createObjectURL(file):null;if(u)urls.push(u);return '<label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="entry" value="'+i+'" checked>'+ (u?'<img style="width:64px;height:64px;object-fit:contain" src="'+esc(u)+'">':'')+'<span>'+esc(d.name)+'</span></label>';}).join('')+'</div>',ok:{label:'Importer la sélection',callback:(e,b)=>Array.from(b.form.querySelectorAll("input[name=entry]:checked"),x=>Number(x.value))},rejectClose:false});if(!selected?.length)return;rows=rows.filter((_,i)=>selected.includes(i));}finally{for(const u of urls)URL.revokeObjectURL(u);}}
 const folders=['01 — Gangs et criminalité','02 — Sécurité et police','03 — Forces d’élite et militaires','04 — Civils et professionnels','05 — Bestiaire','06 — Esprits et entités astrales','07 — Véhicules','08 — Drones','09 — GLACE','10 — Serveurs','11 — Personnages joueurs'];
 const hints=[...new Set(rows.map(({d})=>d.flags?.world?.anarchyActorImport?.destination).filter(Boolean))];
 if(hints.length>1||hints.some(h=>!folders.includes(h)))throw Error('Destinations incompatibles : importer séparément');
 const folderName=await D.prompt({window:{title:'Dossier de destination'},content:'<select name="destination">'+folders.map(f=>'<option value="'+esc(f)+'" '+(f===(hints[0]||folders[0])?'selected':'')+'>'+esc(f)+'</option>').join('')+'</select>',ok:{label:'Continuer',callback:(e,b)=>b.form.elements.destination.value},rejectClose:false});
 if(!folders.includes(folderName))return;
 const rootName='SRA2 — Adversaires du livre de base';
 const collection=k=>k==='Actor'?game.actors:game.items;
 const norm=n=>n.trim().toLowerCase();
 const pending=[],updates=[],report=[],seen=new Set();
 for(const {kind,d:original,file} of rows){
 const key=kind+':'+original.type+':'+norm(original.name);
 if(seen.has(key)){report.push([original.name,'Ignoré : doublon dans le lot']);continue;}seen.add(key);
 const matches=collection(kind).filter(x=>x.type===original.type&&norm(x.name)===norm(original.name));
 if(matches.length){const target=matches.filter(x=>x.folder?.name===folderName&&x.folder?.folder?.name===rootName);if(file&&target.length===1&&matches.length===1)updates.push({kind,doc:target[0],file});else report.push([original.name,'Ignoré : doublon']);continue;}
 const d=structuredClone(original);for(const k of ['_id','_stats','folder','ownership','pack'])delete d[k];
 if(kind==='Actor'){d.items??=[];if(!Array.isArray(d.items))throw Error('Objets intégrés invalides : '+d.name);for(const item of d.items)for(const k of ['_stats','folder','ownership'])delete item[k];}
 const doc=new CONFIG[kind].documentClass(structuredClone(d),{strict:true});doc.validate({strict:true});if(doc.invalid)throw Error('Validation : '+d.name);
 pending.push({kind,d,file});
 }
 if(!await D.confirm({window:{title:'Confirmer le lot'},content:'<p>'+pending.length+' créations, '+updates.length+' mises à jour image, '+report.length+' ignorés.</p><ul>'+pending.map(({kind,d})=>'<li>'+esc(kind+' / '+d.type+' / '+d.name)+'</li>').join('')+'</ul><p>'+esc(rootName+' / '+folderName)+'</p>',rejectClose:false}))return;
 for(const {kind,doc,file} of updates){try{const media=await localImage(file);const patch={img:media.path};if(kind==='Actor')patch['prototypeToken.texture.src']=media.path;await doc.update(patch);report.push([doc.name,'Image actualisée']);}catch(e){report.push([doc.name,'Erreur image : '+e.message]);}}
 for(const {kind,d,file} of pending){try{
 if(collection(kind).some(x=>x.type===d.type&&norm(x.name)===norm(d.name))){report.push([d.name,'Ignoré : doublon']);continue;}
 let root=game.folders.find(f=>f.type===kind&&!f.folder&&f.name===rootName);if(!root)root=await Folder.create({name:rootName,type:kind});
 let folder=game.folders.find(f=>f.type===kind&&f.folder?.id===root.id&&f.name===folderName);if(!folder)folder=await Folder.create({name:folderName,type:kind,folder:root.id});
 if(file){const media=await localImage(file);d.img=media.path;if(kind==='Actor'){d.prototypeToken??={};d.prototypeToken.texture??={};d.prototypeToken.texture.src=media.path;}}
 const doc=await CONFIG[kind].documentClass.create({...d,folder:folder.id,ownership:{default:0}},{renderSheet:false});if(!doc)throw Error('Création refusée');
 report.push([d.name,'Créé — '+kind+' / '+doc.type+' ; '+doc.id+(kind==='Actor'?' ; '+doc.items.size+'/'+d.items.length+' objets':'')]);
 }catch(e){report.push([d.name,'Erreur : '+e.message]);}}
 await D.prompt({window:{title:'Rapport Universal Entity Import'},content:'<ul>'+report.map(([n,s])=>'<li>'+esc(n)+' : '+esc(s)+'</li>').join('')+'</ul>',ok:{label:'Fermer',callback:()=>true},rejectClose:false});
 }catch(e){ui.notifications.error('Universal Entity Import : '+e.message);}finally{batchBusy=false;}
}


let libraryBusy=false;
function libraryURL(value){const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.hash)throw Error('URL HTTPS requise');return u.href;}
async function libraryFetch(url,max){if(!game.user.isGM||!token)throw Error('Connexion MJ requise');const target=libraryURL(url);if(!target.startsWith(URL_BASE+'/storage/v1/object/authenticated/anarchy-library/'))throw Error('Destination non autorisée');await renew();const response=await fetch(target,{headers:{apikey:KEY,Authorization:'Bearer '+token},credentials:'omit',cache:'no-store',redirect:'error'});if(!response.ok){const e=await response.json().catch(()=>({}));const err=new Error('HTTP '+response.status+' — '+String(e.message||e.error||'Requête refusée').slice(0,160));err.storageMissing=response.status===404||String(e.statusCode)==='404'||e.code==='NoSuchKey'||e.error==='Object not found';throw err;}const reader=response.body.getReader();const chunks=[];let total=0;try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>max)throw Error('Téléchargement trop volumineux');chunks.push(value);}}finally{await reader.cancel();}return new Blob(chunks);}
async function libraryManager(){
 if(!game.user.isGM||libraryBusy||batchBusy)return;libraryBusy=true;
 const D=foundry.applications.api.DialogV2;
 try{
 if(!token)throw Error('Connecter Anarchy Bridge avec le compte MJ');
 const url=URL_BASE+'/storage/v1/object/authenticated/anarchy-library/catalog.json';
 let data;try{data=JSON.parse(await (await libraryFetch(url,250000)).text());}catch(e){if(!e.storageMissing)throw e;data={version:1,collections:[]};}
 if(data.version!==1||!Array.isArray(data.collections)||data.collections.length>100)throw Error('Format catalogue non supporté');
 const collections=data.collections.map(c=>{if(typeof c.title!=='string'||!Array.isArray(c.archives)||!c.archives.length||c.archives.length>20)throw Error('Collection invalide');return {title:c.title,description:String(c.description||''),archives:c.archives.map(a=>{if(!/^archives\/[a-zA-Z0-9._-]+\.zip$/.test(a.url)||! /^[a-f0-9]{64}$/i.test(a.sha256))throw Error('Archive invalide');return {title:String(a.title||c.title),url:new URL(a.url,url).href,sha256:a.sha256};})};});
 const options=collections.flatMap(c=>c.archives.map(a=>({...a,collection:c.title,description:c.description})));
 if(!options.length){const publish=await D.confirm({window:{title:'Anarchy Library — Bibliothèque vide'},content:'<p>Aucune collection publiée (0 archive). Ouvrir Library Publisher pour ajouter des archives ?</p>',rejectClose:false});if(publish){libraryBusy=false;await libraryPublisher();}return;}
 const selection=await D.prompt({window:{title:'Anarchy Library Manager — Collections'},position:{width:700},content:'<p>'+collections.length+' collections · '+options.length+' archives. Choisissez une archive. Les collections à plusieurs destinations sont importées séparément.</p><div style="max-height:55vh;overflow:auto">'+options.map((a,i)=>'<label style="display:block;padding:10px;border-bottom:1px solid #777"><input type="radio" name="archive" value="'+i+'" '+(i===0?'checked':'')+'><strong>'+esc(a.collection)+' — '+esc(a.title)+'</strong><br><small>'+esc(a.description)+'</small></label>').join('')+'</div>',ok:{label:'Prévisualiser',callback:(e,b)=>b.form.querySelector('input[name=archive]:checked')?.value},rejectClose:false});
 if(selection==null||!options[Number(selection)])return;const a=options[Number(selection)];
 const blob=await libraryFetch(a.url,20000000);
 if(a.sha256){const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');if(hash!==a.sha256.toLowerCase())throw Error('Empreinte SHA-256 incorrecte');}
 await batchImport([new File([blob],'collection.zip',{type:'application/zip'})],true);
 }catch(e){ui.notifications.error('Library Manager : '+e.message);}finally{libraryBusy=false;}
}


let publisherBusy=false;
async function publisherUpload(path,blob,upsert=false){
 if(!game.user.isGM||!token)throw Error('Connexion MJ requise');
 if(!/^(catalog\.json|archives\/[a-zA-Z0-9._-]+\.zip)$/.test(path))throw Error('Chemin invalide');
 await renew();
 const response=await fetch(URL_BASE+'/storage/v1/object/anarchy-library/'+path,{method:'POST',headers:{apikey:KEY,Authorization:'Bearer '+token,'Content-Type':blob.type,'x-upsert':String(upsert)},body:blob,redirect:'error'});
 if(!response.ok)throw Error('Publication HTTP '+response.status+' : '+path);
}
async function publisherHash(blob){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');}
async function publisherCatalog(){
 await renew();const response=await fetch(URL_BASE+'/storage/v1/object/authenticated/anarchy-library/catalog.json',{headers:{apikey:KEY,Authorization:'Bearer '+token},cache:'no-store',redirect:'error'});
 if(!response.ok){const err=await response.json().catch(()=>({}));if(response.status===404||String(err.statusCode)==='404'||err.code==='NoSuchKey'||err.error==='Object not found')return {version:1,collections:[]};throw Error('Lecture catalogue HTTP '+response.status+' — '+String(err.message||err.error||'Requête refusée').slice(0,160));}
 const data=await response.json();if(data.version!==1||!Array.isArray(data.collections))throw Error('Catalogue invalide');return data;
}
async function publisherValidate(file){
 const entries=await batchFiles(file);let count=0;
 for(const e of entries){if(!e.batchData)continue;for(const a of(Array.isArray(e.batchData)?e.batchData:[e.batchData])){const d=a?.kind?a.data:a;if(!d||typeof d.name!=='string'||!d.name.trim()||!d.system)throw Error('Document invalide');const kinds=['Actor','Item'].filter(k=>nativeTypes(k).includes(d.type));const kind=a.kind||(Array.isArray(d.items)&&kinds.includes('Actor')?'Actor':kinds.length===1?kinds[0]:null);if(!kinds.includes(kind))throw Error('Type inconnu : '+d.name);count++;}}
 if(count<1||count>100)throw Error('Archive vide ou supérieure à 100 fiches');return count;
}
async function libraryPublisher(){
 if(!game.user.isGM||publisherBusy||libraryBusy||batchBusy)return;publisherBusy=true;
 const D=foundry.applications.api.DialogV2;
 try{
 if(!token)throw Error('Connecter Anarchy Bridge avec le compte MJ');
 const choice=await D.prompt({window:{title:'Library Publisher'},content:'<p>Publier un catalogue complet (ZIP contenant catalog.json et archives/) ou ajouter des archives de fiches à une collection. Le catalogue est privé.</p><label>Collection pour les ZIP individuels <input name="collection" value="Créations personnelles"></label><input type="file" name="files" accept=".zip" multiple required>',ok:{label:'Analyser',callback:(e,b)=>({title:b.form.elements.collection.value.trim(),files:Array.from(b.form.elements.files.files)})},rejectClose:false});
 if(!choice?.files?.length)return;
 const existing=await publisherCatalog();const before=JSON.stringify(existing);const next=structuredClone(existing);const pending=[];
 for(const file of choice.files){
 // Read outer catalogue ZIP using the same bounded parser, extended to retain nested ZIPs.
 const entries=await batchFiles(file,true);const index=entries.find(e=>e.batchName?.split('/').pop()==='catalog.json');
 if(index){const data=index.batchData;if(data.version!==1||!Array.isArray(data.collections))throw Error('Index invalide');
 for(const c of data.collections){if(typeof c.title!=='string'||!Array.isArray(c.archives))throw Error('Collection invalide');for(const a of c.archives){const name=String(a.url).split('/').pop();const match=entries.find(e=>e.publisherZip?.name===name);if(!match)throw Error('Archive manquante : '+name);const hash=await publisherHash(match.publisherZip);if(hash!==String(a.sha256).toLowerCase())throw Error('Empreinte invalide : '+name);pending.push({collection:c.title,title:String(a.title||name),file:match.publisherZip,hash,count:await publisherValidate(match.publisherZip)});}}
 }else{pending.push({collection:choice.title||'Créations personnelles',title:file.name.replace(/\.zip$/i,''),file,hash:await publisherHash(file),count:await publisherValidate(file)});}
 }
 if(!pending.length||pending.length>100)throw Error('Nombre d’archives invalide');
 for(const p of pending){let c=next.collections.find(c=>c.title===p.collection);if(!c){c={title:p.collection,description:'',archives:[]};next.collections.push(c);}const entry={title:p.title,url:'archives/'+p.hash+'.zip',sha256:p.hash};const i=c.archives.findIndex(a=>a.title===p.title);if(i<0)c.archives.push(entry);else c.archives[i]=entry;if(c.archives.length>20)throw Error('Maximum 20 archives par collection');}
 if(next.collections.length>100||new Blob([JSON.stringify(next)]).size>250000)throw Error('Catalogue trop volumineux');
 const confirm=await D.confirm({window:{title:'Confirmer la publication'},content:'<p>'+pending.length+' archives, '+pending.reduce((n,p)=>n+p.count,0)+' fiches. Les entrées de même collection et titre seront actualisées. Les anciennes archives restent conservées.</p><ul>'+pending.map(p=>'<li>'+esc(p.collection+' — '+p.title)+' ('+p.count+')</li>').join('')+'</ul>',rejectClose:false});if(!confirm)return;
 for(const p of pending)await publisherUpload('archives/'+p.hash+'.zip',new Blob([p.file],{type:'application/zip'}),true);
 if(JSON.stringify(await publisherCatalog())!==before)throw Error('Catalogue modifié pendant la publication : recommencer');
 await publisherUpload('catalog.json',new Blob([JSON.stringify(next)],{type:'application/json'}),true);
 if(JSON.stringify(await publisherCatalog())!==JSON.stringify(next))throw Error('Vérification catalogue échouée');
 ui.notifications.info('Library Publisher : '+pending.length+' archives publiées');
 }catch(e){ui.notifications.error('Library Publisher : '+e.message);}finally{publisherBusy=false;}
}

let centerBusy=false;
async function commandCenter(email){
 if(!game.user.isGM||centerBusy)return;
 centerBusy=true;
 try{
 const actions=[['editorial','Studio éditorial','Créer et modifier les articles',editorial],['publishing','Direct Publishing','Composer et publier les brouillons',publishingDashboard],['ai','AI Publishing','Importer un dossier JSON',aiPublishing],['library','Bibliothèque','Consulter les médias',library],['studio','Media Studio','Importer les illustrations',studio],['multimedia','Multimedia Studio','Audio et vidéo',multimedia],['cinematic','Régie des communications','Appels aux joueurs',cinematic],['audio','Anarchy Audio Studio','Générer voix et effets ElevenLabs',audioStudio]];
 const tile=([id,title,desc])=>'<button type="button" data-center="'+id+'" style="display:flex;flex-direction:column;align-items:flex-start;padding:12px;min-height:70px;text-align:left"><strong>'+esc(title)+'</strong><small>'+esc(desc)+'</small></button>';
 const content='<p><strong>ANARCHY COMMAND CENTER // SHADOWNET</strong></p><p>Passerelle : '+(token?'Connectée':'Déconnectée')+(busy?' — traitement en cours':'')+' | Code v0.12.2</p><hr><h3>Production éditoriale</h3><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">'+actions.slice(0,5).map(tile).join('')+'</div><h3>Immersion et communications</h3><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">'+actions.slice(5).map(tile).join('')+'</div><h3>Création native</h3><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">'+tile(['actor','Actor Studio','Créer et importer les personnages'])+tile(['batch','Batch Import','Importer les exports JSON ou ZIP'])+tile(['catalog','Library Manager','Collections centralisées'])+tile(['publisher','Library Publisher','Publier les collections privées'])+'</div><h3>Administration</h3><div style="display:flex;flex-wrap:wrap;gap:8px"><button type="button" data-center="connect">Connexion</button><button type="button" data-center="disconnect">Déconnexion</button><button type="button" data-center="diagnostic">Diagnostic Studio</button><button type="button" data-center="runtime">Runtime Inspector</button><button type="button" data-center="native">Native Data Engine</button><button type="button" data-center="settings">Paramètres</button></div><input type="hidden" name="centerAction" value="">';
 const choice=await foundry.applications.api.DialogV2.prompt({window:{title:'Anarchy Command Center'},position:{width:Math.min(780,window.innerWidth-40)},content,ok:{label:'Fermer',callback:(e,b)=>b.form.elements.centerAction.value},render:(event,dialog)=>{const root=dialog.element;for(const btn of root.querySelectorAll('[data-center]'))btn.addEventListener('click',()=>{const form=btn.closest('form');if(!form)return;form.elements.centerAction.value=btn.dataset.center;const submit=form.querySelector('button[type="submit"]');if(submit)submit.click();else form.requestSubmit();});},rejectClose:false});
 if(!choice)return;
 const action=actions.find(a=>a[0]===choice);
 if(action){await action[3]();return;}
 if(choice==='connect'){await start(email);return;}
 if(choice==='disconnect'){if(busy){ui.notifications.warn('Attendre la fin du traitement');return;}stop();ui.notifications.info('Anarchy Bridge déconnecté');return;}
 if(choice==='settings'){new foundry.applications.settings.SettingsConfig().render(true);return;}
 if(choice==='publisher'){await libraryPublisher();return;}
 if(choice==='catalog'){await libraryManager();return;}
 if(choice==='batch'){await batchImport();return;}
 if(choice==='actor'){await actorStudio();return;}
 if(choice==='native'){await nativeEngine();return;}
 if(choice==='runtime'){await runtimeInspector();return;}
 if(choice==='diagnostic'){await diagnosticStudio();return;}
 }catch(e){ui.notifications.error('Command Center : '+e.message);}finally{centerBusy=false;}
}

Hooks.once('ready',()=>{if(!game.user.isGM)return;game.anarchyBridge={runtimeInspector,start,stop,studio,library,editorial,aiPublishing,publishingDashboard,multimedia,cinematic,audioStudio,diagnosticStudio,nativeEngine,actorStudio,batchImport,libraryManager,libraryPublisher,commandCenter,status:()=>Boolean(token),diagnostic:()=>({version:'0.12.2',connected:Boolean(token),busy,failures,lastError,pendingReport:Boolean(pendingReport)})};console.info('Anarchy Bridge prêt. Macro: game.anarchyBridge.start()');});

Hooks.once('init',()=>{for(const [key,name] of [['url','URL Supabase'],['key','Clé publique Supabase'],['libraryCatalog','URL du catalogue Anarchy Library']])game.settings.register('anarchy-bridge',key,{name,scope:'world',config:true,type:String,default:'',restricted:true});});
