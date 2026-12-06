import{a as W,b as B,f as q,g as G,h as Q}from"./chunk-AON2MQ6I.js";import{a as U,d as _,e as J,f as Y}from"./chunk-H74S7ZBU.js";import{a as k,b as X,c as Z,d as tt}from"./chunk-SRACXFE6.js";import{b as O,c as S,e as K,j as H,k as V}from"./chunk-ABQQTWUV.js";import{f as x,g as R}from"./chunk-BMDM4IWD.js";import{c as A,e as D}from"./chunk-DQFIPZKD.js";import{N as y,a as F,c as z,i as c,l as M}from"./chunk-GX3TWHQF.js";import{l as b,s as I,t as w,u as C}from"./chunk-R266TIGQ.js";var d=n=>typeof document<"u"?document.getElementById(n):null,et=[1,2,5,10,20,50],v={site:{code:"SP",title:"Situacijski načrt",purpose:"Položaj konstrukcije na objektu"},plan:{code:"PL",title:"Tloris",purpose:"Pogled od zgoraj"},front:{code:"EL",title:"Čelni pogled",purpose:"Celotna širina in višina"},side:{code:"SI",title:"Stranski pogled",purpose:"Globina in višine"},section:{code:"SC",title:"Prerez",purpose:"Sestava konstrukcije"},detail:{code:"DT",title:"Detajlni načrti",purpose:"Pritrditve, spoji in vogali"},assembly:{code:"MA",title:"Montažni načrt",purpose:"Vrstni red montaže"},bom:{code:"KO",title:"Kosovnica",purpose:"Seznam vseh elementov"},cutlist:{code:"RL",title:"Razrezna lista",purpose:"Natančne dolžine posameznih kosov"},fixing:{code:"PR",title:"Pritrdilni načrt",purpose:"Vijaki, sidra, sponke"},control:{code:"KK",title:"Kontrolni list",purpose:"Kontrola pred izdelavo in montažo"}};function rt(n){let t=(n||"").toLowerCase();return t.includes("tloris")?"plan":t.includes("pogled")&&!t.includes("stranski")?"front":t.includes("stranski")?"side":t.includes("prerez")?"section":"detail"}var nt={wpcfence:"WPC ograja",deck:"Terasa",stairs:"Stopnice",facade:"Fasada"};function lt(n){let t={};for(let o of n.entities){let s=o.meta&&o.meta.genKey;s&&(t[s]=(t[s]||0)+1)}let a=Object.entries(t).sort((o,s)=>s[1]-o[1])[0];return a?a[0]:"other"}function dt(n,t,a){let o=d("doc-scale")?.value||"auto";if(o!=="auto"){let s=+o;return et.includes(s)?s:20}for(let s of et)if(V(n,s,t,a))return s;return 50}function ot(){let n=[],t=c.project,a=d("doc-format")?.value==="A4"?{w:297,h:210}:{w:420,h:297},o=a.w-24,s=a.h-24-40;n.push({type:"site",kind:"site",title:v.site.title,purpose:v.site.purpose,module:""});let m=new Map;for(let l of c.views){if(!l.entities.length)continue;let u=lt(l);m.has(u)||m.set(u,[]),m.get(u).push(l)}for(let[l,u]of m){let p=nt[l]||"Ostalo";for(let h of u){let $=rt(h.name);n.push({type:$,kind:"view",viewId:h.id,title:`${v[$].title} – ${p}`,purpose:v[$].purpose,module:p,scale:dt(h.id,o,s)})}}n.push({type:"assembly",kind:"assembly",title:v.assembly.title,purpose:v.assembly.purpose,module:""}),n.push({type:"bom",kind:"bom",title:v.bom.title,purpose:v.bom.purpose,module:""}),n.push({type:"cutlist",kind:"cutlist",title:v.cutlist.title,purpose:v.cutlist.purpose,module:""}),n.push({type:"fixing",kind:"fixing",title:v.fixing.title,purpose:v.fixing.purpose,module:""}),n.push({type:"control",kind:"control",title:v.control.title,purpose:v.control.purpose,module:""});let e={};return n.forEach((l,u)=>{let p=v[l.type].code;e[p]=(e[p]||0)+1,l.code=p,l.docNo=`${t.number||"RS"}-${p}${String(e[p]).padStart(2,"0")}`,l.seq=u+1}),n}function ct(n){let t=c.project;return`
  <table class="title-block doc-tb">
    <tr>
      <td class="tb-label">Naročnik</td><td>${r(t.client||"—")}</td>
      <td class="tb-label">Projekt</td><td>${r(t.name)}</td>
      <td class="tb-label">Št. projekta</td><td><b>${r(t.number||"—")}</b></td>
      <td class="tb-label">Št. naročila</td><td><b>${r(c.order?.number||"—")}</b></td>
    </tr>
    <tr>
      <td class="tb-label">Dokument</td><td>${r(n.title)}</td>
      <td class="tb-label">Št. risbe</td><td><b>${r(n.docNo)}</b></td>
      <td class="tb-label">Merilo</td><td><b>${n.scale?"1:"+n.scale:"—"}</b></td>
    </tr>
    <tr>
      <td class="tb-label">Izdelal</td><td>${r(t.author||"—")}</td>
      <td class="tb-label">Datum</td><td>${r(t.date||"—")}</td>
      <td class="tb-label">Revizija</td><td>${r(t.rev||"A")}</td>
    </tr>
    <tr>
      <td class="tb-label">Material</td><td colspan="3">${r(t.material||"—")}</td>
      <td class="tb-label">Površinska obdelava</td><td>${r(t.finish||"—")}</td>
    </tr>
    <tr>
      <td class="tb-label">Tolerance</td><td colspan="3">${r(t.tolerance||"—")}</td>
      <td class="tb-label">Enote</td><td><b>MM</b> (glavna proizvodna enota)</td>
    </tr>
    <tr>
      <td class="tb-label">Namen</td><td colspan="5">${r(n.purpose)} · List ${n.seq}</td>
    </tr>
  </table>`}function pt(){let n=[{key:"wpcfence",view:"wf-plan",label:"Ograja"},{key:"deck",view:"deck-plan",label:"Terasa"},{key:"stairs",view:"stair-plan",label:"Stopnice"},{key:"facade",view:"fac-elev",label:"Fasada"}].filter(i=>{let g=M(i.view);return g&&g.entities.length>0});if(!n.length)return"";let t=[];for(let i of n){let g=M(i.view),j=null;for(let st of g.entities){let it=I(st.pts);j=w(j,it)}j&&t.push({...i,bb:j})}t.sort((i,g)=>g.bb.w*g.bb.h-i.bb.w*i.bb.h);let a=Math.max(...t.map(i=>i.bb.w))*.12+600,o=0,s=Math.max(...t.map(i=>i.bb.h)),m=t.map(i=>{let g={x:o-i.bb.minx,y:(s-i.bb.h)/2-i.bb.miny};return o+=i.bb.w+a,{...i,bb:{...i.bb,minx:i.bb.minx+g.x,maxx:i.bb.maxx+g.x,miny:i.bb.miny+g.y,maxy:i.bb.maxy+g.y}}}),e=null;for(let i of m)e=w(e,i.bb);let l=Math.max(1500,Math.max(e.w,e.h)*.18);e=C(e,l);let u=[];u.push({kind:"poly",pts:[{x:e.minx,y:e.miny},{x:e.maxx,y:e.miny},{x:e.maxx,y:e.maxy},{x:e.minx,y:e.maxy}],closed:!0,stroke:"#8a8f98",w:150,dash:[400,200]});let p=[{a:{x:e.minx,y:e.maxy},b:{x:e.maxx,y:e.maxy},color:"#bbb",w:100},{a:{x:e.minx,y:e.miny},b:{x:e.maxx,y:e.miny},color:"#bbb",w:100}];u.push(...p.map(i=>({kind:"line",...i})));for(let i of m){u.push({kind:"poly",pts:[{x:i.bb.minx,y:i.bb.miny},{x:i.bb.maxx,y:i.bb.miny},{x:i.bb.maxx,y:i.bb.maxy},{x:i.bb.minx,y:i.bb.maxy}],closed:!0,stroke:"#1d4ed8",w:110});let g=Math.min(Math.min(i.bb.w,i.bb.h)*.24,e.w*.03);u.push({kind:"text",p:{x:(i.bb.minx+i.bb.maxx)/2,y:(i.bb.miny+i.bb.maxy)/2},text:i.label,size:Math.max(e.w*.014,g),color:"#1d4ed8",anchor:"middle",bold:!0}),u.push({kind:"text",p:{x:i.bb.minx,y:i.bb.maxy+e.h*.03},text:`x=${b(i.bb.minx)} y=${b(i.bb.miny)}`,size:e.w*.018,color:"#555",anchor:"start"}),u.push({kind:"text",p:{x:i.bb.minx,y:i.bb.maxy+e.h*.07},text:`${b(i.bb.w)} × ${b(i.bb.h)} mm`,size:e.w*.018,color:"#555",anchor:"start"})}let h={x:e.maxx-e.w*.06,y:e.maxy-e.h*.06};u.push({kind:"line",a:{x:h.x,y:h.y},b:{x:h.x,y:h.y+e.h*.12},color:"#111",w:130}),u.push({kind:"text",p:{x:h.x,y:h.y+e.h*.16},text:"S",size:e.w*.03,color:"#111",anchor:"middle",bold:!0}),u.push({kind:"text",p:{x:e.minx+e.w*.02,y:e.maxy-e.h*.04},text:"SITUACIJSKI NAČRT – mere v mm",size:e.w*.028,color:"#111",anchor:"start",bold:!0}),u.push({kind:"text",p:{x:e.minx+e.w*.02,y:e.miny+e.h*.04},text:"Shematski prikaz modulov z realnimi merami – za dejanski položaj na objektu upoštevajte montažni načrt.",size:e.w*.017,color:"#666",anchor:"start"});let $=e.maxy,at=D(u,i=>({x:i.x,y:$-i.y}),!0),N=e.minx-e.w*.06,L=-e.h*.3,P=e.w*1.12,T=e.h*1.55;return`<svg width="100%" height="100%" viewBox="${N} ${L} ${P} ${T}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" class="sheet-svg">
    <rect x="${N}" y="${L}" width="${P}" height="${T}" fill="#fff"/>
    ${A(at)}</svg>`}function mt(){let n=S();return`<table class="data doc-table">
    <thead><tr><th>Št</th><th>Koda</th><th>Naziv</th><th>Prerez</th><th>Sloj</th><th>Dolžina kosa</th><th>Kosov</th><th>En.</th><th>Skupaj</th><th>Masa</th></tr></thead>
    <tbody>${n.map(t=>`<tr><td>${t.pos}</td><td><code>${r(t.code)}</code></td><td>${r(t.name)}</td><td>${r(t.spec)}</td>
      <td>${r(O[t.group]||"—")}</td><td class="num">${r(t.pieceLenText)}</td>
      <td class="num">${String(t.qty).replace(".",",")}</td><td>${t.unit}</td>
      <td class="num">${t.totalLen?t.totalLen+" mm":"—"}</td><td class="num">${t.mass?b(t.mass,1)+" kg":"—"}</td></tr>`).join("")}</tbody>
  </table>
  <p class="hint">Skupaj: ${n.length} pozicij · masa ${b(n.reduce((t,a)=>t+(a.mass||0),0),1)} kg. Mere v MM.</p>`}function bt(){let n=K(),t='<table class="data doc-table"><thead><tr><th>Oznaka</th><th>Profil</th><th>Koda</th><th>Dolžina (mm)</th><th>Palica</th><th>Vrstni red</th></tr></thead><tbody>',a=0;for(let o of n.groups)o.bars.forEach((s,m)=>s.cuts.forEach((e,l)=>{a++,t+=`<tr><td><code>${r(e.label||"")}</code></td><td>${r(o.profile)}</td><td><code>${r(o.code||"")}</code></td>
        <td class="num"><b>${b(e.len,1)}</b></td><td>${(s.source==="skladišče"?"O":"P")+(m+1)}</td><td>${l+1}</td></tr>`}));return t+=`</tbody></table><p class="hint">${a} kosov · tolerance razreza ±0,5 mm · žaga ${n.kerf} mm · vse dolžine v MM.</p>`,t}function ut(){return`<table class="data doc-table">
    <thead><tr><th>Koda</th><th>Element</th><th>Količina</th><th>En.</th><th>Opomba</th></tr></thead>
    <tbody>${S().filter(t=>t.group==="pritrditev"||t.group==="sidranje").map(t=>`<tr><td><code>${r(t.code)}</code></td><td>${r(t.name)}</td>
      <td class="num"><b>${String(t.qty).replace(".",",")}</b></td><td>${t.unit}</td><td class="muted">${r(t.note||"")}</td></tr>`).join("")}</tbody>
  </table>
  <p class="hint">Pravila: vijaki 5×60 skozi oblogo v nosilec (2 na kos) · sponke pri vsakem stiku · sidra glede na podlago (beton/opeka/les) · kotniki na vogalih.</p>`}function ht(){let n=[...c.assembly].sort((o,s)=>(o.genKey||"").localeCompare(s.genKey||"")||o.n-s.n),t=o=>nt[o]||o,a=null;return n.map(o=>{let s=o.genKey!==a?`<h4>${t(o.genKey)}</h4>`:"";return a=o.genKey,`${s}<div class="doc-step"><b>${o.n}.</b> <b>${r(o.title)}</b> – ${r(o.desc)}
      ${o.items&&o.items.length?`<span class="muted"> (${o.items.map(m=>`${r(m.name)}: ${r(String(m.qty))}`).join("; ")})</span>`:""}</div>`}).join("")||'<div class="muted">Ni korakov montaže.</div>'}function vt(){let n=[["sp-1","Mere na objektu preverjene (merjeno / ocenjeno)","splošno"],["sp-2","Risbe, mere in tolerance potrjene","splošno"],["sp-3","Material naročen po kosovnici (kode profilov)","splošno"],["sp-4","Orodja, stroji in varnostna oprema pripravljeni","splošno"],["pr-1","Kosi razrezani po razrezni listi (±0,5 mm)","pred izdelavo"],["pr-2","Oznake (QR) nalepljene na kose","pred izdelavo"],["pr-3","Uporabni ostanki shranjeni v skladišče","pred izdelavo"],["pr-4","Mere kosov naključno preverjene","pred izdelavo"],["mo-1","Tloris in položaji preneseni na objekt","pred montažo"],["mo-2","Sidranje prilagojeno vrsti podlage","pred montažo"],["mo-3","Dilatacijske reže vzpostavljene (4–6 mm, 10 mm ob steni)","pred montažo"],["mo-4","Nagib za odvodnjavanje preverjen (1–2 %)","pred montažo"],["mo-5","Ograje in ročaji varni in stabilni","pred montažo"],["mo-6","Kontrolni list izpolnjen in podpisan","pred montažo"]],t=c.project.checks||{},a="",o="";for(let[s,m,e]of n)e!==o&&(a+=`<h4>${e}</h4>`,o=e),a+=`<label class="chk doc-check"><input type="checkbox" data-check="${s}" ${t[s]?"checked":""}> ${r(m)}</label>`;return a+'<p class="hint">Odgovorna oseba: ______________________ &nbsp; Datum: __________ &nbsp; Podpis: __________</p>'}function gt(n){let t="";n.kind==="view"?t=`<div class="doc-body">${H(n.viewId,n.scale||20)}</div>`:n.kind==="site"?t=`<div class="doc-body">${pt()}</div>`:n.kind==="bom"?t=`<div class="doc-body">${mt()}</div>`:n.kind==="cutlist"?t=`<div class="doc-body">${bt()}</div>`:n.kind==="fixing"?t=`<div class="doc-body">${ut()}</div>`:n.kind==="assembly"?t=`<div class="doc-body">${ht()}</div>`:n.kind==="control"&&(t=`<div class="doc-body">${vt()}</div>`);let a=d("doc-format")?.value==="A4"?{w:297,h:210}:{w:420,h:297};return`<div class="sheet doc-page" style="width:${a.w}mm;height:${a.h}mm" data-doc="${n.docNo}">
    <div class="sheet-header">
      <div class="sheet-title">${r(n.title)} <span class="doc-no">${r(n.docNo)}</span></div>
      <div class="sheet-sub">Namen: ${r(n.purpose)}${n.module?" · "+r(n.module):""}</div>
    </div>
    ${t}
    <div class="sheet-note">MERE V MM · Merilo ${n.scale?"1:"+n.scale:"v izvirni velikosti"} · ${r(v[n.type].purpose)}</div>
    ${ct(n)}
  </div>`}function Kt(){f()}function Ht(){d("doc-generate")?.addEventListener("click",()=>{E(),R("Komplet dokumentacije generiran")}),d("doc-print-all")?.addEventListener("click",()=>{E();let t=d("doc-pages");t&&ft(t)}),document.addEventListener("click",t=>{try{t.target&&t.target.closest&&t.target.closest('[data-o="doc"]')&&setTimeout(E,40)}catch{}},!0),d("doc-export-list")?.addEventListener("click",()=>{let t=ot();x("dokumentacija-seznam.csv",[["zap","st_risbe","tip","naslov","namen","modul","merilo"],...t.map(a=>[a.seq,a.docNo,a.code,a.title,a.purpose,a.module||"",a.scale?"1:"+a.scale:""])])});let n=null;F.on("change",()=>{let t=d("doc-pages");!d("tab-out")?.classList.contains("active")&&t&&t.children.length||(clearTimeout(n),n=setTimeout(()=>{d("doc-pages")&&d("doc-pages").children.length&&f()},120))}),f()}function ft(n){let t=document.getElementById("print-root");if(!t){window.print();return}t.innerHTML="",t.appendChild(n.cloneNode(!0)),document.title="Dokumentacija – "+(c.project.name||""),window.print()}function kt(){let n=c.generators&&c.generators.wpcfence;if(!n||!n.params)return null;let t=n.params,a=(t.segments||[]).reduce((e,l)=>e+(+l.length||0),0),o=z(t.boardProfile),s=String(o?.spec||"21×140").match(/\d+/g)||[21,140],m=+s[s.length-1]||140;return{h:t.height||1800,length:a||6e3,phi:G(m,t.gap??5),bay:t.postSpacingMax||2e3,boardW:m}}function $t(){let n=d("wind-report");if(!n)return;let t=kt();if(!t){n.innerHTML=`<h4>Ocena vetrne obremenitve (SIST EN 1991-1-4)</h4>
      <p class="muted">Ocena je na voljo za ograje in proste stene – najprej generirajte ograjo v zavihku Konstrukcije.</p>`;return}c.wind=c.wind||{zone:1,altitude:300,terrain:"II",returnCorner:0};let a=c.wind,o=q({...a,h:t.h,length:t.length,phi:t.phi,bay:t.bay}),s=(e,l=2)=>(isFinite(e)?e:0).toFixed(l).replace(".",",");n.innerHTML=`
    <h4>Ocena vetrne obremenitve (SIST EN 1991-1-4 + SI NA A101)</h4>
    <div class="form-row" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin:8px 0">
      <label>Vetrna cona <select id="wind-zone">${Object.entries(W).map(([e,l])=>`<option value="${e}" ${+a.zone==+e?"selected":""}>${l.name}</option>`).join("")}</select></label>
      <label>Nadmorska višina (m) <input id="wind-alt" type="number" min="0" max="2500" step="50" value="${a.altitude}" style="width:90px"></label>
      <label>Kategorija terena <select id="wind-terrain">${Object.keys(B).map(e=>`<option ${a.terrain===e?"selected":""}>${e}</option>`).join("")}</select></label>
      <label>Vogalni povratek <select id="wind-corner">
        <option value="0" ${a.returnCorner?"":"selected"}>brez</option>
        <option value="0.5" ${a.returnCorner==.5?"selected":""}>do 0,5·h</option>
        <option value="1" ${a.returnCorner==1?"selected":""}>nad h</option>
      </select></label>
      <button class="btn small" id="wind-print">Natisni</button>
      <button class="btn small" id="wind-csv">CSV</button>
    </div>
    <p class="muted" style="font-size:12px">Izhodišča: ograja <b>${b(t.h)} mm</b> visoka, <b>${b(t.length)} mm</b> dolga ·
      razmerje polnosti φ = <b>${s(t.phi,3)}</b> (deska ${t.boardW} mm + reža) · razpon stebrov <b>${b(t.bay)} mm</b> · l/h = ${s(t.length/t.h)}</p>
    <table class="data">
      <thead><tr><th>Korak (člen)</th><th>Vrednost</th><th>Podlaga</th></tr></thead>
      <tbody>${o.steps.map(e=>`<tr><td>${r(e.label)}</td><td><b>${r(String(e.value).replace(/\./g,","))}</b></td><td class="muted">${r(e.ref)}</td></tr>`).join("")}</tbody>
    </table>
    <table class="data" style="margin-top:8px">
      <thead><tr><th>Cona (Fig. 7.19)</th><th>cp,net</th><th>w = qp·cp,net</th></tr></thead>
      <tbody>${["A","B","C","D"].map(e=>`<tr><td>Cona ${e}</td><td>${s(o.cp[e],2)}</td><td><b>${s(o.w[e]/1e3,2)} kN/m²</b></td></tr>`).join("")}</tbody>
    </table>
    <p style="margin:10px 0"><b>Skupna sila na ograjo:</b> ${s(o.Fw/1e3,2)} kN ·
      <b>na razpon stebra:</b> ${s(o.Fpost,0)} N · <b>moment v podnožju:</b> ${s(o.Mpost,0)} Nm</p>
    <div class="warn-box amber">${r(Q)}</div>`;let m=()=>{c.wind={zone:+d("wind-zone")?.value||1,altitude:+d("wind-alt")?.value||300,terrain:d("wind-terrain")?.value||"II",returnCorner:+d("wind-corner")?.value||0},y(),f()};for(let e of["wind-zone","wind-alt","wind-terrain","wind-corner"])d(e)?.addEventListener("change",m);d("wind-print")?.addEventListener("click",()=>{import("./output-6IB4NBPQ.js").then(({printElement:e})=>e(n,"Ocena vetrne obremenitve – "+(c.project?.name||"")))}),d("wind-csv")?.addEventListener("click",()=>{let e=[["korak","vrednost","podlaga"],...o.steps.map(l=>[l.label,String(l.value),l.ref]),[],["cone","cp,net","w_kN_m2"],...["A","B","C","D"].map(l=>[l,b(o.cp[l],3),b(o.w[l]/1e3,3)])];x("veter-"+(c.project?.number||"projekt")+".csv",e)})}function xt(){let n=c.generators&&c.generators.deck;if(!n||!n.params)return null;let t=n.params;return{area:n.summary?.area||(t.length&&t.width?t.length*t.width/1e6:0)||0,pitch:J(t.slopePct??0),joistSpacing:t.joistSpacing||350}}function yt(){let n=d("snow-report");if(!n)return;let t=xt();if(!t){n.innerHTML=`<h4>Ocena sneg obtežbe (SIST EN 1991-1-3 + SI NA A101)</h4>
      <p class="muted">Ocena je na voljo za terase in nizko naklonske površine – najprej generirajte teraso v zavihku Konstrukcije.</p>`;return}c.snow=c.snow||{region:"A2",altitude:300};let a=c.snow,o=_({...a,pitch:t.pitch,area:t.area,joistSpacing:t.joistSpacing}),s=(e,l=2)=>(isFinite(e)?e:0).toFixed(l).replace(".",",");n.innerHTML=`
    <h4>Ocena sneg obtežbe (SIST EN 1991-1-3 + SI NA A101)</h4>
    <div class="form-row" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin:8px 0">
      <label>Klimatska regija <select id="snow-region">${Object.entries(U).map(([e,l])=>`<option value="${e}" ${a.region===e?"selected":""}>${l.name}</option>`).join("")}</select></label>
      <label>Nadmorska višina (m) <input id="snow-alt" type="number" min="0" max="2500" step="50" value="${a.altitude}" style="width:90px"></label>
      <button class="btn small" id="snow-print">Natisni</button>
      <button class="btn small" id="snow-csv">CSV</button>
    </div>
    <p class="muted" style="font-size:12px">Izhodišča: terasa <b>${s(t.area,1)} m²</b> (vodoravna projekcija) · nagib <b>${s(t.pitch,1)}°</b> ·
      razmik letev <b>${b(t.joistSpacing)} mm</b> · regija: ${r(o.regionInfo.name)}</p>
    <table class="data">
      <thead><tr><th>Korak (člen)</th><th>Vrednost</th><th>Podlaga</th></tr></thead>
      <tbody>${o.steps.map(e=>`<tr><td>${r(e.label)}</td><td><b>${r(String(e.value).replace(/\./g,","))}</b></td><td class="muted">${r(e.ref)}</td></tr>`).join("")}</tbody>
    </table>
    <p style="margin:10px 0"><b>Strešna obtežba s = ${s(o.s,3)} kN/m²</b> · skupna sila na teraso: <b>${s(o.F,2)} kN</b> ·
      linearna obtežba na letev: <b>${s(o.qJoist,3)} kN/m</b> · kombinacija: ψ0 = ${s(o.psi0,1)}</p>
    <div class="warn-box amber">${r(Y)}</div>`;let m=()=>{c.snow={region:d("snow-region")?.value||"A2",altitude:+d("snow-alt")?.value||300},y(),f()};for(let e of["snow-region","snow-alt"])d(e)?.addEventListener("change",m);d("snow-print")?.addEventListener("click",()=>{import("./output-6IB4NBPQ.js").then(({printElement:e})=>e(n,"Ocena sneg obtežbe – "+(c.project?.name||"")))}),d("snow-csv")?.addEventListener("click",()=>{let e=[["korak","vrednost","podlaga"],...o.steps.map(l=>[l.label,String(l.value),l.ref])];x("sneg-"+(c.project?.number||"projekt")+".csv",e)})}function jt(){let n=c.generators&&c.generators.deck;if(!n||!n.params)return null;let t=n.params,a=z(t.boardProfile),o=String(a?.spec||"21×140").match(/\d+/g)||[21,140],s=+o[0]||21,m=+o[o.length-1]||140;return{thickness:s,boardW:m,tributary:m+(t.gap??5),currentSpacing:t.joistSpacing||350}}function wt(){let n=d("span-report");if(!n)return;let t=jt();if(!t){n.innerHTML=`<h4>Razponske tabele (EN 1995-1-1 po analogiji)</h4>
      <p class="muted">Tabele nosilnosti in deformacije so na voljo za terase – najprej generirajte teraso.</p>`;return}c.spanProps=c.spanProps||{E:k.E,fmk:k.fmk,kdef:k.kdef};let a=c.spanProps,o=0;try{c.snow&&(o=_({...c.snow,pitch:0,area:1}).s)}catch{o=0}let s=X({...t,...a,g:.3,Q:1.5,S:o}),m=Z({...t,...a}),e=(p,h=1)=>(isFinite(p)?p:0).toFixed(h).replace(".",","),l=p=>Math.min(100,Math.max(0,Math.round(p*100)));n.innerHTML=`
    <h4>Razponske tabele – nosilnost in deformacija desk (EN 1995-1-1 po analogiji)</h4>
    <div class="form-row" style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin:8px 0">
      <label>E (MPa) <input id="span-E" type="number" min="100" max="50000" step="100" value="${a.E}" style="width:90px"></label>
      <label>fm,k (MPa) <input id="span-fmk" type="number" min="1" max="200" step="0.5" value="${a.fmk}" style="width:80px"></label>
      <label>kdef <input id="span-kdef" type="number" min="0" max="5" step="0.1" value="${a.kdef}" style="width:70px"></label>
      <button class="btn small" id="span-print">Natisni</button>
      <button class="btn small" id="span-csv">CSV</button>
    </div>
    <p class="muted" style="font-size:12px">Izhodišča: deska <b>${b(t.thickness)}×${b(t.boardW)} mm</b> · nosilni pas <b>${b(t.tributary)} mm</b> ·
      trenutni razmik letev <b>${b(t.currentSpacing)} mm</b> · sneg iz nastavitev: <b>${e(o,2)} kN/m²</b>
      ${s.defaultProps?' · <b style="color:#b45309">PRIMERJALNE vrednosti materiala – obvezno zamenjajte z ETA vrednostmi proizvajalca!</b>':""}</p>
    <table class="data">
      <thead><tr><th>Scenarij</th><th>g / Q / S (kN/m²)</th><th>s – trdnost</th><th>s – deformacija L/300</th><th>Dopustni razmik letev</th></tr></thead>
      <tbody>${m.map(p=>`<tr><td>${r(p.name)}</td><td>${e(p.g,1)} / ${e(p.Q,1)} / ${e(p.S,1)}</td>
        <td>${e(p.sStr,0)} mm</td><td>${e(p.sDef,0)} mm</td><td><b>${e(p.sMax,0)} mm</b></td></tr>`).join("")}</tbody>
    </table>
    <p style="margin:10px 0">Preverjanje trenutnega razmika <b>${b(t.currentSpacing)} mm</b>:
      trdnost <b>${e(s.sigma,2)} / ${e(s.fmd,2)} MPa</b> (${l(s.utilStr)} %) ·
      deformacija <b>${e(s.wfin,2)} / ${e(s.wLim,2)} mm</b> (${l(s.utilDef)} %)
      ${s.inputs.current<=s.sMax?' – <b style="color:#15803d">znotraj dopustnega razpona</b>':' – <b style="color:#b91c1c">PRESEŽENO – zmanjšajte razmik letev</b>'}</p>
    <table class="data" style="margin-top:8px">
      <thead><tr><th>Korak (formula)</th><th>Vrednost</th><th>Podlaga</th></tr></thead>
      <tbody>${s.steps.map(p=>`<tr><td>${r(p.label)}</td><td><b>${r(String(p.value).replace(/\./g,","))}</b></td><td class="muted">${r(p.ref)}</td></tr>`).join("")}</tbody>
    </table>
    <div class="warn-box amber">${r(tt)}</div>`;let u=()=>{c.spanProps={E:+d("span-E")?.value||k.E,fmk:+d("span-fmk")?.value||k.fmk,kdef:d("span-kdef")?.value===""?0:+d("span-kdef")?.value},y(),f()};for(let p of["span-E","span-fmk","span-kdef"])d(p)?.addEventListener("change",u);d("span-print")?.addEventListener("click",()=>{import("./output-6IB4NBPQ.js").then(({printElement:p})=>p(n,"Razponske tabele – "+(c.project?.name||"")))}),d("span-csv")?.addEventListener("click",()=>{let p=[["scenarij","g_kN_m2","Q_kN_m2","S_kN_m2","s_trdnost_mm","s_deformacija_mm","s_dopustni_mm"],...m.map(h=>[h.name,h.g,h.Q,h.S,b(h.sStr),b(h.sDef),b(h.sMax)])];x("razponske-tabele-"+(c.project?.number||"projekt")+".csv",p)})}function St(){let n=d("doc-panel"),t=d("doc-pages");return!!(n&&n.getClientRects&&n.getClientRects().length)||t&&t.dataset.force==="1"}function E(){let n=d("doc-pages");n&&(n.dataset.force="1"),f()}function f(){$t(),yt(),wt();let n=ot(),t=(d("doc-search")?.value||"").trim().toLowerCase(),a=t?n.filter(e=>`${e.docNo||""} ${e.title||""} ${e.purpose||""} ${e.module||""}`.toLowerCase().includes(t)):n,o=d("doc-list"),s=d("doc-pages");if(!o||!s)return;let m={};for(let e of a)m[e.code]=(m[e.code]||0)+1;o.innerHTML=`<h4>Seznam dokumentov (${a.length}${t?` od ${n.length}`:""} strani)</h4>
    <table class="data"><thead><tr><th>Zap.</th><th>Št. risbe</th><th>Dokument</th><th>Namen</th><th>Modul</th><th>Merilo</th></tr></thead>
    <tbody>${a.map(e=>`<tr><td>${e.seq}</td><td><code>${r(e.docNo)}</code></td><td>${r(e.title)}</td>
      <td class="muted">${r(e.purpose)}</td><td>${r(e.module||"—")}</td><td>${e.scale?"1:"+e.scale:"—"}</td></tr>`).join("")||'<tr><td colspan="6" class="muted">Ni dokumentov za vneseni iskalni niz.</td></tr>'}</tbody></table>`,St()?s.innerHTML=a.map(gt).join(""):s.innerHTML='<p class="muted">Strani risb se izrišejo ob odprtju zavihka ali tiskanju (zmanjšanje obremenitve brskalnika).</p>',s.querySelectorAll("[data-check]").forEach(e=>e.addEventListener("change",()=>{c.project.checks=c.project.checks||{},c.project.checks[e.dataset.check]=e.checked,y()}))}function r(n){return String(n??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}export{et as a,v as b,rt as c,dt as d,ot as e,ct as f,pt as g,gt as h,Kt as i,Ht as j,$t as k,yt as l,wt as m,f as n};
