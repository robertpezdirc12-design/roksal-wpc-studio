import{g as c,o as d}from"./chunk-KGAHDFLG.js";import{s as j}from"./chunk-3ZEUSDKC.js";import"./chunk-DEEMRANU.js";import{c as v}from"./chunk-DRFALGCW.js";import"./chunk-IJ3LBGFA.js";import"./chunk-3YR6PEFX.js";import"./chunk-H74S7ZBU.js";import"./chunk-SRACXFE6.js";import"./chunk-D7LVH64G.js";import"./chunk-UT4ABHVT.js";import"./chunk-6MHIWZ6F.js";import"./chunk-SLE4J6EV.js";import"./chunk-FJHHVNYT.js";import"./chunk-AQO77QMY.js";import"./chunk-MJB4TWM3.js";import"./chunk-MAOYRVUK.js";import"./chunk-2RKD7S4C.js";import"./chunk-2VNPHX2C.js";import{i as b}from"./chunk-AK3FAW7Q.js";import"./chunk-R266TIGQ.js";var s=i=>typeof document<"u"?document.getElementById(i):null,a=i=>String(i??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");function r(i){let e=s("toast");e&&(e.textContent=i,e.classList.add("show"),setTimeout(()=>e.classList.remove("show"),3600))}function k(){let i=[];for(let[n,l]of Object.entries(b.generators||{})){if(!l||!l.summary)continue;let f=l.summary,g=Object.entries(f).filter(([m,p])=>typeof p=="number"&&isFinite(p)).map(([m,p])=>`${m}=${p}`).join(", ");i.push(`- ${l.name||n}: ${g}`)}let e=null;try{e=j()}catch{}let o=v(),t={ok:0,ocenjeno:0,pregled:0};o.forEach(n=>t[n.status]++);let u=o.filter(n=>n.status!=="ok").map(n=>`- ${n.name}: ${n.detail}`);return["PODATKI PROJEKTA (brez osebnih podatkov):",...i,e?`Kosovnica: ${e.items.length} postavk, material skupaj z DDV ${e.total} EUR.`:"",`Kontrola pravilnosti: preverjeno ${t.ok}, ocenjeno ${t.ocenjeno}, za pregled ${t.pregled}.`,u.length?"Odprta vprašanja kontrole:":"",...u,"Omejitev: programska geometrija; nosilnost potrdi pooblaščeni statik."].filter(Boolean).join(`
`)}async function $(){let i=s("ai-review-box");if(!c()){r("Vklopite AI (izbirnik v SOMA pomočniku) za strokovni pregled projekta");return}i&&(i.innerHTML='<div class="empty-box">AI pregleduje projekt … (običajno nekaj sekund)</div>');try{let e=await d("review",k(),{json:!0,maxTokens:1600}),o=e.json||{};i&&(i.innerHTML=`
        <div class="ai-review">
          <div class="ai-review-head"><b>✦ AI pregled projekta</b><span class="muted">vir: ${a(e.source)}</span></div>
          <div class="ai-verdict">${a(o.verdict||"")}</div>
          ${(o.strengths||[]).length?`<h4>Prednosti</h4><ul>${o.strengths.map(t=>`<li>${a(t)}</li>`).join("")}</ul>`:""}
          ${(o.risks||[]).length?`<h4>Tveganja</h4>${o.risks.map(t=>`
            <div class="ai-risk sev-${a((t.severity||"nizka").toLowerCase())}">
              <b>${a(t.title)}</b> <span class="ai-sev">${a(t.severity||"")}</span><br>${a(t.detail||"")}
            </div>`).join("")}`:""}
          ${(o.suggestions||[]).length?`<h4>Predlogi</h4><ul>${o.suggestions.map(t=>`<li><b>${a(t.title)}</b> – ${a(t.detail)}</li>`).join("")}</ul>`:""}
          ${(o.questions||[]).length?`<h4>Vprašanja za nadaljevanje</h4><ul>${o.questions.map(t=>`<li>${a(t)}</li>`).join("")}</ul>`:""}
          <p class="hint">AI pregled je <b>predlog</b> – vsako trditev preverite; končno presojo in nosilnost potrdi pooblaščeni statik/inženir.</p>
        </div>`),r("AI pregled projekta pripravljen")}catch{i&&(i.innerHTML='<div class="empty-box">Pregled ni uspel (AI ni dosegljiv). Poskusite znova ali preklopite model v SOMA pomočniku.</div>')}}async function x(i){let e=s("ai-explain-box");if(!c()){r("Vklopite AI (izbirnik v SOMA pomočniku) za pojasnila");return}let o=v().find(t=>t.id===i);if(o){e&&(e.innerHTML=`<div class="empty-box">AI pojasnjuje: <b>${a(o.name)}</b> …</div>`,e.scrollIntoView&&e.scrollIntoView({block:"nearest"}));try{let t=await d("explain",`Kontrola: ${o.name}
Status: ${o.status}
Ugotovitev: ${o.detail}
Priporočeni ukrep: ${o.fix||"—"}`,{json:!1});e&&(e.innerHTML=`
        <div class="ai-review">
          <div class="ai-review-head"><b>✦ AI pojasnilo</b><span class="muted">vir: ${a(t.source)}</span></div>
          <div class="ai-answer">${a(t.text)}</div>
          <p class="hint">Pošljite vprašanja naprej v <b>SOMA pomočniku</b> ali popravite parameter z ukrepom kontrole.</p>
        </div>`)}catch{e&&(e.innerHTML='<div class="empty-box">Pojasnilo ni uspelo (AI ni dosegljiv).</div>')}}}async function h(){let i=s("share-ai-box");if(!c()){r("Vklopite AI (izbirnik v SOMA pomočniku) za besedilo stranki");return}i&&(i.innerHTML='<div class="empty-box">Pripravljam besedilo za stranko …</div>');try{let e=await d("customer",k(),{json:!1});i&&(i.innerHTML=`
        <div class="ai-review">
          <div class="ai-review-head"><b>✦ Besedilo za stranko</b><span class="muted">vir: ${a(e.source)}</span></div>
          <textarea id="ai-customer-text" rows="7" style="width:100%">${a(e.text)}</textarea>
          <div class="row" style="margin-top:8px">
            <button class="btn small" id="ai-customer-copy">Kopiraj besedilo</button>
            <span class="muted">Uredite po potrebi – pred pošiljanjem vedno preverite vsebino.</span>
          </div>
        </div>`,s("ai-customer-copy")?.addEventListener("click",async()=>{let o=s("ai-customer-text");try{navigator.clipboard&&navigator.clipboard.writeText&&await navigator.clipboard.writeText(o.value)}catch{}r("Besedilo kopirano")}))}catch{i&&(i.innerHTML='<div class="empty-box">Besedilo ni uspelo (AI ni dosegljiv).</div>')}}function z(){typeof document>"u"||(s("btn-ai-review")?.addEventListener("click",$),s("ex-ai-text")?.addEventListener("click",h),document.addEventListener("click",i=>{let e=i.target.closest&&i.target.closest("[data-ai-explain]");e&&x(e.dataset.aiExplain)}))}export{h as aiCustomerText,x as aiExplain,$ as aiReview,z as initAiExtras,k as projectFacts};
