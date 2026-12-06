import{e as V}from"./chunk-B7LUZSNA.js";import{d as A}from"./chunk-N7CXPWCS.js";import{a as I,c as E,e as D}from"./chunk-LDTZE57J.js";import{b as x}from"./chunk-AQO77QMY.js";import{e as q,f as S}from"./chunk-OXCSSTSK.js";import{N as $,a as R,b as T,c as L,i as e}from"./chunk-XLH637D3.js";import{l as g}from"./chunk-R266TIGQ.js";var r=a=>typeof document<"u"?document.getElementById(a):null,v=a=>String(a??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");function Z(){let a=e.order||{},i=e.measurements.filter(c=>c.confidence==="measured").length,b=e.measurements.filter(c=>c.confidence==="estimated").length,o=Object.values(e.models||{}),p=e.views.filter(c=>c.entities.length>0).length,m=E();return[{key:"order",n:1,title:"Roksal – naročilo in stranka",desc:"Podatki objekta, naročilo, vrsta izdelka",done:!!(a.number&&(a.customer||e.project.client)&&(a.object||e.project.objekt)),state:a.status||"v pripravi"},{key:"measurements",n:2,title:"Meritve",desc:"Fotografije, laserske mere, višine, koti, skice",done:e.measurements.length>0,state:i||b?`${i} merjenih / ${b} ocenjenih`:"ni podatkov"},{key:"design",n:3,title:"Projektiranje in 3D CAD",desc:"Stopnice, terasa, fasada ali ograja",done:o.length>0,state:o.length?`${o.length} modulov, ${o.reduce((c,t)=>c+t.elements.length,0)} 3D elementov`:"ni zasnove"},{key:"docs",n:4,title:"Tehnične risbe in kosovnica",desc:"Tlorisi, prerezi, detajli, materiali in razrez",done:p>0&&m.length>0,state:`${p} zapolnjenih pogledov, ${m.length} pozicij kosovnice`},{key:"business",n:5,title:"Roksal – poslovni del",desc:"Ponudba, nabava, skladišče, delavnica in montaža",done:a.offer?.status==="izdelana"&&a.procurement?.status==="izdelan",state:`ponudba: ${a.offer?.status||"—"} · nabava: ${a.procurement?.status||"—"} · delavnica: ${a.workshop||"—"} · montaža: ${a.assembly||"—"}`}]}function P(){let i=E().map(o=>{let m=(L(e.components.find(u=>u.id===o.compId)?.profileId)||{}).cena||0,c=o.unit==="m"||o.unit==="m³"?g(o.qty,2):Math.ceil(o.qty),t=o.unit==="m"||o.pieces&&o.pieces.length>0||(o.pieceLen||0)>50,d=t?o.totalLen/1e3||o.qty*(o.pieceLen||0)/1e3:0,k=t?d*m:c*m,j=t?"€/m":o.unit==="m³"?"€/m³":o.unit==="m²"?"€/m²":"€/kos";return{pos:o.pos,code:o.code,name:o.name,spec:o.spec,qty:c,unit:o.unit,cena:m,cenaUnit:j,total:g(k,2)}}),b=i.reduce((o,p)=>o+p.total,0);return{items:i,net:g(b,2),ddv:g(b*.22,2),total:g(b*1.22,2)}}function K(){let a=D(),i=e.stock||[],b=[];for(let o of a.groups){let p=g(o.totalCut/1e3,2),m=i.filter(t=>(t.profile||t.name)===o.profile||t.profileId===o.profile).reduce((t,d)=>t+(d.qty||1)*(d.len/1e3),0),c=Math.max(0,g(p-m,2));b.push({profile:o.profile,code:o.code,need:p,inStock:g(m,2),order:c,bars:o.barsCount})}return b}function F(){let a=r("sov-container");if(!a)return;let i=null;try{i=P()}catch{}if(!i||!i.items.length){a.innerHTML='<div class="empty-box">Za pripravo obračunske liste (SOV) najprej generirajte konstrukcijo.</div>';return}let b={wpcfence:"WPC ograja – priprava in material",deck:"Terasa – priprava in material",stairs:"Stopnice – priprava in material",facade:"Fasada – priprava in material"},o=[];for(let[n,s]of Object.entries(b)){let h=n==="wpcfence"?"wpcfence":n,f=e.generators?.[h]||e.generators?.[n];if(!f||!f.params)continue;let l=0;try{l=(I(V[n].fn(f.params))||{}).net||0}catch{l=0}l>0&&o.push({title:s,net:l})}if(!o.length){a.innerHTML='<div class="empty-box">Ni podatkov za SOV.</div>';return}{let n=Math.round((i&&i.net||0)*100)/100,s=Math.round(o.reduce((f,l)=>f+l.net,0)*100)/100,h=Math.round((n-s)*100)/100;h>.009?o.push({title:"Priprava, temeljenje in pritrditev – material",net:h}):h<-.009&&o.push({title:"Uskladitev vrednosti (popust/okrožitev)",net:h})}let p=Math.round(i.net*100)/100,m=o.map(n=>n.net),c=m.map(n=>Math.floor(n*100)/100),t=Math.round((p-c.reduce((n,s)=>n+s,0))*100),d=m.map((n,s)=>({i:s,f:n*100-Math.floor(n*100)})).sort((n,s)=>s.f-n.f||s.i-n.i),k=c.slice();for(let{i:n}of d){if(t<=0)break;k[n]=Math.round((k[n]+.01)*100)/100,t--}let j=parseFloat(e.order?.sov?.retention??10),u=n=>String(Math.round(n*100)/100).replace(".",",");a.innerHTML=`
    <h4>Obračunska lista – Schedule of Values (AIA G703 slog)</h4>
    <div class="row" style="margin-bottom:8px">
      <label class="grow">Obračunsko obdobje <input id="sov-period" value="${v(e.order?.sov?.period||"")}" placeholder="npr. 12/2026"></label>
      <label>Zadržana garancija (%) <input id="sov-ret" value="${j}" size="5"></label>
      <button class="btn small" id="sov-print">Natisni SOV</button>
      <button class="btn small" id="sov-csv">Izvozi CSV</button>
    </div>
    <table class="data"><thead><tr>
      <th>Zap.</th><th>Opis del</th><th>Pogodbena vrednost</th><th>Opravljeno prej</th><th>To obdobje</th><th>Skupaj</th><th>%</th><th>Stanje</th><th>Zadržana garancija</th>
    </tr></thead><tbody>
      ${o.map((n,s)=>`<tr>
        <td>${s+1}</td><td>${v(n.title)}</td>
        <td class="num" data-sov-val="${s}">${u(k[s])}</td>
        <td class="num">0,00</td>
        <td class="num"><input data-sov-cur="${s}" value="0,00" size="8"></td>
        <td class="num" data-sov-sum="${s}">0,00</td>
        <td class="num" data-sov-pct="${s}">0 %</td>
        <td class="num" data-sov-bal="${s}">${u(k[s])}</td>
        <td class="num" data-sov-ret="${s}">0,00</td>
      </tr>`).join("")}
    </tbody><tfoot><tr>
      <th colspan="2">SKUPAJ (mora biti enako pogodbeni vsoti)</th>
      <th class="num" id="sov-total">${u(p)}</th>
      <th class="num">—</th><th class="num" id="sov-cur-total">0,00</th>
      <th class="num" id="sov-sum-total">0,00</th><th class="num" id="sov-pct-total">0 %</th>
      <th class="num" id="sov-bal-total">${u(p)}</th><th class="num" id="sov-ret-total">0,00</th>
    </tr></tfoot></table>
    <p class="hint">Pogodbena vrednost = neto vrednost materiala (DDV se obračuna ločeno). Vrstice se seštejejo <b>natančno</b> v pogodbeno vsoto (pravilo AIA: total should equal the original Contract Sum). Zadržana garancija velja za opravljeno delo. <b>${x}</b></p>`;let M=()=>{let n=0,s=0,h=0;o.forEach((f,l)=>{let w=k[l],O=parseFloat(String(a.querySelector(`[data-sov-cur="${l}"]`)?.value??"0").replace(",","."))||0,z=O,N=w?z/w*100:0,C=Math.round(z*j)/100;a.querySelector(`[data-sov-sum="${l}"]`).textContent=u(z),a.querySelector(`[data-sov-pct="${l}"]`).textContent=String(Math.round(N))+" %",a.querySelector(`[data-sov-bal="${l}"]`).textContent=u(w-z),a.querySelector(`[data-sov-ret="${l}"]`).textContent=u(C),n+=O,s+=z,h+=C}),r("sov-cur-total").textContent=u(n),r("sov-sum-total").textContent=u(s),r("sov-pct-total").textContent=p?String(Math.round(s/p*100))+" %":"0 %",r("sov-bal-total").textContent=u(p-s),r("sov-ret-total").textContent=u(h),e.order.sov=e.order.sov||{},e.order.sov.retention=j,e.order.sov.period=r("sov-period")?.value||"",e.order.sov.current=o.map((f,l)=>a.querySelector(`[data-sov-cur="${l}"]`)?.value||"0")};a.addEventListener("input",M),r("sov-ret")?.addEventListener("change",()=>{e.order.sov=e.order.sov||{},e.order.sov.retention=parseFloat(r("sov-ret").value)||10,F()}),r("sov-print")?.addEventListener("click",()=>{import("./output-2FEQMKMW.js").then(({printElement:n})=>n(a,"Obračunska lista (SOV) – "+(e.project?.name||"")))}),r("sov-csv")?.addEventListener("click",()=>{let n=[["Zap.","Opis del","Pogodbena vrednost","To obdobje","Skupaj","Odstotek","Stanje","Zadrzana garancija"]];o.forEach((s,h)=>{let f=k[h],l=parseFloat(String(a.querySelector(`[data-sov-cur="${h}"]`)?.value??"0").replace(",","."))||0;n.push([h+1,s.title,u(f),u(l),u(l),Math.round(l/f*100)+" %",u(f-l),u(Math.round(l*j)/100)])}),q(n.map(s=>s.join(";")).join("\\n"),"schedule-of-values.csv")}),M()}function y(){F();let a=r("office-container");if(!a)return;let i=e.order||{},b=Z(),o=P(),p=K(),m=e.project;a.innerHTML=`
  <h4>1–5 · Potek naročila (enoten sistem Roksal)</h4>
  <div class="office-flow">
    ${b.map(t=>`
      <div class="office-phase ${t.done?"done":""}">
        <div class="office-n">${t.n}</div>
        <div class="office-body">
          <b>${t.title}</b>
          <div class="muted">${t.desc}</div>
          <div class="office-state">${t.state}</div>
        </div>
        <div class="office-actions">
          ${t.key==="design"?'<button class="btn small" data-open-soma>Odpri SOMA</button>':""}
          ${t.key==="measurements"?'<button class="btn small" data-open-meas>Meritve</button>':""}
          ${t.key==="docs"?'<button class="btn small" data-open-docs>Risbe</button>':""}
          <button class="btn small ${t.done?"primary":""}" data-confirm="${t.key}">Potrdi rezultat</button>
        </div>
      </div>`).join("")}
  </div>
  <div class="grid-2" style="margin-top:12px">
    <div>
      <h4>Naročilo in stranka (glavni sistem Roksal)</h4>
      <div class="row">
        <label class="grow">Št. naročila <input id="ord-number" value="${v(i.number)}"></label>
        <label class="grow">Datum <input id="ord-date" value="${v(i.date)}"></label>
      </div>
      <div class="row">
        <label class="grow">Stranka <input id="ord-customer" value="${v(i.customer||m.client)}"></label>
        <label class="grow">Objekt <input id="ord-object" value="${v(i.object||m.objekt)}"></label>
      </div>
      <div class="row">
        <label class="grow">Vrsta izdelka
          <select id="ord-product">
            ${["WPC ograja","WPC terasa","WPC fasada","WPC stopnice","Komplet"].map(t=>`<option ${i.productType===t?"selected":""}>${t}</option>`).join("")}
          </select>
        </label>
        <label class="grow">Status <input id="ord-status" value="${v(i.status)}"></label>
      </div>
      <p class="hint">Projekt <b>${v(m.number)}</b> · revizija risb <b>${v(m.rev)}</b> — povezava naročila z revizijo risb se ohrani v celotni dokumentaciji.</p>
    </div>
    <div>
      <h4>Ponudba (samodejno iz kosovnice)</h4>
      <table class="data"><thead><tr><th>Št</th><th>Koda</th><th>Naziv</th><th>Kol.</th><th>En.</th><th>Cena</th><th>Vrednost</th></tr></thead>
        <tbody>${o.items.slice(0,12).map(t=>`<tr><td>${t.pos}</td><td><code>${v(t.code)}</code></td><td>${v(t.name)}</td>
          <td class="num">${String(t.qty).replace(".",",")}</td><td>${t.unit}</td>
          <td class="num">${String(t.cena).replace(".",",")} ${t.cenaUnit}</td><td class="num">${String(t.total).replace(".",",")} €</td></tr>`).join("")}
          ${o.items.length>12?`<tr><td colspan="7" class="muted">… in še ${o.items.length-12} pozicij</td></tr>`:""}
        </tbody></table>
      <div class="big-stat">Neto: <b>${String(o.net).replace(".",",")} €</b> · DDV: ${String(o.ddv).replace(".",",")} € · <b>Skupaj: ${String(o.total).replace(".",",")} €</b></div>
      <div class="row">
        <button class="btn primary small" id="ord-make-offer">Izdelaj ponudbo</button>
        <button class="btn small" id="ord-export-offer">Izvozi ponudbo (CSV)</button>
      </div>
    </div>
  </div>
  <div class="grid-2" style="margin-top:12px">
    <div>
      <h4>Nabava (potrebno − skladišče)</h4>
      <table class="data"><thead><tr><th>Profil</th><th>Potrebno (m)</th><th>V skladišču (m)</th><th>Za naročilo (m)</th><th>Palic</th></tr></thead>
        <tbody>${p.map(t=>`<tr><td>${v(t.profile)}</td><td class="num">${String(t.need).replace(".",",")}</td>
          <td class="num">${String(t.inStock).replace(".",",")}</td>
          <td class="num"><b>${String(t.order).replace(".",",")}</b></td><td class="num">${t.bars}</td></tr>`).join("")}</tbody></table>
      <button class="btn primary small" id="ord-make-proc">Izdelaj nabavni seznam</button>
    </div>
    <div>
      <h4>Skladišče</h4>
      <div class="row">
        <label class="grow">Profil <select id="stk-profile">${U()}</select></label>
        <label class="grow">Dolžina (mm) <input id="stk-len" placeholder="5800"></label>
        <label class="grow">Kol. <input id="stk-qty" value="1"></label>
        <button class="btn small" id="stk-add">Dodaj</button>
      </div>
      <table class="data"><thead><tr><th>Profil</th><th>Dolžina</th><th>Kol.</th><th>Opomba</th><th></th></tr></thead>
        <tbody>${(e.stock||[]).map(t=>`<tr><td>${v(t.name)}</td><td class="num">${g(t.len)}</td><td class="num">${t.qty||1}</td>
          <td class="muted">${v(t.note||"")}</td><td><button class="mini danger" data-stk="${t.id}">×</button></td></tr>`).join("")||'<tr><td colspan="5" class="muted">Skladišče je prazno</td></tr>'}</tbody></table>
      <div class="row" style="margin-top:8px">
        <label class="grow">Delavnica <select id="ord-workshop">${["ni začeto","v delu","končano"].map(t=>`<option ${i.workshop===t?"selected":""}>${t}</option>`).join("")}</select></label>
        <label class="grow">Montaža <select id="ord-assembly">${["ni začeta","v teku","končana"].map(t=>`<option ${i.assembly===t?"selected":""}>${t}</option>`).join("")}</select></label>
      </div>
    </div>
  </div>
  <div style="margin-top:12px">
    <h4>Kontrola pravilnosti pred izdajo (samodejno)</h4>
    <div id="office-qc">${A()}</div>
  </div>`,a.querySelectorAll("[data-confirm]").forEach(t=>t.addEventListener("click",()=>{let d=t.dataset.confirm;e.order.confirmed=e.order.confirmed||{},e.order.confirmed[d]={rev:e.project.rev||"A",date:new Date().toISOString().slice(0,10)},d==="measurements"?S("Meritve potrjene in vrnjene v Roksal (revizija "+e.project.rev+")"):d==="docs"?S("Risbe in kosovnica potrjeni – revizija "+e.project.rev):S("Rezultat potrjen in vrnjen v Roksal"),$(),y()})),a.querySelector("[data-open-soma]")?.addEventListener("click",()=>{document.querySelector('.tab-btn[data-tab="draw"]')?.click(),S("Projektantski modul (SOMA) odprt znotraj Roksala")}),a.querySelector("[data-open-meas]")?.addEventListener("click",()=>document.querySelector('.tab-btn[data-tab="measure"]')?.click()),a.querySelector("[data-open-docs]")?.addEventListener("click",()=>{document.querySelector('.tab-btn[data-tab="out"]')?.click(),document.querySelector('.osub[data-o="doc"]')?.click()});let c=()=>{e.order.number=r("ord-number")?.value||e.order.number,e.order.date=r("ord-date")?.value||e.order.date,e.order.customer=r("ord-customer")?.value||"",e.order.object=r("ord-object")?.value||"",e.order.productType=r("ord-product")?.value||"",e.order.status=r("ord-status")?.value||"",e.order.customer&&(e.project.client=e.order.customer),e.order.object&&(e.project.objekt=e.order.object),$()};for(let t of["ord-number","ord-date","ord-customer","ord-object","ord-product","ord-status"])r(t)?.addEventListener("change",c);r("ord-make-offer")?.addEventListener("click",()=>{c(),e.order.offer={status:"izdelana",date:new Date().toISOString().slice(0,10)},$(),S(`Ponudba izdelana: ${P().total} € (št. ${e.order.number})`),y()}),r("ord-export-offer")?.addEventListener("click",()=>{let t=P();q(`ponudba-${e.order.number}.csv`,[["št_narocila",e.order.number],["stranka",e.order.customer||e.project.client],["projekt",e.project.number],["revizija",e.project.rev],[],["št","koda","naziv","količina","enota","cena_EUR","vrednost_EUR"],...t.items.map(d=>[d.pos,d.code,d.name,String(d.qty).replace(".",","),d.unit,String(d.cena).replace(".",","),String(d.total).replace(".",",")]),[],["neto",String(t.net).replace(".",",")],["ddv",String(t.ddv).replace(".",",")],["skupaj",String(t.total).replace(".",",")]])}),r("ord-make-proc")?.addEventListener("click",()=>{e.order.procurement={status:"izdelan",date:new Date().toISOString().slice(0,10)},$(),S("Nabavni seznam izdelan (razlika med potrebami in skladiščem)"),y()}),r("stk-add")?.addEventListener("click",()=>{let t=r("stk-profile")?.value,d=parseFloat(r("stk-len")?.value),k=parseInt(r("stk-qty")?.value||"1",10);if(!t||!isFinite(d)||d<100){S("Izberite profil in dolžino");return}let j=L(t);e.stock=e.stock||[],e.stock.push({id:"st"+Date.now().toString(36),profileId:t,profile:j?.name||t,name:j?.name||t,len:d,qty:k,note:"ročni vnos"}),$(),y()}),a.querySelectorAll("[data-stk]").forEach(t=>t.addEventListener("click",()=>{e.stock=(e.stock||[]).filter(d=>d.id!==t.dataset.stk),$(),y()})),r("ord-workshop")?.addEventListener("change",t=>{e.order.workshop=t.target.value,$()}),r("ord-assembly")?.addEventListener("change",t=>{e.order.assembly=t.target.value,$()})}function U(){return T.map(a=>`<option value="${a.id}">${v(a.name)}</option>`).join("")}function X(){y()}function tt(){e.order||(e.order={number:"NR-"+new Date().getFullYear()+"-001",customer:"",object:"",productType:"WPC ograja",date:new Date().toISOString().slice(0,10),status:"v pripravi",confirmed:{},offer:{status:"ni izdelana"},procurement:{status:"ni izdelan"},workshop:"ni začeto",assembly:"ni začeta"}),y();let a=null;R.on("change",()=>{let i=r("office-container");!r("tab-office")?.classList.contains("active")&&i&&i.children.length||(clearTimeout(a),a=setTimeout(y,80))})}export{Z as a,P as b,X as c,tt as d};
